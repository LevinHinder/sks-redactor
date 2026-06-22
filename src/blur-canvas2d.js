// CPU directional smear renderer. Renders any number of blur ovals onto the image.
//
// Each oval is a clean anisotropic Gaussian (3-pass box blur in a rotated buffer:
// long along the smear direction, narrow across it) blended through a smoothstep
// feather. A true average -> it smears/redacts instead of darkening. Every oval is
// sampled from the pristine source, so overlapping ovals compose cleanly.

import { computeKernel } from './store.js';

function boxH(buf, bw, bh, r) {
  const ri = Math.max(0, Math.round(r));
  if (ri === 0) return;
  const pre = new Float32Array((bw + 1) * 3);
  for (let y = 0; y < bh; y++) {
    const base = y * bw * 3;
    pre[0] = pre[1] = pre[2] = 0;
    for (let x = 0; x < bw; x++) {
      const b = base + x * 3, p = (x + 1) * 3;
      pre[p] = pre[p - 3] + buf[b];
      pre[p + 1] = pre[p - 2] + buf[b + 1];
      pre[p + 2] = pre[p - 1] + buf[b + 2];
    }
    for (let x = 0; x < bw; x++) {
      const lo = x - ri > 0 ? x - ri : 0;
      const hi = x + ri + 1 < bw ? x + ri + 1 : bw;
      const cnt = hi - lo;
      const pl = lo * 3, ph = hi * 3, b = base + x * 3;
      buf[b] = (pre[ph] - pre[pl]) / cnt;
      buf[b + 1] = (pre[ph + 1] - pre[pl + 1]) / cnt;
      buf[b + 2] = (pre[ph + 2] - pre[pl + 2]) / cnt;
    }
  }
}

function boxV(buf, bw, bh, r) {
  const ri = Math.max(0, Math.round(r));
  if (ri === 0) return;
  const pre = new Float32Array((bh + 1) * 3);
  for (let x = 0; x < bw; x++) {
    pre[0] = pre[1] = pre[2] = 0;
    for (let y = 0; y < bh; y++) {
      const b = (y * bw + x) * 3, p = (y + 1) * 3;
      pre[p] = pre[p - 3] + buf[b];
      pre[p + 1] = pre[p - 2] + buf[b + 1];
      pre[p + 2] = pre[p - 1] + buf[b + 2];
    }
    for (let y = 0; y < bh; y++) {
      const lo = y - ri > 0 ? y - ri : 0;
      const hi = y + ri + 1 < bh ? y + ri + 1 : bh;
      const cnt = hi - lo;
      const b = (y * bw + x) * 3, pl = lo * 3, ph = hi * 3;
      buf[b] = (pre[ph] - pre[pl]) / cnt;
      buf[b + 1] = (pre[ph + 1] - pre[pl + 1]) / cnt;
      buf[b + 2] = (pre[ph + 2] - pre[pl + 2]) / cnt;
    }
  }
}

