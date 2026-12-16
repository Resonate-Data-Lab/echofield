// KinectCalibrationOverlay.jsx
//
// TrackingStatus: a small status pill (connection, data flow, simulation).
// KinectCalibration: the stand-on-the-targets calibration overlay (press C).
import React, { useEffect, useRef, useState } from 'react';
import {
  CALIBRATION_TARGETS, VERIFY_TARGET,
  buildCalibration, serializeCalibration,
} from './kinectCalibration';
import { TRACKED_JOINT } from './useKinectron';

// ── Status pill ──────────────────────────────────────────────────────────

// Kinect status → { tone: 'ok' | 'warn' | 'error' | 'sim', text, detail }
function describeKinect(s) {
  if (!s) return { tone: 'warn', text: 'Kinect starting…' };
  if (s.simulate) {
    return { tone: 'sim', text: `Kinect SIMULATED (${s.simulate === 'mouse' ? 'follows mouse' : 'wandering path'})` };
  }
  if (s.state !== 'connected') {
    const secs = Math.round((s.sinceStartMs || 0) / 1000);
    return {
      tone: s.state === 'error' || s.error || secs >= 5 ? 'error' : 'warn',
      text: ['disconnected', 'error'].includes(s.state)
        ? `Can't reach Kinectron at ${s.ip} (${s.state}, ${secs}s)`
        : `Connecting to Kinectron at ${s.ip}… (${s.state}${secs >= 5 ? `, ${secs}s` : ''})`,
      detail: s.error || (secs >= 5 ? 'Is Kinectron Server running, and is the IP right?' : null),
    };
  }
  if (s.frameAgeMs == null || s.frameAgeMs > 3000) {
    return {
      tone: 'error',
      text: s.frameAgeMs == null ? 'Connected, but no body data yet' : `Connected, but no body data for ${Math.round(s.frameAgeMs / 1000)}s`,
      detail: s.error || 'Is the Azure Kinect running with body tracking on in Kinectron?',
    };
  }
  if (s.bodyCount === 0) return { tone: 'ok', text: `Connected · nobody in view · ${s.fps} fps`, detail: s.error };
  const out = s.bodyCount - s.trackedCount;
  return {
    tone: 'ok',
    text: `Tracking ${s.trackedCount}${out > 0 ? ` · ${out} out of bounds` : ''} · ${s.fps} fps`,
    detail: s.error,
  };
}

function describeWebcam({ simulate, error, rawPositions }) {
  if (simulate) return { tone: 'sim', text: 'Webcam SIMULATED' };
  if (error) return { tone: 'error', text: 'Webcam error', detail: error };
  return { tone: 'ok', text: rawPositions.length ? `Webcam · tracking ${rawPositions.length}` : 'Webcam · nobody in view' };
}

const TONE_CLASSES = {
  ok: 'border-emerald-500/30 text-emerald-200',
  warn: 'border-amber-400/40 text-amber-200',
  error: 'border-red-500/50 text-red-200',
  sim: 'border-fuchsia-400/50 text-fuchsia-200',
};
const DOT_CLASSES = { ok: 'bg-emerald-400', warn: 'bg-amber-400', error: 'bg-red-500', sim: 'bg-fuchsia-400' };

/**
 * Shows when `visible`, and always when something is wrong or simulated, so a
 * problem is never hidden. Toggle with the S key.
 */
export function TrackingStatus({ trackingSource, kinectStatus, webcam, calibration, visible }) {
  if (trackingSource === 'off') return visible ? <Pill tone="warn" text="Body tracking off (mouse only)" /> : null;
  const d = trackingSource === 'kinect' ? describeKinect(kinectStatus) : describeWebcam(webcam);
  if (!visible && d.tone === 'ok') return null;
  const extra = trackingSource === 'kinect'
    ? `joint: ${TRACKED_JOINT} · ${calibration ? `calibrated (${calibration.source})` : 'legacy bounds, not calibrated'} · S hides · C calibrates`
    : 'S hides';
  return <Pill tone={d.tone} text={d.text} detail={d.detail} extra={visible ? extra : null} />;
}

