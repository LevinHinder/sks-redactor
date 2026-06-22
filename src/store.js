// Central state + persistence + kernel math. Supports multiple blur ovals per photo.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const LS_KEY = 'sks-redactor-v3'; // bumped: spread remap (50 = old 0) + new defaults

// Resolution-independent defaults for a new oval. rx/ry are fractions of the
// image's shorter side. Slider defaults: intensity / spread(softness) / feather.
const DEFAULTS = {
  rxFrac: 0.18, ryFrac: 0.105,
  angle: 0,
  intensity: 40,  // slider 0-100 (== old 0-20 range); 40 sits in the liked zone
  softness: 50,   // 50 == the old "0" thin smear; below 50 is thinner, above widens
  feather: 80,
  creditName: '',
  creditSize: 50,    // slider 0-100 -> font size as % of image height
  creditOpacity: 95, // slider 0-100 -> text opacity
};

export const state = {
  image: null,          // { bitmap, width, height, name }
  fileHandle: null,
  view: { scale: 1, ox: 0, oy: 0 },
  ovals: [],            // [{ cx, cy, rx, ry, angle, intensity, softness, feather }]
  selected: -1,         // index into ovals, or -1
  template: { ...DEFAULTS }, // settings applied to newly created ovals
  creditName: '',
  creditSize: 50,
  creditOpacity: 95,
  folder: { dirHandle: null, items: [], index: -1, mode: 'none', edits: {} },
};

export function readPersisted() {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(LS_KEY)) || {}) }; }
  catch { return { ...DEFAULTS }; }
}

export function persist() {
  const t = state.template;
  const data = {
    rxFrac: t.rxFrac, ryFrac: t.ryFrac, angle: t.angle,
    intensity: t.intensity, softness: t.softness, feather: t.feather,
    creditName: state.creditName,
    creditSize: state.creditSize, creditOpacity: state.creditOpacity,
  };
  try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch { /* private mode */ }
}

// Called when a new image loads: clear ovals, load the carried-over template.
export function initForImage() {
  const p = readPersisted();
  state.template = { ...p };
  state.creditName = p.creditName || '';
  state.creditSize = typeof p.creditSize === 'number' ? p.creditSize : 50;
  state.creditOpacity = typeof p.creditOpacity === 'number' ? p.creditOpacity : 95;
  state.ovals = [];
  state.selected = -1;
}

// Build a new oval at image-space (cx, cy) from the current template.
export function newOval(cx, cy) {
  const { width: w, height: h } = state.image;
  const minDim = Math.min(w, h);
  const t = state.template;
  return {
    cx, cy,
    rx: clamp(t.rxFrac * minDim, 8, w * 0.95),
    ry: clamp(t.ryFrac * minDim, 8, h * 0.95),
    angle: t.angle,
    intensity: t.intensity,
    softness: t.softness,
    feather: t.feather,
  };
}

// Mirror an oval's current geometry/settings into the template, so the next oval
// (and the next photo) inherits them.
export function syncTemplate(o) {
  if (!state.image) return;
  const minDim = Math.min(state.image.width, state.image.height);
  state.template = {
    rxFrac: o.rx / minDim, ryFrac: o.ry / minDim, angle: o.angle,
    intensity: o.intensity, softness: o.softness, feather: o.feather,
    creditName: state.creditName,
  };
}

// Convert an oval's params into concrete kernel values, scaled to the output buffer.
export function computeKernel(o, scale) {
  const rx = o.rx * scale, ry = o.ry * scale;
  const i01 = o.intensity / 100;
  const s01 = o.softness / 100;
  const f01 = o.feather / 100;
  // Slider 0-100 now spans what used to be intensity 0-20: slider 100 == old-20
  // smear (= 0.2 * the old 13x). Gives fine low-end control over the useful range.
  const L = i01 * 2.6 * rx;                 // smear length along major axis (output px)
  // Spread remap: slider 50 == the previous "0" feel (a thin smear). Below 50 gets
  // even thinner (down to a pure 1-D streak at 0); above 50 widens toward a round blur.
  const sFactor = s01 <= 0.5 ? (s01 / 0.5) * 0.12 : 0.12 + ((s01 - 0.5) / 0.5) * 0.78;
  const S = Math.min(sFactor * ry, 0.55 * L); // perpendicular spread
  return {
    cx: o.cx * scale, cy: o.cy * scale,
    rx, ry, angle: o.angle,
    L, S,
    featherFrac: 0.04 + f01 * 0.85,
  };
}
