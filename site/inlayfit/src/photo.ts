import type { BitmapPixels } from '../../shared/bitmap-pixels';

export interface Corner { x: number; y: number }
export const wholePhoto: Corner[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** The homography maps the rectangular stock face to the marked photo quad. */
export function stockProjection(corners: Corner[]) {
  const [a, b, c, d] = corners;
  if (!corners.every((p, i) => {
    const q = corners[(i + 1) % 4], r = corners[(i + 2) % 4];
    return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) > .00001;
  })) throw Error('Mark four corners in clockwise order around the stock.');
  const sx = a.x - b.x + c.x - d.x, sy = a.y - b.y + c.y - d.y;
  const bx = b.x - c.x, by = b.y - c.y, dx = d.x - c.x, dy = d.y - c.y;
  const determinant = bx * dy - dx * by;
  const g = (sx * dy - dx * sy) / determinant, h = (bx * sy - sx * by) / determinant;
  return (u: number, v: number) => {
    const w = 1 + g * u + h * v;
    return {
      x: (a.x + (b.x * (1 + g) - a.x) * u + (d.x * (1 + h) - a.x) * v) / w,
      y: (a.y + (b.y * (1 + g) - a.y) * u + (d.y * (1 + h) - a.y) * v) / w,
    };
  };
}

export function rectifyPhoto(source: BitmapPixels, corners: Corner[], widthMm: number, heightMm: number) {
  const map = stockProjection(corners);
  const scale = 1200 / Math.max(widthMm, heightMm);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(widthMm * scale));
  canvas.height = Math.max(1, Math.round(heightMm * scale));
  const context = canvas.getContext('2d');
  if (!context) throw Error('This browser could not read the bitmap.');
  const result = context.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < result.height; y++) for (let x = 0; x < result.width; x++) {
    const sample = map((x + .5) / result.width, (y + .5) / result.height);
    const sx = Math.min(source.width - 1, Math.max(0, sample.x * source.width - .5));
    const sy = Math.min(source.height - 1, Math.max(0, sample.y * source.height - .5));
    const left = Math.floor(sx), top = Math.floor(sy);
    const right = Math.min(left + 1, source.width - 1), bottom = Math.min(top + 1, source.height - 1);
    const u = sx - left, v = sy - top;
    for (let channel = 0; channel < 4; channel++) {
      const px = (i: number, j: number) => source.data[(j * source.width + i) * 4 + channel];
      result.data[(y * result.width + x) * 4 + channel] =
        (px(left, top) * (1 - u) + px(right, top) * u) * (1 - v) +
        (px(left, bottom) * (1 - u) + px(right, bottom) * u) * v;
    }
  }
  context.putImageData(result, 0, 0);
  return canvas.toDataURL('image/webp', .86);
}
