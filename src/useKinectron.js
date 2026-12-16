// useKinectron.js
import { useEffect, useRef, useState } from 'react';
import Kinectron from 'kinectron-client';

// Requires Kinectron Version 1.0 and a Microsoft Azure Kinect sensor device.

// ── Legacy bounds (used only when there is no saved calibration) ─────────
// Assume the display is projected onto the floor, with the Azure Kinect at
// the centre of the left side, facing along the window's +X axis.
// Body depthX maps to window y; body cameraZ maps to window x.
// Once a calibration exists (press C, see kinectCalibration.js) these are
// ignored in favour of the calibrated cameraX/cameraZ mapping.

// Azure Kinect reports cameraZ in millimeters.
const cameraMaxZ = 4000;
const cameraMinZ = 1300;
// Azure Kinect reports depthX in range 0.0 to 1.0.
// Mark left and right extents of projected floor region.
const cameraMinX = 0.30;
const cameraMaxX = 0.65;

// ── Tuning ───────────────────────────────────────────────────────────────
// Maximum number of bodies to track.
const MAX_BODIES = 2;

// Azure Kinect body-tracking joint indices.
const JOINTS = {
  PELVIS: 0,
  ANKLE_LEFT: 20,
  FOOT_LEFT: 21,
  ANKLE_RIGHT: 24,
  FOOT_RIGHT: 25,
};

// Which point on the body is tracked: 'pelvis', 'ankles' or 'feet' (the
// last two use the midpoint of left and right). Set VITE_KINECT_JOINT in
// .env.local. Ankles and feet fall back to the pelvis when either joint's
// confidence is below MIN_JOINT_CONFIDENCE (Azure Kinect: 0 none, 1 low
// (occluded, predicted), 2 medium).
export const TRACKED_JOINT = ['pelvis', 'ankles', 'feet'].includes(import.meta.env.VITE_KINECT_JOINT)
  ? import.meta.env.VITE_KINECT_JOINT
  : 'pelvis';
const MIN_JOINT_CONFIDENCE = 1;

// EMA smoothing of field positions, in (0, 1]; 1 disables smoothing.
const POSITION_SMOOTHING = 0.4;

// With a calibration, positions just outside the field clamp to its edge;
// further than this many field units (0–100 scale) outside, a body counts
// as out of bounds and is ignored.
const OUT_OF_BOUNDS_MARGIN = 10;

// After this long with no in-bounds body, positions are cleared (once) so
// the dot disappears and the sound fades out.
const LOST_TIMEOUT_MS = 1000;

// How often status and raw readings are published for display.
const STATUS_INTERVAL_MS = 100;

/**
 * Connects to a Kinectron 1.0 server and calls onPositions([{x,y}, ...])
 * with field positions (0–100) each frame; an empty array means nobody is
 * being tracked. In single-person mode the array has at most one element.
 *
 * simulate: false | true (a wandering path) | 'mouse' (a simulated body
 *   that follows simPointerRef.current, a field position, for testing
 *   calibration without hardware).
 * calibration: from kinectCalibration.js, or null for the legacy bounds.
 *
 * Returns { status, bodies } for on-screen display, updated ~10×/s:
 *   status: { state, error, frameAgeMs, sinceStartMs, bodyCount,
 *             trackedCount, fps, firstFrameSample, simulate, ip }
 *   bodies: [{ floor: { x, z } (mm) | null, depthX, confidence,
 *              jointUsed, field: { x, y } | null, inBounds }]
 */
