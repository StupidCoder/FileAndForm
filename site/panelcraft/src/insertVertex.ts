import type {Point} from '../../cutcharm/src/model';
import {segmentControls, tangentAt, type Anchor, type PanelShape} from './panelDesign';

type Cubic = [Point, Point, Point, Point];
const mix = (a: Point, b: Point, t: number) => ({X: a.X + (b.X - a.X) * t, Y: a.Y + (b.Y - a.Y) * t});
const difference = (a: Point, b: Point) => ({X: a.X - b.X, Y: a.Y - b.Y});
const distance = (a: Point, b: Point) => Math.hypot(a.X - b.X, a.Y - b.Y);

function projection(p: Point, a: Point, b: Point) {
  const dx = b.X - a.X,
    dy = b.Y - a.Y;
  return Math.max(0, Math.min(1, ((p.X - a.X) * dx + (p.Y - a.Y) * dy) / (dx * dx + dy * dy || 1)));
}

function split([a, b, c, d]: Cubic, t: number): [Cubic, Cubic] {
  const ab = mix(a, b, t),
    bc = mix(b, c, t),
    cd = mix(c, d, t);
  const left = mix(ab, bc, t),
    right = mix(bc, cd, t);
  const point = mix(left, right, t);
  return [
    [a, ab, left, point],
    [point, right, cd, d],
  ];
}

export function nearestContourSegment(shape: PanelShape, click: Point, tolerance: number) {
  let best = tolerance;
  let hit: {ring: number; index: number; t: number; position: Point} | undefined;
  function candidate(ring: number, index: number, t: number, position: Point) {
    const d = distance(click, position);
    if (d >= best) return;
    best = d;
    hit = {ring, index, t, position};
  }
  function visit(curve: Cubic, ring: number, index: number, start: number, end: number) {
    const [a, b, c, d] = curve;
    // A Bézier lies inside its controls' bounding box. Ignore distant branches, including on looping curves.
    if (
      curve.every((p) => p.X < click.X - best) ||
      curve.every((p) => p.X > click.X + best) ||
      curve.every((p) => p.Y < click.Y - best) ||
      curve.every((p) => p.Y > click.Y + best)
    )
      return;
    if (Math.max(distance(b, mix(a, d, 1 / 3)), distance(c, mix(a, d, 2 / 3))) <= 0.0001) {
      const t = projection(click, a, d);
      candidate(ring, index, start + t * (end - start), split(curve, t)[0][3]);
      return;
    }
    const [left, right] = split(curve, 0.5);
    const mid = (start + end) / 2;
    visit(left, ring, index, start, mid);
    visit(right, ring, index, mid, end);
  }
  shape.contours.forEach((ring, ri) => {
    const count = shape.open ? ring.length - 1 : ring.length;
    for (let i = 0; i < count; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      if (a.smooth || b.smooth) visit(segmentControls(ring, i, !!shape.open), ri, i, 0, 1);
      else {
        const t = projection(click, a, b);
        candidate(ri, i, t, mix(a, b, t));
      }
    }
  });
  return hit;
}

export function insertVertex(shape: PanelShape, click: Point, tolerance: number) {
  if (shape.contours.reduce((n, r) => n + r.length, 0) >= 20000) return;
  const hit = nearestContourSegment(shape, click, tolerance);
  if (!hit || hit.t <= 0 || hit.t >= 1) return;
  const {ring: ri, index, t, position} = hit;
  const original = shape.contours[ri],
    ring = [...original];
  const next = (index + 1) % ring.length;
  const a = ring[index],
    b = ring[next];
  let vertex: Anchor = position;
  if (a.smooth || b.smooth) {
    const [left, right] = split(segmentControls(original, index, !!shape.open), t);
    if (a.smooth)
      ring[index] = {
        ...a,
        incomingTangent: tangentAt(original, index, shape.open, -1),
        tangent: difference(left[1], a),
      };
    if (b.smooth)
      ring[next] = {
        ...b,
        tangent: tangentAt(original, next, shape.open),
        incomingTangent: difference(b, right[2]),
      };
    vertex = {
      ...left[3],
      smooth: true,
      tangent: difference(right[1], left[3]),
      incomingTangent: difference(left[3], left[2]),
    };
  }
  if (ring[next].measured) ring[next] = {...ring[next], measured: undefined};
  ring.splice(index + 1, 0, vertex);
  return {
    shape: {
      ...shape,
      stockContour: undefined,
      contours: shape.contours.map((r, i) => (i === ri ? ring : r)),
    },
    node: {ring: ri, index: index + 1},
  };
}
