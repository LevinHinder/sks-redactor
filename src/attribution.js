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
export function drawCredit(ctx, name, x, y, w, h) {
  const text = creditText(name);
  if (!text) return;

  const size = Math.max(11, Math.round(h * 0.022));
  // Smaller margins sit the credit closer to the corner (lower + further right).
  const marginX = Math.round(h * 0.018);
  const marginY = Math.round(h * 0.014);
  const tx = x + w - marginX;
  const ty = y + h - marginY;

  ctx.save();
  ctx.font = `600 ${size}px ${FONT_STACK}`;
  try { ctx.letterSpacing = `${(size * 0.02).toFixed(2)}px`; } catch { /* not supported */ }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';

  // Thin dark outline keeps it legible on bright backgrounds.
  ctx.lineWidth = Math.max(1, size * 0.11);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.40)';
  ctx.strokeText(text, tx, ty);

  // Soft shadow + bright fill.
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = Math.max(2, size * 0.18);
  ctx.shadowOffsetY = Math.max(1, size * 0.04);
  ctx.fillStyle = 'rgba(208,208,208,0.95)'; // soft gray, not pure white
  ctx.fillText(text, tx, ty);
  ctx.restore();
}

// The credit uses a system font; make sure fonts are ready before the first
// export so metrics are stable.
export async function fontsReady() {
  try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch { /* ignore */ }
}