export function useKinectron({ ip, enabled, simulate, multiPerson, calibration, simPointerRef, onPositions }) {
  const [status, setStatus] = useState(null);
  const [bodies, setBodies] = useState([]);

  // Keep current refs so long-lived callbacks never go stale.
  const onPositionsRef = useRef(onPositions);
  useEffect(() => { onPositionsRef.current = onPositions; }, [onPositions]);
  const calibrationRef = useRef(calibration);
  useEffect(() => { calibrationRef.current = calibration; }, [calibration]);

  useEffect(() => {
    if (!enabled) return;

    // Mutable per-connection state, published to React on an interval.
    const startedAt = performance.now();
    const live = {
      state: simulate ? 'simulated' : 'connecting',
      error: null,
      lastFrameAt: null,
      bodyCount: 0,
      trackedCount: 0,
      frameTimes: [],
      firstFrameSample: null,
      bodies: [],
    };
    let smoothed = [];
    let lastTrackedAt = 0;
    let reportedEmpty = true;

    // Shared frame handler for real and simulated data: rawBodies is the
    // Kinectron bodyFrame.bodies array.
    const handleBodies = (rawBodies) => {
      const now = performance.now();
      live.lastFrameAt = now;
      live.frameTimes.push(now);
      while (live.frameTimes.length && now - live.frameTimes[0] > 1000) live.frameTimes.shift();
      if (!live.firstFrameSample && rawBodies.length > 0) {
        live.firstFrameSample = describeFirstFrame(rawBodies[0]);
        console.info('[Kinect] first body frame:', live.firstFrameSample, rawBodies[0]);
      }

      const cal = calibrationRef.current;
      const maxBodies = multiPerson ? MAX_BODIES : 1;
      const readings = rawBodies.map((body) => readBody(body, cal));
      const positions = readings.filter((r) => r.inBounds).slice(0, maxBodies).map((r) => r.field);

      live.bodyCount = rawBodies.length;
      live.trackedCount = positions.length;
      live.bodies = readings;

      if (positions.length > 0) {
        if (positions.length !== smoothed.length) smoothed = [];
        smoothed = positions.map((p, i) => {
          const prev = smoothed[i];
          return prev
            ? { x: prev.x + (p.x - prev.x) * POSITION_SMOOTHING, y: prev.y + (p.y - prev.y) * POSITION_SMOOTHING }
            : p;
        });
        lastTrackedAt = now;
        reportedEmpty = false;
        onPositionsRef.current(smoothed);
      }
    };

    // Clears positions once nobody has been tracked for LOST_TIMEOUT_MS,
    // whether frames say nobody is there or frames stopped arriving.
    // Also publishes status and readings for display.
    const tick = setInterval(() => {
      const now = performance.now();
      if (!reportedEmpty && now - lastTrackedAt > LOST_TIMEOUT_MS) {
        reportedEmpty = true;
        smoothed = [];
        onPositionsRef.current([]);
      }
      setStatus({
        state: live.state,
        error: live.error,
        frameAgeMs: live.lastFrameAt == null ? null : now - live.lastFrameAt,
        sinceStartMs: now - startedAt,
        bodyCount: live.bodyCount,
        trackedCount: live.trackedCount,
        fps: live.frameTimes.length,
        firstFrameSample: live.firstFrameSample,
        simulate,
        ip,
      });
      setBodies(live.bodies);
    }, STATUS_INTERVAL_MS);

    // ── Simulation ────────────────────────────────────────────────────────
    if (simulate) {
      const sim = setInterval(() => {
        const t = Date.now() / 1000;
        let fields;
        if (simulate === 'mouse') {
          const p = simPointerRef?.current;
          fields = p ? [p] : [];
        } else {
          fields = [{ x: 50 + 42 * Math.sin(t * 0.15), y: 50 + 38 * Math.sin(t * 0.09 + 1.3) }];
          if (multiPerson) fields.push({ x: 50 + 36 * Math.sin(t * 0.11 + 2.1), y: 50 + 40 * Math.sin(t * 0.18 + 0.8) });
        }
        handleBodies(fields.map(simulatedBody));
      }, 33); // ~30fps, the Azure Kinect body frame rate
      return () => {
        clearInterval(sim);
        clearInterval(tick);
        setStatus(null);
        setBodies([]);
      };
    }

    // ── Real Kinect ───────────────────────────────────────────────────────
    let kinectron;
    try {
      kinectron = new Kinectron(ip);
    } catch (e) {
      live.state = 'error';
      live.error = `Could not create Kinectron client: ${e.message || e}`;
      return () => { clearInterval(tick); setStatus(null); setBodies([]); };
    }

    const onBodyFrame = (bodyFrame) => handleBodies(bodyFrame.bodies || []);

    kinectron.on('ready', () => {
      console.info('[Kinect] connected to Kinectron at', ip);
      live.state = 'connected';
      live.error = null;
      // Kinectron drops feed requests sent before the connection is ready,
      // so (re)request the body feed now.
      kinectron.startBodies(onBodyFrame);
    });
    kinectron.on('stateChange', (e) => {
      if (e?.to) live.state = e.to;
      if (e?.to === 'connected') live.error = null;
    });
    kinectron.on('error', (e) => {
      console.warn('[Kinect] error:', e);
      live.error = describeError(e);
    });

    // Register the body handler now too, in case the server is already
    // streaming bodies.
    kinectron.startBodies(onBodyFrame);
    Promise.resolve(kinectron.peer.connect()).catch((e) => {
      live.state = 'error';
      live.error = `Could not connect to Kinectron at ${ip}: ${e?.message || e}`;
    });

    return () => {
      clearInterval(tick);
      try { kinectron.stopAll(); } catch { /* not connected */ }
      // close() is async and rejects if the connection never opened.
      try { Promise.resolve(kinectron.close()).catch(() => {}); } catch { /* already closed */ }
      setStatus(null);
      setBodies([]);
    };
  }, [ip, enabled, simulate, multiPerson, simPointerRef]);

  return { status, bodies };
}

