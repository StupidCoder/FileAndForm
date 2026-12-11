import type {Point} from '../../cutcharm/src/model';
import type {Anchor} from './panelDesign';

export type TurnSide = 'left' | 'right';
export type EdgeInput = {length?: number; heading?: number; angle?: number; side?: TurnSide};
const radians = Math.PI / 180;
const wrap = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180;

export function measureEdge(start: Point, end: Point, before?: Point) {
  const length = Math.hypot(end.X - start.X, end.Y - start.Y);
  const incoming = before ? Math.atan2(start.Y - before.Y, start.X - before.X) / -radians : 0;
  const heading = length > 1e-8 ? Math.atan2(end.Y - start.Y, end.X - start.X) / -radians : incoming;
  const turn = wrap(heading - incoming);
  const side: TurnSide = turn > 1e-8 ? 'left' : 'right';
  return {length, heading, incoming, angle: 180 - Math.abs(turn), side};
}

export function edgeEndpoint(start: Point, reference: Point, before: Point | undefined, input: EdgeInput): Point {
  const existing = measureEdge(start, reference, before);
  const length = input.length ?? existing.length;
  const direction = input.angle !== undefined && before
    ? existing.incoming + (180 - input.angle) * ((input.side ?? existing.side) === 'left' ? 1 : -1)
    : input.heading ?? existing.heading;
  const angle = direction * radians;
  return {X: start.X + length * Math.cos(angle), Y: start.Y - length * Math.sin(angle)};
}

export function straightEdge(a: Anchor | undefined, b: Anchor | undefined) {
  return !!a && !!b && !a.smooth && !b.smooth && Math.hypot(b.X - a.X, b.Y - a.Y) > 1e-8;
}

/** Reposition a measured run after one edge changes, leaving the first freehand point fixed. */
export function editContourEdge(ring: Anchor[], index: number, input: EdgeInput): Anchor[] {
  const start = ring[index], end = ring[index + 1], before = ring[index - 1];
  if (!straightEdge(start, end)) return ring;
  const previous = straightEdge(before, start) ? before : undefined;
  const next = edgeEndpoint(start, end, previous, input);
  const oldHeading = measureEdge(start, end).heading;
  const newHeading = measureEdge(start, next).heading;
  const rotation = (oldHeading - newHeading) * radians;
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const result = [...ring];
  result[index + 1] = {...end, ...next, measured: true};
  for (let i = index + 2; i < ring.length && ring[i].measured && straightEdge(ring[i - 1], ring[i]); i++) {
    const dx = ring[i].X - end.X, dy = ring[i].Y - end.Y;
    result[i] = {...ring[i], X: next.X + c * dx - s * dy, Y: next.Y + s * dx + c * dy};
  }
  return result;
}

export function moveContourPoint(ring: Anchor[], index: number, point: Point): Anchor[] {
  const moved = [...ring];
  moved[index] = {...moved[index], ...point, measured: undefined};
  if (moved[index + 1]?.measured) moved[index + 1] = {...moved[index + 1], measured: undefined};
  return moved;
}
