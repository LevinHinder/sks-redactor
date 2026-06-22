// Loading (with correct EXIF orientation), encoding, and downloading images.

export function isImageName(name) {
  return /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(name || '');
}

// Decode a Blob/File into an ImageBitmap with EXIF orientation already baked in,
// so phone photos are never sideways. Canvas export strips EXIF anyway, which is
// exactly what we want here.
export async function loadImage(blob, name) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await createImageBitmap(blob); // older engines: orientation may be ignored
  }
  return { bitmap, width: bitmap.width, height: bitmap.height, name: name || 'image' };
}

// Pick output type from the source name; default to JPEG.
export function outputType(name) {
  if (/\.png$/i.test(name)) return { type: 'image/png', quality: undefined };
  if (/\.webp$/i.test(name)) return { type: 'image/webp', quality: 0.92 };
  return { type: 'image/jpeg', quality: 0.92 };
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.92) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not encode image'))),
      type,
      quality
    );
  });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