// Reads one Kinectron body: picks the tracked joint and maps it to the field.
function readBody(body, cal) {
  const joints = body?.skeleton?.joints || [];
  const pick = pickJoint(joints);
  const reading = {
    floor: pick && Number.isFinite(pick.cameraX) && Number.isFinite(pick.cameraZ)
      ? { x: pick.cameraX, z: pick.cameraZ }
      : null,
    depthX: pick?.depthX,
    confidence: pick?.confidence,
    jointUsed: pick?.name,
    field: null,
    inBounds: false,
  };
  if (!pick) return reading;

  let x, y;
  if (cal) {
    if (!reading.floor) return reading;
    const p = cal.toField(reading.floor);
    if (!p) return reading;
    ({ x, y } = p);
    const m = OUT_OF_BOUNDS_MARGIN;
    reading.field = { x, y };
    reading.inBounds = x >= -m && x <= 100 + m && y >= -m && y <= 100 + m;
    if (reading.inBounds) reading.field = { x: clamp(x, 0, 100), y: clamp(y, 0, 100) };
  } else if (body.simField) {
    // Simulated body, no calibration: use the field position it was made
    // from (the legacy bounds don't fit the simulated room).
    reading.field = { ...body.simField };
    reading.inBounds = true;
  } else {
    // Legacy bounds: anything outside is dropped.
    y = normalize(pick.depthX, cameraMinX, cameraMaxX) * 100;
    x = normalize(pick.cameraZ, cameraMinZ, cameraMaxZ) * 100;
    reading.field = { x, y };
    reading.inBounds = x >= 0 && x <= 100 && y >= 0 && y <= 100;
  }
  return reading;
}

// Returns the tracked joint (or left/right midpoint) as
// { cameraX, cameraZ, depthX, confidence, name }, or null.
function pickJoint(joints) {
  const pelvis = joints[JOINTS.PELVIS];
  const single = (j, name) => j && ({ cameraX: j.cameraX, cameraZ: j.cameraZ, depthX: j.depthX, confidence: j.confidence, name });

  if (TRACKED_JOINT !== 'pelvis') {
    const [l, r] = TRACKED_JOINT === 'feet'
      ? [joints[JOINTS.FOOT_LEFT], joints[JOINTS.FOOT_RIGHT]]
      : [joints[JOINTS.ANKLE_LEFT], joints[JOINTS.ANKLE_RIGHT]];
    const ok = (j) => j && Number.isFinite(j.cameraZ) && (j.confidence == null || j.confidence >= MIN_JOINT_CONFIDENCE);
    if (ok(l) && ok(r)) {
      return {
        cameraX: (l.cameraX + r.cameraX) / 2,
        cameraZ: (l.cameraZ + r.cameraZ) / 2,
        depthX: (l.depthX + r.depthX) / 2,
        confidence: Math.min(l.confidence ?? Infinity, r.confidence ?? Infinity),
        name: TRACKED_JOINT,
      };
    }
    return single(pelvis, 'pelvis (fallback)');
  }
  return single(pelvis, 'pelvis');
}

// A short, loggable summary of the first body seen: which joint fields the
// server sends and how many joints, to confirm the data format on site.
function describeFirstFrame(body) {
  const joints = body?.skeleton?.joints || [];
  const j0 = joints[0] || {};
  return {
    bodyKeys: Object.keys(body || {}),
    jointCount: joints.length,
    jointFields: Object.keys(j0),
    pelvis: { cameraX: j0.cameraX, cameraZ: j0.cameraZ, depthX: j0.depthX, confidence: j0.confidence },
  };
}

// ── Simulation helpers ───────────────────────────────────────────────────
// A fake room for simulation: field x spans 1300–4000 mm from the Kinect,
// field y spans 1200 to −1200 mm sideways, turned 5° so the calibration has
// real work to do. depthX is approximated from the Azure Kinect's 75° NFOV.
const SIM_ROTATION = (5 * Math.PI) / 180;
function simulatedBody(field) {
  const z0 = 1300 + (field.x / 100) * 2700;
  const x0 = 1200 - (field.y / 100) * 2400;
  const cameraX = x0 * Math.cos(SIM_ROTATION) - (z0 - 2650) * Math.sin(SIM_ROTATION);
  const cameraZ = 2650 + x0 * Math.sin(SIM_ROTATION) + (z0 - 2650) * Math.cos(SIM_ROTATION);
  const depthX = 0.5 - cameraX / (2 * cameraZ * Math.tan((37.5 * Math.PI) / 180));
  const joint = { cameraX, cameraY: 0, cameraZ, depthX, confidence: 2 };
  const joints = [];
  joints[JOINTS.PELVIS] = joint;
  joints[JOINTS.ANKLE_LEFT] = joints[JOINTS.ANKLE_RIGHT] = joint;
  joints[JOINTS.FOOT_LEFT] = joints[JOINTS.FOOT_RIGHT] = joint;
  return { skeleton: { joints }, simField: field };
}

// Kinectron error events come in a few shapes: { message }, { error: '...' },
// { error: { message } } or a plain string.
function describeError(e) {
  if (typeof e === 'string') return e;
  if (typeof e?.error === 'string') return e.error;
  return e?.error?.message || e?.message || 'Unknown Kinectron error';
}

function normalize(value, min, max) {
  return (value - min) / (max - min);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
