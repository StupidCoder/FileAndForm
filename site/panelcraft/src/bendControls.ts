import {bounds} from '../../cutcharm/src/geometry';
import {bandLength, foldedPoint, placementAtStation, type Bend} from './bends';
import {resizeFrame, type AssemblyEdit} from './assemblyResize';
import type {Piece} from './model';

export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
export const precision = (n: number) => Number(n.toFixed(5));
export type BendGrip =
  | 'first'
  | 'last'
  | 'curve'
  | 'startLine'
  | 'endLine'
  | 'radius'
  | 'startAngle'
  | 'endAngle';
export const bendGrips: Record<BendGrip, string> = {
  first: 'Extend first flat',
  last: 'Extend last flat',
  curve: 'Edit curve',
  startLine: 'Move bend start',
  endLine: 'Move bend end',
  radius: 'Adjust inside radius',
  startAngle: 'Rotate first flat',
  endAngle: 'Rotate last flat',
};

export function profileDimensions(piece: Piece, b: Bend) {
  const box = bounds(piece.designPaths),
    x = b.axis === 'X',
    dir = b.reverse ? -1 : 1;
  const lo = x ? box.x : box.y,
    hi = lo + (x ? box.w : box.h);
  const first = b.reverse ? hi : lo,
    last = b.reverse ? lo : hi;
  const arc = bandLength(b, piece.part.thickness);
  return {
    first,
    last,
    dir,
    arc,
    after: b.start + dir * arc,
    mid: x ? box.y + box.h / 2 : box.x + box.w / 2,
    across: x ? box.h : box.w,
  };
}
export function gripStation(piece: Piece, b: Bend, grip: BendGrip) {
  const {first, last, dir, arc, after} = profileDimensions(piece, b);
  switch (grip) {
    case 'first':
      return first;
    case 'last':
      return last;
    case 'startAngle':
    case 'startLine':
      return b.start;
    case 'endAngle':
    case 'endLine':
      return after;
    default:
      return b.start + (dir * arc) / 2;
  }
}
export function bendPoint(piece: Piece, b: Bend, station: number, across: number) {
  const x = b.axis === 'X';
  return foldedPoint(
    x ? station : across,
    x ? across : station,
    -piece.part.thickness / 2,
    b,
    piece.part.thickness
  ).applyMatrix4(piece.world);
}

export function canExtend(piece: Piece, b: Bend, grip: 'first' | 'last') {
  const f = resizeFrame(piece);
  if (!f) return false;
  const upper = (grip === 'last') !== b.reverse;
  return b.axis === 'X' || (!f.span && !(f.seated && upper));
}

// Move just the stock boundary in panel coordinates. Registration holes, the
// bend station, mounted children and design artwork keep their local origins.
export function extendFlat(
  piece: Piece,
  b: Bend,
  grip: 'first' | 'last',
  extra: number
): AssemblyEdit | undefined {
  if (!canExtend(piece, b, grip)) return;
  const {first, last, dir, arc} = profileDimensions(piece, b);
  const before = (b.start - first) * dir;
  const flat = grip === 'first' ? before : (last - first) * dir - before - arc;
  const size = b.axis === 'X' ? piece.part.width : piece.part.height;
  return moveStockEdge(piece, b, grip, clamp(extra, Math.max(-flat, 1 - size), 600 - size));
}

function moveStockEdge(piece: Piece, b: Bend, grip: 'first' | 'last', delta: number): AssemblyEdit {
  const key = b.axis === 'X' ? 'width' : 'height';
  const size = piece.part[key];
  const dir = b.reverse ? -1 : 1;
  const offset = {...(piece.part.stockOffset ?? {x: 0, y: 0})};
  const axis = b.axis === 'X' ? 'x' : 'y';
  if (!(axis === 'y' && resizeFrame(piece)!.seated))
    offset[axis] = precision(offset[axis] + ((grip === 'first' ? -dir : dir) * delta) / 2);
  return {[key]: precision(size + delta), stockOffset: offset};
}
function snapNearby(value: number, increment: number, tolerance: number, free: boolean) {
  const stop = Math.round(value / increment) * increment;
  return !free && Math.abs(value - stop) <= tolerance ? stop : value;
}
export function angleForDrag(degrees: number, free: boolean) {
  return precision(clamp(snapNearby(degrees, 45, 3, free), -175, 175));
}
export function radiusForDrag(mm: number, free: boolean) {
  return precision(clamp(snapNearby(mm, 5, 0.35, free), 1, 600));
}
export const isAngleGrip = (g: BendGrip) => g === 'startAngle' || g === 'endAngle';

