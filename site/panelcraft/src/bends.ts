import {Matrix4, Quaternion, Vector3} from 'three';
import {boolean, rect, bounds, clipLines} from '../../cutcharm/src/geometry';
import type {Paths, Point} from '../../cutcharm/src/model';

// A bend edited from its first flat can turn the panel in its mounting frame.
// Store the resulting rigid displacement independently so flattening keeps its pose.
export type BendPlacement = [x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number];
export function validBendPlacement(value: unknown): value is BendPlacement {
  return (
    Array.isArray(value) &&
    value.length === 7 &&
    value.every(Number.isFinite) &&
    Math.abs(Math.hypot(...value.slice(3)) - 1) < 1e-6
  );
}
export function bendPlacementMatrix(p?: BendPlacement) {
  if (!p) return new Matrix4();
  return new Matrix4()
    .makeRotationFromQuaternion(new Quaternion(p[3], p[4], p[5], p[6]))
    .setPosition(p[0], p[1], p[2]);
}
export function placementAtStation(
  placement: BendPlacement | undefined,
  previous: Bend | undefined,
  next: Bend | undefined,
  thickness: number,
  at: number
): BendPlacement | undefined {
  const axis = (previous ?? next)?.axis;
  const x = axis === 'X' ? at : 0,
    y = axis === 'Y' ? at : 0;
  const frame = (b?: Bend) => (b ? foldFrame(b, thickness, x, y) : new Matrix4());
  const delta = frame(previous).multiply(frame(next).invert());
  const transform = bendPlacementMatrix(placement).multiply(delta);
  const position = new Vector3().setFromMatrixPosition(transform);
  const q = new Quaternion().setFromRotationMatrix(transform).normalize();
  if (position.lengthSq() < 1e-18 && Math.abs(q.w) > 1 - 1e-14) return undefined;
  return [position.x, position.y, position.z, q.x, q.y, q.z, q.w];
}

// start is a station in the original panel coordinates. Lengths are measured on the mid-surface.
export interface Bend {
  additional?: Bend[];
  axis: 'X' | 'Y';
  start: number;
  reverse: boolean;
  radius: number;
  angle: number;
  pitch: number;
  slit: number;
  bridge: number;
  testedRadius?: number;
  facing?: Partial<Record<'inner' | 'outer', string>>;
}
// Document order gives each control a stable index. Geometry is composed in
// station order, starting at the anchored end of the original panel.
export function panelBends(b?: Bend): Bend[] {
  if (!b) return [];
  if (!b.additional) return [b];
  const {additional, ...first} = b;
  return [first, ...additional];
}
export function combineBends(bands: Bend[]): Bend | undefined {
  return bands.length > 1 ? {...bands[0], additional: bands.slice(1)} : bands[0];
}
function orderedBands(b: Bend) {
  return panelBends(b).sort((a, c) => (b.reverse ? -1 : 1) * (a.start - c.start));
}
export function separateBands(bands: Bend[], t: number) {
  const ranges = bands.map((b) => bendRange(b, t)).sort((a, c) => a[0] - c[0]);
  return ranges.every((r, i) => !i || r[0] >= ranges[i - 1][1] - 1e-7);
}
export type FaceCorrection = number | number[];
export function validBend(b: Bend): boolean {
  const within = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi;
  return (
    b &&
    ['X', 'Y'].includes(b.axis) &&
    (b.additional === undefined ||
      (Array.isArray(b.additional) &&
        b.additional.every(
          (a) =>
            a && a.additional === undefined && a.axis === b.axis && a.reverse === b.reverse && validBend(a)
        ))) &&
    typeof b.reverse === 'boolean' &&
    within(b.start, -10000, 10000) &&
    within(b.radius, 1, 600) &&
    Number.isFinite(b.angle) &&
    Math.abs(b.angle) > 0 &&
    Math.abs(b.angle) <= 175 &&
    within(b.pitch, 1, 40) &&
    within(b.slit, 2, 100) &&
    within(b.bridge, 1, 30) &&
    (b.facing === undefined ||
      (b.facing &&
        typeof b.facing === 'object' &&
        !Array.isArray(b.facing) &&
        Object.entries(b.facing).every(
          ([side, name]) =>
            ['inner', 'outer'].includes(side) &&
            typeof name === 'string' &&
            name.trim().length > 0 &&
            name.length <= 80
        ))) &&
    (b.testedRadius === undefined || within(b.testedRadius, 1, 600))
  );
}
export function bandLength(b: Bend, thickness: number) {
  return ((b.radius + thickness / 2) * Math.abs(b.angle) * Math.PI) / 180;
}
export function bendRange(b: Bend, thickness: number) {
  const end = b.start + (b.reverse ? -1 : 1) * bandLength(b, thickness);
  return [Math.min(b.start, end), Math.max(b.start, end)];
}
function bendStepCount(b: Bend) {
  return Math.max(1, Math.ceil(Math.abs(b.angle) / 4));
}