function Pill({ tone, text, detail, extra }) {
  return (
    <div className={`absolute bottom-8 left-8 z-30 max-w-md pointer-events-none bg-black/70 backdrop-blur-md border rounded-xl px-3 py-2 text-xs ${TONE_CLASSES[tone]}`}>
      <div className="flex items-center space-x-2">
        <span className={`inline-block w-2 h-2 rounded-full ${DOT_CLASSES[tone]}`} />
        <span>{text}</span>
      </div>
      {detail && <div className="mt-1 opacity-80">{detail}</div>}
      {extra && <div className="mt-1 text-[10px] text-neutral-500">{extra}</div>}
    </div>
  );
}

// ── Calibration overlay ──────────────────────────────────────────────────

// Hold still within STILL_MM for DWELL_MS to capture a target; then move at
// least MOVE_AWAY_MM before the next target can capture.
const DWELL_MS = 2000;
const STILL_MM = 100;
const MOVE_AWAY_MM = 500;
const TICK_MS = 100;

const STEPS = [...CALIBRATION_TARGETS, VERIFY_TARGET];
const VERIFY_STEP = CALIBRATION_TARGETS.length; // 4
const DONE_STEP = STEPS.length; // 5

const mean = (pts) => ({
  x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
  z: pts.reduce((s, p) => s + p.z, 0) / pts.length,
});
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

let beepCtx = null;
function beep(freq = 880) {
  try {
    beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = beepCtx.createOscillator();
    const gain = beepCtx.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.2, beepCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, beepCtx.currentTime + 0.3);
    osc.connect(gain).connect(beepCtx.destination);
    osc.start();
    osc.stop(beepCtx.currentTime + 0.3);
  } catch { /* audio unavailable: visual feedback only */ }
}

/**
 * Full-screen overlay: shows one target at a time on the projected field.
 * Stand on it and hold still for 2 s (or press Space) to capture. After the
 * four corners, the calibration is built, saved and applied (onSave), then a
 * centre target checks it and reports the error in cm.
 *
 * Keys: Space capture · Backspace redo previous · R reset to default ·
 *       E copy JSON · Enter or Esc close.
 */
