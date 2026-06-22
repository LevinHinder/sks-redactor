// Interactive multi-oval reticle layer.
// - click empty space -> create a new oval (selected, ready to drag)
// - click an oval's center -> select + move it
// - click an oval's body -> select it
// - selected oval shows the full bright reticle (handles, arrow, brackets);
//   others are dim outlines. Delete is handled in app.js.

import { state, clamp, newOval, syncTemplate } from './store.js';

const ACCENT = '#C8A06A';
const ACCENT_HI = '#E0BC86';
const DIM = 'rgba(200,160,106,0.5)';
const HIT = 14;
const MIN_R = 6;

export function createOverlay(canvas, onChange) {
  const ctx = canvas.getContext('2d');
  let dpr = 1;
  let drag = null; // { type: center|rx|ry|arrow }

  const imgToDisp = (px, py) => [px * state.view.scale + state.view.ox, py * state.view.scale + state.view.oy];
  const dispToImg = (dx, dy) => [(dx - state.view.ox) / state.view.scale, (dy - state.view.oy) / state.view.scale];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const sel = () => (state.selected >= 0 ? state.ovals[state.selected] : null);

  function geom(o) {
    const ca = Math.cos(o.angle), sa = Math.sin(o.angle);
    const dir = [ca, sa], perp = [-sa, ca];
    const c = imgToDisp(o.cx, o.cy);
    const rxD = o.rx * state.view.scale, ryD = o.ry * state.view.scale;
    const right = [c[0] + dir[0] * rxD, c[1] + dir[1] * rxD];
    const left = [c[0] - dir[0] * rxD, c[1] - dir[1] * rxD];
    const bottom = [c[0] + perp[0] * ryD, c[1] + perp[1] * ryD];
    const top = [c[0] - perp[0] * ryD, c[1] - perp[1] * ryD];
    const arrowLen = rxD + 30 + (o.intensity / 100) * 46;
    const tip = [c[0] + dir[0] * arrowLen, c[1] + dir[1] * arrowLen];
    return { ca, sa, dir, perp, c, rxD, ryD, right, left, bottom, top, tip };
  }

  function hitSelectedHandle(p) {
    const o = sel(); if (!o) return null;
    const g = geom(o);
    if (dist(p, g.tip) <= HIT + 3) return 'arrow';
    if (dist(p, g.right) <= HIT || dist(p, g.left) <= HIT) return 'rx';
    if (dist(p, g.bottom) <= HIT || dist(p, g.top) <= HIT) return 'ry';
    return null;
  }
  function hitCenter(p) {
    for (let i = state.ovals.length - 1; i >= 0; i--) {
      if (dist(p, imgToDisp(state.ovals[i].cx, state.ovals[i].cy)) <= HIT) return i;
    }
    return -1;
  }
  function insideOval(p) {
    for (let i = state.ovals.length - 1; i >= 0; i--) {
      const o = state.ovals[i], g = geom(o);
      const rx = p[0] - g.c[0], ry = p[1] - g.c[1];
      const lx = rx * g.ca + ry * g.sa, ly = -rx * g.sa + ry * g.ca;
      if ((lx * lx) / (g.rxD * g.rxD + 1e-3) + (ly * ly) / (g.ryD * g.ryD + 1e-3) <= 1) return i;
    }
    return -1;
  }

  // ---- drawing ----
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = canvas.width / dpr, h = canvas.height / dpr;
    ctx.clearRect(0, 0, w, h);
    if (!state.image) return;
    state.ovals.forEach((o, i) => { if (i !== state.selected) drawOval(o, false); });
    if (state.selected >= 0 && state.ovals[state.selected]) drawOval(state.ovals[state.selected], true);
  }

  function drawOval(o, isSel) {
    const g = geom(o);
    const [cx, cy] = g.c;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(o.angle);
    ctx.fillStyle = isSel ? 'rgba(200,160,106,0.10)' : 'rgba(200,160,106,0.04)';
    ctx.beginPath(); ctx.ellipse(0, 0, g.rxD, g.ryD, 0, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = isSel ? 2 : 1.25;
    ctx.strokeStyle = isSel ? ACCENT : DIM;
    ctx.beginPath(); ctx.ellipse(0, 0, g.rxD, g.ryD, 0, 0, Math.PI * 2); ctx.stroke();
    if (isSel) {
      ctx.strokeStyle = ACCENT_HI; ctx.lineWidth = 1.5;
      tick(g.rxD, 0, true); tick(-g.rxD, 0, true); tick(0, g.ryD, false); tick(0, -g.ryD, false);
      brackets(g.rxD, g.ryD);
    }
    ctx.restore();

    if (isSel) {
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5; crosshair(cx, cy, 9, 3);
      ctx.strokeStyle = ACCENT_HI; ctx.fillStyle = ACCENT_HI; ctx.lineWidth = 2;
      line(cx, cy, g.tip[0], g.tip[1]); arrowHead(cx, cy, g.tip[0], g.tip[1], 9);
      for (const hp of [g.right, g.left, g.top, g.bottom]) dot(hp, 4.5);
      dot(g.tip, 5);
      const deg = ((o.angle * 180 / Math.PI) % 360 + 360) % 360;
      label(`${deg.toFixed(0)}°`, g.tip[0], g.tip[1]);
    } else {
      ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#15171A'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = DIM; ctx.stroke();
    }
  }

  function tick(x, y, horiz) { ctx.beginPath(); if (horiz) { ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); } else { ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); } ctx.stroke(); }
  function brackets(rx, ry) {
    const s = Math.min(14, rx * 0.4, ry * 0.4) + 6;
    ctx.strokeStyle = 'rgba(200,160,106,0.55)'; ctx.lineWidth = 1.5;
    for (const [x, y, sx, sy] of [[-rx, -ry, 1, 1], [rx, -ry, -1, 1], [rx, ry, -1, -1], [-rx, ry, 1, -1]]) {
      ctx.beginPath(); ctx.moveTo(x + sx * s, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * s); ctx.stroke();
    }
  }
  function crosshair(x, y, len, gap) {
    ctx.beginPath();
    ctx.moveTo(x - len, y); ctx.lineTo(x - gap, y); ctx.moveTo(x + gap, y); ctx.lineTo(x + len, y);
    ctx.moveTo(x, y - len); ctx.lineTo(x, y - gap); ctx.moveTo(x, y + gap); ctx.lineTo(x, y + len);
    ctx.stroke();
  }
  function line(x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
  function arrowHead(x1, y1, x2, y2, size) {
    const a = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath(); ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - size * Math.cos(a - 0.4), y2 - size * Math.sin(a - 0.4));
    ctx.lineTo(x2 - size * Math.cos(a + 0.4), y2 - size * Math.sin(a + 0.4));
    ctx.closePath(); ctx.fill();
  }
  function dot(p, r) {
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
    ctx.fillStyle = '#15171A'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = ACCENT_HI; ctx.stroke();
  }
  function label(text, x, y) {
    ctx.save(); ctx.font = '600 11px ui-monospace, Consolas, monospace'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 10, lx = x + 10, ly = y;
    ctx.fillStyle = 'rgba(16,18,20,0.85)'; ctx.fillRect(lx, ly - 9, w, 18);
    ctx.strokeStyle = 'rgba(200,160,106,0.4)'; ctx.lineWidth = 1; ctx.strokeRect(lx, ly - 9, w, 18);
    ctx.fillStyle = ACCENT_HI; ctx.fillText(text, lx + 5, ly + 1); ctx.restore();
  }

  // ---- pointer ----
  const localPoint = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  function applyDrag(p) {
    const o = sel(); if (!o) return;
    const [ix, iy] = dispToImg(p[0], p[1]);
    if (drag.type === 'center') {
      o.cx = clamp(ix, 0, state.image.width); o.cy = clamp(iy, 0, state.image.height);
    } else if (drag.type === 'arrow') {
      o.angle = Math.atan2(iy - o.cy, ix - o.cx);
    } else if (drag.type === 'rx') {
      const ca = Math.cos(o.angle), sa = Math.sin(o.angle);
      o.rx = clamp(Math.abs((ix - o.cx) * ca + (iy - o.cy) * sa), MIN_R, state.image.width);
    } else if (drag.type === 'ry') {
      const ca = Math.cos(o.angle), sa = Math.sin(o.angle);
      o.ry = clamp(Math.abs(-(ix - o.cx) * sa + (iy - o.cy) * ca), MIN_R, state.image.height);
    }
    syncTemplate(o);
    onChange();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!state.image) return;
    const p = localPoint(e);
    canvas.setPointerCapture(e.pointerId);
    canvas.focus(); // so Delete/keyboard targets the canvas, not a text field
    e.preventDefault();

    const handle = hitSelectedHandle(p);
    if (handle) { drag = { type: handle }; return; }

    const ci = hitCenter(p);
    if (ci >= 0) { state.selected = ci; drag = { type: 'center' }; onChange(true); return; }

    const ii = insideOval(p);
    if (ii >= 0) { state.selected = ii; drag = null; onChange(true); return; }

    // empty space -> create a new oval and start moving it
    const [ix, iy] = dispToImg(p[0], p[1]);
    state.ovals.push(newOval(clamp(ix, 0, state.image.width), clamp(iy, 0, state.image.height)));
    state.selected = state.ovals.length - 1;
    drag = { type: 'center' };
    onChange(true);
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = localPoint(e);
    if (drag) { applyDrag(p); return; }
    if (!state.image) return;
    let cur = 'crosshair';
    if (hitSelectedHandle(p)) cur = 'pointer';
    else if (hitCenter(p) >= 0) cur = 'move';
    else if (insideOval(p) >= 0) cur = 'pointer';
    canvas.style.cursor = cur;
  });

  function end(e) {
    if (drag) { drag = null; onChange(true); }
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  function resize(cssW, cssH, ratio) {
    dpr = ratio;
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    draw();
  }

  return { draw, resize };
}