// Maximum radial sagitta and end-face displacement of a tangent collision prism.
export function bendPrismTolerance(bend: Bend, thickness: number) {
  return Math.max(...panelBends(bend).map(band => {
    const halfStep = Math.abs(band.angle) * Math.PI / (360 * bendStepCount(band));
    return (band.radius + thickness) * (1 - Math.cos(halfStep)) + thickness * Math.sin(halfStep) / 2;
  }));
}

export function bendStations(b: Bend, thickness: number): number[] {
  if (b.additional)
    return [...new Set(panelBends(b).flatMap((a) => bendStations(a, thickness)))].sort((a, c) => a - c);
  const [lo, hi] = bendRange(b, thickness);
  const count = bendStepCount(b);
  return Array.from({length: count + 1}, (_, i) => lo + ((hi - lo) * i) / count);
}
export function bendFits(b: Bend, thickness: number, paths: Paths): boolean {
  if (b.additional)
    return (
      panelBends(b).every((a) => bendFits(a, thickness, paths)) && separateBands(panelBends(b), thickness)
    );
  const box = bounds(paths),
    [lo, hi] = bendRange(b, thickness);
  const min = b.axis === 'X' ? box.x : box.y,
    length = b.axis === 'X' ? box.w : box.h;
  return lo >= min - 0.001 && hi <= min + length + 0.001;
}
export function foldedPoint(x: number, y: number, z: number, b: Bend, thickness: number): Vector3 {
  if (b.additional) return new Vector3(x, y, z).applyMatrix4(foldFrame(b, thickness, x, y));
  const dir = b.reverse ? -1 : 1,
    sign = Math.sign(b.angle);
  const s = ((b.axis === 'X' ? x : y) - b.start) * dir;
  if (s <= 0) return new Vector3(x, y, z);
  const radius = b.radius + thickness / 2,
    height = z + thickness / 2;
  const arc = Math.min(s, bandLength(b, thickness)),
    a = arc / radius;
  const along = b.start + dir * ((radius - sign * height) * Math.sin(a) + (s - arc) * Math.cos(a));
  const depth =
    -thickness / 2 +
    sign * radius * (1 - Math.cos(a)) +
    height * Math.cos(a) +
    sign * (s - arc) * Math.sin(a);
  return new Vector3(b.axis === 'X' ? along : x, b.axis === 'Y' ? along : y, depth);
}
// Split at each change of scale before unfolding a contour or warping a long score line.
export function divideEdge(a: Point, c: Point, axis: Bend['axis'], stations: number[]) {
  const delta = c[axis] - a[axis];
  const ts = stations
    .filter((v) => v > Math.min(a[axis], c[axis]) && v < Math.max(a[axis], c[axis]))
    .map((v) => (v - a[axis]) / delta)
    .sort((u, v) => u - v);
  return [a, ...ts.map((t) => ({X: a.X + (c.X - a.X) * t, Y: a.Y + (c.Y - a.Y) * t}))];
}
export function facePoint(
  p: Point,
  b: Bend,
  thickness: number,
  front: boolean,
  correction: FaceCorrection = 0
): Point {
  if (b.additional) {
    let shift = 0;
    for (const [i, band] of panelBends(b).entries()) {
      const byBand = Array.isArray(correction) ? (correction[i] ?? 0) : i === 0 ? correction : 0;
      shift += facePoint(p, band, thickness, front, byBand)[b.axis] - p[b.axis];
    }
    return {...p, [b.axis]: p[b.axis] + shift};
  }
  const allowance = Array.isArray(correction) ? (correction[0] ?? 0) : correction;
  const dir = b.reverse ? -1 : 1;
  const arc = Math.max(0, Math.min((p[b.axis] - b.start) * dir, bandLength(b, thickness)));
  const extra = (arc * (front ? 1 : -1) * Math.sign(b.angle) * thickness) / (2 * b.radius + thickness);
  return {...p, [b.axis]: p[b.axis] + dir * (extra + allowance * (arc / bandLength(b, thickness)))};
}
export function facePaths(
  paths: Paths,
  b: Bend | undefined,
  thickness: number,
  front: boolean,
  correction: FaceCorrection = 0
) {
  if (!b) return paths;
  const stations = panelBends(b).flatMap((a) => bendRange(a, thickness));
  return paths.map((r) =>
    r
      .flatMap((p, i) => divideEdge(p, r[(i + 1) % r.length], b.axis, stations))
      .map((p) => facePoint(p, b, thickness, front, correction))
  );
}
// Contiguous bends cut with the same recipe share a row grid, even when
// the editable profile uses several arcs to describe a single curved wall.
export function hingePatterns(b: Bend, thickness: number) {
  const ranges = panelBends(b)
    .map((band, index) => {
      const [lo, hi] = bendRange(band, thickness);
      return {band, lo, hi, index};
    })
    .sort((a, c) => a.lo - c.lo);
  const groups: typeof ranges = [];
  for (const range of ranges) {
    const prev = groups.at(-1),
      band = range.band;
    if (
      prev &&
      Math.abs(prev.hi - range.lo) < 1e-6 &&
      prev.band.pitch === band.pitch &&
      prev.band.slit === band.slit &&
      prev.band.bridge === band.bridge
    ) {
      prev.hi = range.hi;
      prev.index = Math.min(prev.index, range.index);
    } else groups.push(range);
  }
  return groups
    .sort((a, c) => a.index - c.index)
    .map(({band, lo, hi}) => {
      const rows = Math.floor((hi - lo) / band.pitch);
      const first = (lo + hi - (rows - 1) * band.pitch) / 2;
      return {band, lo, hi, first, rows};
    });
}
export function hingeCutGroups(paths: Paths, b: Bend, thickness: number): Paths[] {
  return hingePatterns(b, thickness).map(({band, first, rows}) => cutHingeRows(paths, band, first, rows));
}
export function hingeCuts(paths: Paths, b: Bend, thickness: number): Paths {
  return hingeCutGroups(paths, b, thickness).flat();
}
function cutHingeRows(paths: Paths, b: Bend, first: number, rows: number): Paths {
  if (!paths.length) return [];
  const box = bounds(paths);
  const from = b.axis === 'X' ? box.y : box.x,
    to = from + (b.axis === 'X' ? box.h : box.w);
  const across = b.axis === 'X' ? 'Y' : 'X';
  const point = (at: number, v: number) => (b.axis === 'X' ? {X: at, Y: v} : {X: v, Y: at});
  const scanlines = Array.from({length: rows}, (_, i) => {
    const at = first + b.pitch * i;
    return [point(at, from - 1), point(at, to + 1)];
  });
  const lines: Paths = [];
  for (const segment of clipLines(scanlines, paths)) {
    const at = segment[0][b.axis],
      row = Math.round((at - first) / b.pitch);
    const ends = segment.map((p) => p[across]),
      start = Math.min(...ends),
      end = Math.max(...ends);
    const span = end - start;
    // Stagger the uncut bridges. Leave at least one bridge in every material interval,
    // including narrow tongues beside an opening; let the outside slits reach the edges.
    const cells = Math.max(1, Math.ceil(span / (b.slit + b.bridge))),
      period = span / cells;
    if (period <= 2 * b.bridge) continue;
    let cursor = start;
    for (let i = 0; i < cells; i++) {
      const center = start + (i + (row % 2 ? 0.75 : 0.25)) * period;
      lines.push([point(at, cursor), point(at, center - b.bridge / 2)]);
      cursor = center + b.bridge / 2;
    }
    lines.push([point(at, cursor), point(at, end)]);
  }
  return lines;
}

