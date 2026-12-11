import type {Paths, Point} from '../cutcharm/src/model';

const epsilon = 1e-8;
const tolerance = 0.015; // Maximum chord error in millimetres.
const distance = (a: Point, b: Point) => Math.hypot(a.X - b.X, a.Y - b.Y);

/** Round one path. Explicit point radii override the default radius. */
export function filletPath(
  path: Point[], radius: number, closed: boolean,
  radii?: ReadonlyMap<Point, number>, report?: (point: Point, radius: number) => void
): Point[] {
  if (path.length < 3) return path;
  const repeatsStart = distance(path[0], path[path.length - 1]) < epsilon;
  const loop = closed || repeatsStart;
  const unique: Point[] = [];
  for (const p of path) {
    if (!unique.length || distance(p, unique[unique.length - 1]) > epsilon) unique.push(p);
  }
  if (repeatsStart && unique.length > 1) unique.pop();
  // Collinear subdivisions belong to one straight edge and should allow its full length for a fillet.
  const points = unique.filter((p, i) => {
    if (!loop && (i === 0 || i === unique.length - 1)) return true;
    const a = unique[(i + unique.length - 1) % unique.length],
      b = unique[(i + 1) % unique.length];
    const ux = p.X - a.X,
      uy = p.Y - a.Y,
      vx = b.X - p.X,
      vy = b.Y - p.Y;
    return ux * vx + uy * vy <= 0 || Math.abs(ux * vy - uy * vx) > epsilon * distance(a, p) * distance(p, b);
  });
  const n = points.length;
  if (n < 3) return path;
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % n],
      length = distance(a, b);
    return {x: (b.X - a.X) / length, y: (b.Y - a.Y) / length, length};
  });
  const corners = points.map((point, i) => {
    const a = edges[(i + n - 1) % n],
      b = edges[i];
    const angle = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
    const half = Math.abs(angle) / 2;
    const round = (loop || (i > 0 && i < n - 1)) && Math.PI / 2 - half > epsilon;
    const r = radii?.get(point) ?? radius;
    return {angle, radius: r, trim: round ? r * Math.tan(half) : 0};
  });
  // Adjacent fillets share the available straight edge. Reduce only those that compete for space.
  const fits = edges.map((e, i) =>
    Math.min(1, e.length / (corners[i].trim + corners[(i + 1) % n].trim || 1))
  );
  const result: Point[] = [];
  function append(p: Point) {
    if (!result.length || distance(result[result.length - 1], p) > epsilon) result.push(p);
  }
  for (const [i, p] of points.entries()) {
    const prev = (i + n - 1) % n,
      a = edges[prev],
      b = edges[i],
      {angle, trim} = corners[i];
    const scale = Math.min(fits[prev], fits[i]),
      r = corners[i].radius * scale,
      d = trim * scale;
    if (!d || (!radii?.has(p) && Math.abs(angle) < Math.PI / 8 && d * Math.tan(Math.abs(angle) / 4) < tolerance)) {
      append(p);
      continue;
    }
    report?.(p, r);
    const start = {X: p.X - d * a.x, Y: p.Y - d * a.y};
    const sign = Math.sign(angle),
      nx = -a.y * sign,
      ny = a.x * sign;
    append(start);
    const maxAngle = Math.min(Math.PI / 6, 2 * Math.acos(Math.max(0, 1 - tolerance / r)));
    const count = Math.ceil(Math.abs(angle) / maxAngle);
    for (let j = 1; j < count; j++) {
      const t = (angle * j) / count,
        u = 1 - Math.cos(t),
        v = Math.sin(t);
      append({X: start.X + r * (nx * u + ny * v), Y: start.Y + r * (ny * u - nx * v)});
    }
    append({X: p.X + d * b.x, Y: p.Y + d * b.y});
  }
  if (loop && result.length > 1 && distance(result[0], result[result.length - 1]) < epsilon) result.pop();
  if (repeatsStart) result.push(result[0]);
  return result;
}

/** Apply tangent circular fillets in drawing units, retaining winding and open stroke endpoints. */
export function roundCorners(paths: Paths, radius = 0, closed = true): Paths {
  return radius > 0 && Number.isFinite(radius) ? paths.map((path) => filletPath(path, radius, closed)) : paths;
}
