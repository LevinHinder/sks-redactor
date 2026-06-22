// Consistent photographer credit, stamped in the bottom-right corner.
// Size and margin are derived from the target height, so it looks identical
// in the live preview and the full-resolution export.

const FONT_STACK = `"Segoe UI", system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif`;

export function creditText(name) {
  const n = (name || '').trim();
  return n ? `© by ${n} for SKS` : '';
}

// Draw the credit into `ctx`, positioned inside the rect (x, y, w, h) which
// describes where the image sits in the target canvas (CSS px for preview,
// image px for export).
// sizeFrac = font height as a fraction of the image height; opacity = 0..1.
export function drawCredit(ctx, name, x, y, w, h, sizeFrac = 0.0225, opacity = 0.95) {
  const text = creditText(name);
  if (!text || opacity <= 0) return;

  const size = Math.max(8, Math.round(h * sizeFrac));
  const marginX = Math.round(h * 0.018);
  const marginY = Math.round(h * 0.014);
  const tx = x + w - marginX;
  const ty = y + h - marginY;

  ctx.save();
  ctx.font = `600 ${size}px ${FONT_STACK}`;
  try { ctx.letterSpacing = `${(size * 0.02).toFixed(2)}px`; } catch { /* not supported */ }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';

  // No hard outline — just a faint soft shadow (fading with opacity) for legibility.
  ctx.shadowColor = `rgba(0,0,0,${(0.4 * opacity).toFixed(3)})`;
  ctx.shadowBlur = Math.max(2, size * 0.16);
  ctx.shadowOffsetY = Math.max(1, size * 0.04);
  ctx.fillStyle = `rgba(210,210,210,${opacity})`;
  ctx.fillText(text, tx, ty);
  ctx.restore();
}

// The credit uses a system font; make sure fonts are ready before the first
// export so metrics are stable.
export async function fontsReady() {
  try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch { /* ignore */ }
}