// Use screen pixels for both construction viewports and the properties preview.
export function scrubValue(grip: BendGrip, initial: number, dx: number, free: boolean) {
  if (dx === 0) return initial;
  return grip === 'radius' ? radiusForDrag(initial + dx * 0.1, free) : angleForDrag(initial + dx * 0.5, free);
}

export function gripValue(piece: Piece, b: Bend, grip: BendGrip) {
  const {first, last, after, dir} = profileDimensions(piece, b);
  if (grip === 'first' || grip === 'startLine') return (b.start - first) * dir;
  if (grip === 'last' || grip === 'endLine') return (last - after) * dir;
  return isAngleGrip(grip) ? b.angle : b.radius;
}

// A zero angle has no kerf band in the project. During a drag keep its
// station visible, so the pointer can continue through flat to a reverse bend.
export function flatPreview(piece: Piece, bend: Bend, grip: BendGrip): Bend {
  const start = grip === 'startAngle' ? profileDimensions(piece, bend).after : bend.start;
  return {...bend, start, angle: 0};
}

function slideBoundary(piece: Piece, b: Bend, start: boolean, value: number): AssemblyEdit {
  const {first, last, after, dir} = profileDimensions(piece, b);
  const lead = (b.start - first) * dir,
    tail = (last - after) * dir;
  const near = start ? lead : tail,
    far = start ? tail : lead;
  const edge = start ? 'last' : 'first';
  let delta = value - near;
  let stock: AssemblyEdit = {};
  if (canExtend(piece, b, edge)) {
    // When the bend moves by d along the near flat, its displacement along
    // the far flat is d*cos(angle). Trim that projection from the far flat
    // to keep its free edge on its original end plane.
    const cos = Math.cos((b.angle * Math.PI) / 180);
    const growth = 1 - cos;
    const size = b.axis === 'X' ? piece.part.width : piece.part.height;
    let min = -near,
      max = Infinity;
    if (cos > 1e-12) max = far / cos;
    if (cos < -1e-12) min = Math.max(min, far / cos);
    if (growth > 0) {
      min = Math.max(min, (1 - size) / growth);
      max = Math.min(max, (600 - size) / growth);
    }
    delta = clamp(delta, min, max);
    stock = moveStockEdge(piece, b, edge, delta * growth);
  } else {
    // A mounting span or an authored outline can fix the stock dimension.
    delta = clamp(delta, -near, far);
  }
  const bend = {...b, start: b.start + (start ? dir : -dir) * delta};
  const bendPlacement = placementAtStation(
    piece.part.bendPlacement,
    b,
    bend,
    piece.part.thickness,
    start ? first : last
  );
  return {...stock, bend, bendPlacement};
}

export function editGrip(piece: Piece, b: Bend, grip: BendGrip, value: number): AssemblyEdit {
  if (grip === 'first' || grip === 'last')
    return extendFlat(piece, b, grip, value - gripValue(piece, b, grip)) ?? {};
  if (grip === 'startLine' || grip === 'endLine') return slideBoundary(piece, b, grip === 'startLine', value);
  const {first, last, dir, after} = profileDimensions(piece, b);
  const t = piece.part.thickness;
  const midpoint = (b.start + after) / 2;
  const fromStart = grip === 'startAngle';
  const next = {...b};
  if (grip === 'radius') {
    // Allocate the same additional arc length on both sides of the midpoint.
    const halfLength = Math.min(Math.abs(midpoint - first), Math.abs(last - midpoint));
    const max = b.angle === 0 ? 600 : (halfLength * 2) / ((Math.abs(b.angle) * Math.PI) / 180) - t / 2;
    next.radius = clamp(value, 1, Math.min(600, max));
    next.start = midpoint - (dir * bandLength(next, t)) / 2;
  } else if (isAngleGrip(grip)) {
    const available = fromStart ? (after - first) * dir : (last - b.start) * dir;
    const limit = Math.min(175, (available * 180) / (Math.PI * (b.radius + t / 2)));
    next.angle = clamp(value, -limit, limit);
    if (fromStart) next.start = after - dir * bandLength(next, t);
  }
  let anchor = first;
  if (grip === 'radius') anchor = midpoint;
  else if (fromStart) anchor = last;
  const bendPlacement = placementAtStation(piece.part.bendPlacement, b, next, t, anchor);
  return {bend: Math.abs(next.angle) < 1e-8 ? undefined : next, bendPlacement};
}