// Blur one oval: read from `src` (whole-canvas pristine pixels), write into `dst`.
function blurOval(src, dst, outW, outH, k) {
  if (k.L < 0.5 && k.S < 0.5) return;

  const ca = Math.cos(k.angle), sa = Math.sin(k.angle);
  const dx = ca, dy = sa, ex = -sa, ey = ca;
  const maxX = outW - 1, maxY = outH - 1;
  const rL = k.L / 2, rS = k.S / 2;

  const halfBw = k.rx + Math.ceil(rL) + 2;
  const halfBh = k.ry + Math.ceil(rS) + 2;
  const bw = Math.max(1, Math.ceil(2 * halfBw));
  const bh = Math.max(1, Math.ceil(2 * halfBh));
  const buf = new Float32Array(bw * bh * 3);

  // resample source into the rotated buffer (bilinear, global coords)
  for (let by = 0; by < bh; by++) {
    const lv = by + 0.5 - bh / 2;
    for (let bx = 0; bx < bw; bx++) {
      const lu = bx + 0.5 - bw / 2;
      let wx = k.cx + dx * lu + ex * lv;
      let wy = k.cy + dy * lu + ey * lv;
      if (wx < 0) wx = 0; else if (wx > maxX) wx = maxX;
      if (wy < 0) wy = 0; else if (wy > maxY) wy = maxY;
      const xi = wx | 0, yi = wy | 0;
      const xi1 = xi < maxX ? xi + 1 : xi;
      const yi1 = yi < maxY ? yi + 1 : yi;
      const fx = wx - xi, fy = wy - yi, fx1 = 1 - fx, fy1 = 1 - fy;
      const w00 = fx1 * fy1, w10 = fx * fy1, w01 = fx1 * fy, w11 = fx * fy;
      const i00 = (yi * outW + xi) << 2;
      const i10 = (yi * outW + xi1) << 2;
      const i01 = (yi1 * outW + xi) << 2;
      const i11 = (yi1 * outW + xi1) << 2;
      const o = (by * bw + bx) * 3;
      buf[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      buf[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      buf[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
    }
  }

  // Major axis: one uniform box = a clean directional motion streak (a smear, not a
  // soft round blur). Minor axis: a single light box across it for the chosen spread.
  boxH(buf, bw, bh, rL);
  boxV(buf, bw, bh, rS);

  // composite through the feather mask over the oval's bounding box
  const halfX = Math.sqrt((k.rx * ca) ** 2 + (k.ry * sa) ** 2) + 1;
  const halfY = Math.sqrt((k.rx * sa) ** 2 + (k.ry * ca) ** 2) + 1;
  const gx0 = Math.max(0, Math.floor(k.cx - halfX));
  const gx1 = Math.min(maxX, Math.ceil(k.cx + halfX));
  const gy0 = Math.max(0, Math.floor(k.cy - halfY));
  const gy1 = Math.min(maxY, Math.ceil(k.cy + halfY));
  const rx2 = k.rx * k.rx + 1e-3, ry2 = k.ry * k.ry + 1e-3;
  const e0 = 1 - k.featherFrac, e1 = 1;
  const halfBwf = bw / 2, halfBhf = bh / 2, bwMax = bw - 1, bhMax = bh - 1;

  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const relx = gx - k.cx, rely = gy - k.cy;
      const lu = relx * dx + rely * dy;
      const lv = relx * ex + rely * ey;
      const dd = Math.sqrt((lu * lu) / rx2 + (lv * lv) / ry2);
      if (dd >= e1) continue;
      let t = (dd - e0) / (e1 - e0);
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const m = 1 - t * t * (3 - 2 * t);
      if (m <= 0.003) continue;

      let bx = lu + halfBwf - 0.5, by = lv + halfBhf - 0.5;
      if (bx < 0) bx = 0; else if (bx > bwMax) bx = bwMax;
      if (by < 0) by = 0; else if (by > bhMax) by = bhMax;
      const bxi = bx | 0, byi = by | 0;
      const bxi1 = bxi < bwMax ? bxi + 1 : bxi;
      const byi1 = byi < bhMax ? byi + 1 : byi;
      const gxx = bx - bxi, gyy = by - byi, gx1f = 1 - gxx, gy1f = 1 - gyy;
      const b00 = (byi * bw + bxi) * 3;
      const b10 = (byi * bw + bxi1) * 3;
      const b01 = (byi1 * bw + bxi) * 3;
      const b11 = (byi1 * bw + bxi1) * 3;
      const w00 = gx1f * gy1f, w10 = gxx * gy1f, w01 = gx1f * gyy, w11 = gxx * gyy;
      const r = buf[b00] * w00 + buf[b10] * w10 + buf[b01] * w01 + buf[b11] * w11;
      const g = buf[b00 + 1] * w00 + buf[b10 + 1] * w10 + buf[b01 + 1] * w01 + buf[b11 + 1] * w11;
      const bl = buf[b00 + 2] * w00 + buf[b10 + 2] * w10 + buf[b01 + 2] * w01 + buf[b11 + 2] * w11;

      // Blend over the running result (not pristine src) so overlapping ovals
      // keep each other's blur in the intersection instead of reverting to original.
      const di = (gy * outW + gx) << 2;
      const m1 = 1 - m;
      dst[di] = dst[di] * m1 + r * m;
      dst[di + 1] = dst[di + 1] * m1 + g * m;
      dst[di + 2] = dst[di + 2] * m1 + bl * m;
    }
  }
}

export function createCanvas2DRenderer() {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  let bitmap = null, imgW = 0, imgH = 0;

  function setImage(bmp) { bitmap = bmp; imgW = bmp.width; imgH = bmp.height; }

  function render(outW, outH, ovals) {
    outW = Math.max(1, Math.round(outW));
    outH = Math.max(1, Math.round(outH));
    canvas.width = outW;
    canvas.height = outH;

    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    if (!ovals || ovals.length === 0) return;

    const scale = outW / imgW;
    const img = ctx.getImageData(0, 0, outW, outH);
    const dst = img.data;
    const src = new Uint8ClampedArray(dst); // pristine source for all ovals

    for (const o of ovals) blurOval(src, dst, outW, outH, computeKernel(o, scale));

    ctx.putImageData(img, 0, 0);
  }

  return { canvas, setImage, render, isWebGL: false, maxSize: 8192 };
}
