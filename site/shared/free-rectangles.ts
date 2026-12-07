export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - 1e-8 && a.x + a.w > b.x + 1e-8 && a.y < b.y + b.h - 1e-8 && a.y + a.h > b.y + 1e-8;

/** MaxRects: split every intersected free rectangle and discard contained ones. */
export function consume(free: Rect[], used: Rect): Rect[] {
  const next: Rect[] = [];
  for (const r of free) {
    if (!intersects(r, used)) {
      next.push(r);
      continue;
    }
    if (used.x > r.x) next.push({...r, w: used.x - r.x});
    if (used.x + used.w < r.x + r.w) next.push({...r, x: used.x + used.w, w: r.x + r.w - used.x - used.w});
    if (used.y > r.y) next.push({...r, h: used.y - r.y});
    if (used.y + used.h < r.y + r.h) next.push({...r, y: used.y + used.h, h: r.y + r.h - used.y - used.h});
  }
  if (next.length > 4000) throw new Error('Sheet layout is too complex. Reduce the number of pieces.');
  return next.filter(
    (r, i) =>
      r.w > 1e-8 &&
      r.h > 1e-8 &&
      !next.some(
        (q, j) =>
          i !== j &&
          q.x <= r.x &&
          q.y <= r.y &&
          q.x + q.w >= r.x + r.w &&
          q.y + q.h >= r.y + r.h &&
          (j < i || q.x !== r.x || q.y !== r.y || q.w !== r.w || q.h !== r.h)
      )
  );
}
