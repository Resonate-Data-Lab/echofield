// kinectCalibration.js
//
// Maps Kinect floor coordinates (cameraX, cameraZ, in millimetres) to field
// positions (0–100 on each axis) using a 4-point perspective transform
// (homography), captured by standing on four projected targets. One transform
// covers the Kinect's position, rotation, mirroring, axis swap and keystone,
// so there are no min/max bounds or flip flags to tune by hand.
//
// Where the active calibration comes from, highest priority first:
//   1. localStorage (saved by the on-screen calibration, press C)
//   2. src/kinect-calibration.json (committed default; paste an export here)
//   3. none: useKinectron falls back to its legacy min/max bounds

import committedCalibration from './kinect-calibration.json';

const STORAGE_KEY = 'echofield.kinectCalibration';
export const CALIBRATION_VERSION = 1;

// Field positions (0–100) of the four corner targets, in capture order, and
// the centre target used to check the result.
export const CALIBRATION_TARGETS = [
  { x: 10, y: 10, label: 'top left' },
  { x: 90, y: 10, label: 'top right' },
  { x: 90, y: 90, label: 'bottom right' },
  { x: 10, y: 90, label: 'bottom left' },
];
export const VERIFY_TARGET = { x: 50, y: 50, label: 'centre' };

// Solves the 8 unknowns of a homography that takes each src point to its dst
// point. Returns a 3×3 matrix as a flat array of 9 (h33 = 1), or null if the
// points are degenerate (e.g. three of them in a line).
function solveHomography(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gaussian elimination with partial pivoting.
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    if (Math.abs(A[pivot][col]) < 1e-9) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / A[col][col];
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const h = new Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= A[r][c] * h[c];
    h[r] = s / A[r][r];
  }
  return [...h, 1];
}

function applyHomography(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-12) return null;
  return {
    x: (H[0] * x + H[1] * y + H[2]) / w,
    y: (H[3] * x + H[4] * y + H[5]) / w,
  };
}

// Inverse of a 3×3 matrix (flat array of 9), or null if singular.
function invert3x3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [
    A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det,
  ];
}

// Floor coordinates are converted to metres before solving to keep the
// numbers well-conditioned.
const toMetres = (p) => ({ x: p.x / 1000, y: p.z / 1000 });

/**
 * Builds a usable calibration from its captured points:
 *   points: [{ floor: { x, z } (mm), field: { x, y } (0–100) }, ×4]
 * Returns { ...calibration, toField(floor), toFloor(field) } or null if the
 * points are missing or degenerate.
 */
export function buildCalibration(data) {
  if (!data || !Array.isArray(data.points) || data.points.length !== 4) return null;
  const H = solveHomography(
    data.points.map((p) => toMetres(p.floor)),
    data.points.map((p) => p.field),
  );
  if (!H || H.some((v) => !Number.isFinite(v))) return null;
  const Hinv = invert3x3(H);
  if (!Hinv) return null;

  // A valid floor-to-field mapping keeps all four corners on the same side
  // of the transform's horizon; otherwise the captures were out of order or
  // nearly collinear and the mapping would fold over itself.
  const signs = data.points.map((p) => {
    const m = toMetres(p.floor);
    return Math.sign(H[6] * m.x + H[7] * m.y + H[8]);
  });
  if (!signs.every((s) => s === signs[0])) return null;

  return {
    ...data,
    toField: (floor) => applyHomography(H, floor.x / 1000, floor.z / 1000),
    toFloor: (field) => {
      const p = applyHomography(Hinv, field.x, field.y);
      return p ? { x: p.x * 1000, z: p.y * 1000 } : null;
    },
  };
}

// Plain-data form, for saving and exporting (no functions).
export function serializeCalibration(cal) {
  return {
    version: CALIBRATION_VERSION,
    joint: cal.joint,
    createdAt: cal.createdAt,
    points: cal.points.map((p) => ({
      floor: { x: Math.round(p.floor.x), z: Math.round(p.floor.z) },
      field: { x: p.field.x, y: p.field.y },
    })),
    ...(cal.verifyErrorCm != null ? { verifyErrorCm: cal.verifyErrorCm } : {}),
  };
}

export function loadCalibration() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const cal = buildCalibration(JSON.parse(stored));
      if (cal) return { ...cal, source: 'saved on this computer' };
    }
  } catch { /* unreadable or blocked storage: fall through */ }
  const cal = buildCalibration(committedCalibration);
  return cal ? { ...cal, source: 'src/kinect-calibration.json' } : null;
}

export function saveCalibration(cal) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeCalibration(cal)));
    return true;
  } catch {
    return false;
  }
}

export function clearSavedCalibration() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