export function KinectCalibration({ bodies, status, calibration, onSave, onReset, onClose }) {
  const [step, setStep] = useState(0);
  const [captures, setCaptures] = useState([]); // floor points, mm
  const [progress, setProgress] = useState(0);  // dwell, 0–1
  const [message, setMessage] = useState(null);
  const [verifyErrorCm, setVerifyErrorCm] = useState(null);

  const bodiesRef = useRef(bodies);
  useEffect(() => { bodiesRef.current = bodies; }, [bodies]);

  // Everything the dwell loop reads, kept current without restarting it.
  const loop = useRef({ samples: [], awayFrom: null });
  const stateRef = useRef({ step, captures, calibration });
  useEffect(() => { stateRef.current = { step, captures, calibration }; }, [step, captures, calibration]);

  // Records a capture for the current step. Re-assigned after each render
  // so it always sees the latest props.
  const capture = useRef(null);
  useEffect(() => { capture.current = (floor) => {
    const { step: s, captures: caps, calibration: cal } = stateRef.current;
    loop.current.samples = [];
    loop.current.awayFrom = floor;
    setProgress(0);

    if (s < VERIFY_STEP) {
      const next = [...caps, floor];
      setCaptures(next);
      beep(s === VERIFY_STEP - 1 ? 1320 : 880);
      if (next.length === CALIBRATION_TARGETS.length) {
        const built = buildCalibration({
          joint: TRACKED_JOINT,
          createdAt: new Date().toISOString(),
          points: next.map((f, i) => ({ floor: f, field: { x: CALIBRATION_TARGETS[i].x, y: CALIBRATION_TARGETS[i].y } })),
        });
        if (!built) {
          setMessage('Those four points don’t form a usable shape (out of order, or in a line). Starting over.');
          setCaptures([]);
          setStep(0);
          beep(220);
          return;
        }
        onSave(built);
        setMessage('Calibration saved and applied. Now stand on the centre target to check it.');
      } else {
        setMessage(null);
      }
      setStep(s + 1);
    } else if (s === VERIFY_STEP && cal) {
      const expected = cal.toFloor(VERIFY_TARGET);
      const errCm = expected ? Math.round(dist(expected, floor) / 10) : null;
      setVerifyErrorCm(errCm);
      onSave({ ...cal, verifyErrorCm: errCm });
      beep(1320);
      setMessage(errCm == null ? 'Could not compute the centre error.'
        : `Centre error: ${errCm} cm. ${errCm <= 20 ? 'Looks good.' : 'Over 20 cm: press R to redo, or Backspace to retry a corner.'}`);
      setStep(DONE_STEP);
    }
  }; });

  // Dwell detection: sample the first body ~10×/s.
  useEffect(() => {
    const id = setInterval(() => {
      const { step: s } = stateRef.current;
      if (s >= DONE_STEP) return;
      const withFloor = (bodiesRef.current || []).filter((b) => b.floor);
      const L = loop.current;
      if (withFloor.length !== 1) {
        L.samples = [];
        setProgress(0);
        return;
      }
      const floor = withFloor[0].floor;
      if (L.awayFrom) {
        if (dist(floor, L.awayFrom) < MOVE_AWAY_MM) { setProgress(0); return; }
        L.awayFrom = null;
      }
      const now = performance.now();
      L.samples.push({ t: now, ...floor });
      L.samples = L.samples.filter((p) => now - p.t <= DWELL_MS);
      const m = mean(L.samples);
      if (L.samples.some((p) => dist(p, m) > STILL_MM)) {
        // Moving: keep only the latest sample and start the dwell again.
        L.samples = L.samples.slice(-1);
      }
      const held = now - L.samples[0].t;
      setProgress(Math.min(1, held / DWELL_MS));
      if (held >= DWELL_MS - TICK_MS / 2) capture.current(mean(L.samples));
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Keyboard controls.
  useEffect(() => {
    const onKey = (e) => {
      const { step: s, calibration: cal } = stateRef.current;
      if (e.key === ' ') {
        e.preventDefault();
        const withFloor = (bodiesRef.current || []).filter((b) => b.floor);
        if (s >= DONE_STEP) return;
        if (withFloor.length === 0) { setMessage('Nobody in view to capture.'); beep(220); return; }
        const recent = loop.current.samples.length ? mean(loop.current.samples) : withFloor[0].floor;
        capture.current(recent);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        if (s === 0) return;
        const back = Math.min(s, VERIFY_STEP) - 1;
        setCaptures((c) => c.slice(0, back));
        setStep(back);
        setVerifyErrorCm(null);
        loop.current = { samples: [], awayFrom: null };
        setMessage(`Redo the ${CALIBRATION_TARGETS[back].label} target.`);
      } else if (e.key === 'r' || e.key === 'R') {
        onReset();
        setCaptures([]);
        setStep(0);
        setVerifyErrorCm(null);
        loop.current = { samples: [], awayFrom: null };
        setMessage('Saved calibration cleared. Start again at the top-left target.');
      } else if (e.key === 'e' || e.key === 'E') {
        if (!cal) { setMessage('Nothing to export yet.'); return; }
        const json = JSON.stringify(serializeCalibration(cal), null, 2);
        console.info('[Kinect] calibration JSON (paste into src/kinect-calibration.json):\n' + json);
        navigator.clipboard?.writeText(json)
          .then(() => setMessage('Calibration JSON copied. Paste it into src/kinect-calibration.json and commit.'))
          .catch(() => setMessage('Could not copy; the JSON is in the browser console.'));
      } else if (e.key === 'Escape' || e.key === 'Enter') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onReset]);

  const target = STEPS[step];
  const visibleBodies = (bodies || []).filter((b) => b.field);
  const multiple = (bodies || []).filter((b) => b.floor).length > 1;
  const noFloor = (bodies || []).length > 0 && !(bodies || []).some((b) => b.floor);
  const sample = status?.firstFrameSample;

  return (
    <div className="absolute inset-0 z-40 bg-black/70 text-neutral-200 select-none">
      {/* Targets */}
      {STEPS.map((t, i) => {
        if (i === VERIFY_STEP && step < VERIFY_STEP) return null;
        const current = i === step;
        const done = i < step;
        return (
          <div key={i} className="absolute" style={{ left: `${t.x}%`, top: `${t.y}%`, transform: 'translate(-50%, -50%)' }}>
            {current ? <ActiveTarget progress={progress} /> : (
              <div className={`w-8 h-8 rounded-full border-2 ${done ? 'border-emerald-400 bg-emerald-400/30' : 'border-white/30'}`} />
            )}
          </div>
        );
      })}

      {/* Live body positions under the current mapping */}
      {visibleBodies.map((b, i) => (
        <div key={i} className="absolute pointer-events-none" style={{ left: `${b.field.x}%`, top: `${b.field.y}%`, transform: 'translate(-50%, -50%)' }}>
          <div className={`w-5 h-5 rounded-full border-2 ${b.inBounds ? 'border-white bg-white/40' : 'border-red-400 bg-red-400/30'}`} />
        </div>
      ))}

      {/* Instructions and readout */}
      <div className="absolute left-1/2 top-[20%] -translate-x-1/2 w-[34rem] max-w-[80vw] bg-black/80 border border-white/15 rounded-xl p-5 text-sm">
        <div className="text-xs uppercase tracking-widest text-neutral-400 mb-2">
          Kinect calibration · joint: {TRACKED_JOINT}
        </div>
        <div className="text-lg text-white mb-2">
          {step < VERIFY_STEP && `Step ${step + 1} of 5: stand on the ${target.label} target and hold still`}
          {step === VERIFY_STEP && 'Step 5 of 5: stand on the centre target to check'}
          {step === DONE_STEP && `Done${verifyErrorCm != null ? ` · centre error ${verifyErrorCm} cm` : ''}. Press Enter to close.`}
        </div>
        {message && <div className="text-amber-200 mb-2">{message}</div>}
        {multiple && <div className="text-amber-300 mb-2">More than one person in view: only one person should be in the space while calibrating.</div>}
        {noFloor && <div className="text-red-300 mb-2">Body data has no cameraX/cameraZ fields, so calibration can&apos;t work. Check the first-frame fields below.</div>}
        {status && !status.simulate && status.state !== 'connected' && (
          <div className="text-red-300 mb-2">Not connected to Kinectron ({status.state}).</div>
        )}

        <table className="w-full font-mono text-[11px] text-neutral-300 mt-2">
          <thead className="text-neutral-500">
            <tr><th className="text-left font-normal">#</th><th className="text-right font-normal">X mm</th><th className="text-right font-normal">Z mm</th><th className="text-right font-normal">depthX</th><th className="text-right font-normal">conf</th><th className="text-left font-normal pl-2">joint</th><th className="text-right font-normal">field x,y</th></tr>
          </thead>
          <tbody>
            {(bodies || []).length === 0 && <tr><td colSpan={7} className="text-neutral-500 pt-1">nobody in view</td></tr>}
            {(bodies || []).map((b, i) => (
              <tr key={i} className={b.inBounds ? '' : 'text-red-300'}>
                <td>{i + 1}</td>
                <td className="text-right">{b.floor ? Math.round(b.floor.x) : '–'}</td>
                <td className="text-right">{b.floor ? Math.round(b.floor.z) : '–'}</td>
                <td className="text-right">{Number.isFinite(b.depthX) ? b.depthX.toFixed(3) : '–'}</td>
                <td className="text-right">{b.confidence ?? '–'}</td>
                <td className="pl-2">{b.jointUsed ?? '–'}</td>
                <td className="text-right">{b.field ? `${b.field.x.toFixed(0)},${b.field.y.toFixed(0)}` : '–'}{b.inBounds ? '' : ' out'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {sample && (
          <div className="mt-2 text-[10px] text-neutral-500 font-mono break-words">
            first frame: {sample.jointCount} joints; fields: {sample.jointFields.join(', ')}
          </div>
        )}
        <div className="mt-3 text-[11px] text-neutral-500">
          Space capture · Backspace redo previous · R clear and restart · E copy JSON · Enter/Esc close
          <br />Mapping now: {calibration ? `calibrated (${calibration.source})` : 'legacy bounds (not calibrated)'}
        </div>
      </div>
    </div>
  );
}

function ActiveTarget({ progress }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <svg width="96" height="96" viewBox="0 0 96 96" className="overflow-visible">
      <circle cx="48" cy="48" r="44" fill="none" stroke="white" strokeOpacity="0.25" strokeWidth="2" className="animate-pulse" />
      <circle cx="48" cy="48" r={r} fill="none" stroke="white" strokeOpacity="0.3" strokeWidth="6" />
      <circle
        cx="48" cy="48" r={r} fill="none" stroke="#34d399" strokeWidth="6"
        strokeDasharray={c} strokeDashoffset={c * (1 - progress)}
        transform="rotate(-90 48 48)" strokeLinecap="round"
      />
      <line x1="48" y1="20" x2="48" y2="76" stroke="white" strokeWidth="2" />
      <line x1="20" y1="48" x2="76" y2="48" stroke="white" strokeWidth="2" />
    </svg>
  );
}
