/** A label photo must arrive upright and under the server's 1 MB, or not at all. */
import { describe, test, expect, vi } from 'vitest';
import {
  prepareLabelPhoto, decodeUpright, LABEL_MAX_BYTES, LABEL_QUALITIES,
  TOO_BIG_MESSAGE, NOT_OPENED_MESSAGE, HEIC_MESSAGE,
} from '../labelPhoto.js';

const canvasOf = (sizeAt) => {
  const ctx = { fillRect: vi.fn(), drawImage: vi.fn() };
  const tried = [];
  const canvas = {
    getContext: () => ctx,
    toBlob: (done, type, quality) => { tried.push(quality); done({ size: sizeAt(quality), type, quality }); },
  };
  return { canvas, ctx, tried };
};
const photo = { name: 'IMG_1.jpg', type: 'image/jpeg' };
const prepare = (image, sizeAt) => {
  const made = canvasOf(sizeAt);
  return { ...made, result: prepareLabelPhoto(photo, { decode: async () => image, createCanvas: () => made.canvas }) };
};

describe('prepareLabelPhoto', () => {
  test('scales the longest side to 1600 and keeps the shape', async () => {
    const { canvas, ctx, result } = prepare({ width: 3000, height: 4000 }, () => 1000);
    expect(await result).toMatchObject({ type: 'image/jpeg', quality: LABEL_QUALITIES[0] });
    expect([canvas.width, canvas.height]).toEqual([1200, 1600]);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1200, 1600);
  });

  test('never scales a small photo up', async () => {
    const { canvas, result } = prepare({ width: 800, height: 600 }, () => 1000);
    await result;
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
  });

  test('steps the quality down until it is under 900 KB', async () => {
    const { tried, result } = prepare({ width: 1600, height: 1600 }, (q) => (q > 0.7 ? LABEL_MAX_BYTES : LABEL_MAX_BYTES - 1));
    expect((await result).quality).toBe(0.65);
    expect(tried).toEqual([0.85, 0.75, 0.65]);
    expect(LABEL_MAX_BYTES).toBeLessThan(1000 * 1000);
  });

  test('says so when it cannot get there, instead of sending it', async () => {
    const { result } = prepare({ width: 1600, height: 1600 }, () => LABEL_MAX_BYTES * 2);
    await expect(result).rejects.toMatchObject({ plain: TOO_BIG_MESSAGE });
  });
});

describe('decodeUpright', () => {
  test('asks for the EXIF rotation', async () => {
    const createBitmap = vi.fn().mockResolvedValue('upright');
    expect(await decodeUpright(photo, { createBitmap })).toBe('upright');
    expect(createBitmap).toHaveBeenCalledWith(photo, { imageOrientation: 'from-image' });
  });

  test('falls back to an <img>, and explains a photo nothing can open', async () => {
    const createBitmap = vi.fn().mockRejectedValue(new Error('no'));
    expect(await decodeUpright(photo, { createBitmap, loadImage: async () => 'img' })).toBe('img');
    const loadImage = vi.fn().mockRejectedValue(new Error('no'));
    await expect(decodeUpright(photo, { createBitmap, loadImage })).rejects.toMatchObject({ plain: NOT_OPENED_MESSAGE });
    await expect(decodeUpright({ name: 'IMG_2.HEIC', type: '' }, { createBitmap, loadImage })).rejects.toMatchObject({ plain: HEIC_MESSAGE });
  });
});