export function foldFrame(b: Bend, thickness: number, x: number, y: number): Matrix4 {
  if (b.additional) {
    const result = new Matrix4();
    for (const band of orderedBands(b)) result.multiply(foldFrame(band, thickness, x, y));
    return result;
  }
  const dir = b.reverse ? -1 : 1;
  const station = ((b.axis === 'X' ? x : y) - b.start) * dir;
  const arc = Math.max(0, Math.min(station, bandLength(b, thickness)));
  const angle = (dir * Math.sign(b.angle) * arc) / (b.radius + thickness / 2);
  const matrix = b.axis === 'X' ? new Matrix4().makeRotationY(-angle) : new Matrix4().makeRotationX(angle);
  const shift = foldedPoint(x, y, 0, b, thickness).sub(new Vector3(x, y, 0).applyMatrix4(matrix));
  return matrix.setPosition(shift);
}

// Approximate the bend with short planar strips for the existing solid interference test.
export function bendSolids<T extends {part: {bend?: Bend; thickness: number}; world: Matrix4; paths: Paths}>(
  piece: T
): T[] {
  const b = piece.part.bend;
  if (!b || !piece.paths.length) return [piece];
  const box = bounds(piece.paths),
    alongX = b.axis === 'X';
  const low = alongX ? box.x : box.y,
    high = low + (alongX ? box.w : box.h);
  const cuts = [
    low,
    ...bendStations(b, piece.part.thickness).filter((v) => v > low + 0.001 && v < high - 0.001),
    high,
  ];
  // A midpoint tangent prism can protrude past the radial end face of
  // a bent strip. Use the actual end frame for a short cap there so two
  // strips meeting along a smooth seam touch at the correct plane.
  const ranges = panelBends(b).map((band) => bendRange(band, piece.part.thickness));
  const curvedAt = (station: number) => ranges.some(([lo, hi]) => station > lo && station < hi);
  const firstCurve = curvedAt((cuts[0] + cuts[1]) / 2);
  const lastCurve = curvedAt((cuts.at(-2)! + high) / 2);
  const cap = piece.part.thickness * Math.tan(Math.PI / 90) + 0.01;
  if (firstCurve) cuts.splice(1, 0, low + Math.min(cap, (cuts[1] - low) / 3));
  if (lastCurve) cuts.splice(-1, 0, high - Math.min(cap, (high - cuts.at(-2)!) / 3));
  return cuts.slice(1).flatMap((hi, i) => {
    const lo = cuts[i];
    const station = i === 0 && firstCurve ? low : hi === high && lastCurve ? high : (hi + lo) / 2;
    const strip = alongX ? rect(lo, box.y - 1, hi - lo, box.h + 2) : rect(box.x - 1, lo, box.w + 2, hi - lo);
    const paths = boolean(piece.paths, [strip], 'intersection');
    return paths.length
      ? [
          {
            ...piece,
            paths,
            world: piece.world
              .clone()
              .multiply(foldFrame(b, piece.part.thickness, alongX ? station : 0, alongX ? 0 : station)),
          },
        ]
      : [];
  });
}
