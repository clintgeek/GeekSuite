/**
 * A photo of a nutrition label, made small enough to send.
 *
 * A phone photo is 3–12 MB; the server's front door takes 1 MB. So it is
 * turned upright (EXIF), scaled to at most 1600px, and saved as JPEG, stepping
 * the quality down until it is under 900 KB. Small print on a label is still
 * clear at that size.
 *
 * Everything that touches the browser (decoding, canvas) is injectable, so the
 * steps are testable in jsdom, which has no canvas.
 */
export const LABEL_MAX_EDGE = 1600;
export const LABEL_MAX_BYTES = 900 * 1000;
export const LABEL_QUALITIES = [0.85, 0.75, 0.65, 0.5, 0.35];

export const TOO_BIG_MESSAGE = 'I couldn’t make that photo small enough to send. Take it again a little closer to the label.';
export const NOT_OPENED_MESSAGE = 'I couldn’t open that photo. Try taking it again.';
export const HEIC_MESSAGE = 'This phone’s browser can’t open that kind of photo (HEIC). Take it with the camera from here, or choose a JPEG.';

/** An Error whose message is written for the person. */
export class LabelPhotoError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LabelPhotoError';
    this.plain = message;
  }
}

const looksLikeHeic = (file) => /hei[cf]/i.test(`${file?.type || ''} ${file?.name || ''}`);

const loadViaImg = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  // Browsers apply EXIF rotation to an <img> by default.
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
  img.src = url;
});

/** Decode a photo, upright: createImageBitmap, and an <img> where that won't do it. */
export async function decodeUpright(file, {
  createBitmap = typeof createImageBitmap === 'function' ? createImageBitmap : null,
  loadImage = loadViaImg,
} = {}) {
  if (createBitmap) {
    try {
      return await createBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // An older browser that refuses the option, or the format: try the <img>.
    }
  }
  try {
    return await loadImage(file);
  } catch {
    throw new LabelPhotoError(looksLikeHeic(file) ? HEIC_MESSAGE : NOT_OPENED_MESSAGE);
  }
}

/** @returns {Promise<Blob>} a JPEG under LABEL_MAX_BYTES, or a LabelPhotoError. */
export async function prepareLabelPhoto(file, {
  decode = decodeUpright,
  createCanvas = () => document.createElement('canvas'),
} = {}) {
  const image = await decode(file);
  const width = image.width || image.naturalWidth;
  const height = image.height || image.naturalHeight;
  if (!width || !height) throw new LabelPhotoError(NOT_OPENED_MESSAGE);

  const scale = Math.min(1, LABEL_MAX_EDGE / Math.max(width, height));
  const canvas = createCanvas();
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new LabelPhotoError(NOT_OPENED_MESSAGE);
  // JPEG has no transparency: a clear background would come out black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close?.();

  for (const quality of LABEL_QUALITIES) {
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });
    if (!blob) throw new LabelPhotoError(NOT_OPENED_MESSAGE);
    if (blob.size < LABEL_MAX_BYTES) return blob;
  }
  throw new LabelPhotoError(TOO_BIG_MESSAGE);
}
