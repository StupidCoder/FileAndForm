import {panelBends, bendRange, foldFrame} from './bends';
import {Matrix4, Vector3} from 'three';
import {boolean, bounds, clipLines, components, rect, solid} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import type {Part, Piece, Project} from './model';

export interface MountJoint {
  mode: 'tabs' | 'fingers' | 'none';
  flush: boolean;
  count: number;
  spacing?: number;
  margin: number;
  endMargin?: number;
  pinned?: {index: number; offset: number}[];
  centers?: number[]; // Signed distances from the middle of the seating edge.
}
export interface PanelJoint {
  a: string;
  b: string;
  type: 'finger' | 'cross';
  pitch: number;
  split: number; // Fraction of the common height, measured from the top.
  flip: boolean;
  start: number; // Insets from either end of the contact.
  end: number;
}
export const defaultMount = (): MountJoint => ({mode: 'tabs', flush: false, count: 1, margin: 3});
export const newJoint = (a: string, b: string, type: PanelJoint['type']): PanelJoint => ({
  a,
  b,
  type,
  pitch: 9,
  split: 0.5,
  flip: false,
  start: 0,
  end: 0,
});
export const fabricated = (p: Part) => p.kind === 'panel' || p.kind === 'shelf';
export const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort());
const num = (n: unknown, min: number, max: number) =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
export function validMount(m: MountJoint) {
  return (
    !!m &&
    ['tabs', 'fingers', 'none'].includes(m.mode) &&
    typeof m.flush === 'boolean' &&
    Number.isInteger(m.count) &&
    num(m.count, 1, 100) &&
    num(m.margin, 0, 600) &&
    (m.endMargin === undefined || num(m.endMargin, 0, 600)) &&
    (m.spacing === undefined || num(m.spacing, 1, 600)) &&
    (m.pinned === undefined ||
      (Array.isArray(m.pinned) &&
        m.pinned.length <= 100 &&
        m.pinned.every(
          (p) => p && Number.isInteger(p.index) && num(p.index, 0, 99) && num(p.offset, -600, 600)
        ) &&
        new Set(m.pinned.map((p) => p.index)).size === m.pinned.length)) &&
    (m.centers === undefined ||
      (Array.isArray(m.centers) &&
        m.centers.length > 0 &&
        m.centers.length <= 100 &&
        m.centers.every((n) => num(n, -600, 600))))
  );
}
export function validJoints(project: Project) {
  if (project.joints === undefined) return true;
  if (!Array.isArray(project.joints) || project.joints.length > 1770) return false;
  const ids = new Set(project.parts.filter((p) => p && fabricated(p)).map((p) => p.id)),
    keys = new Set<string>();
  return project.joints.every((j) => {
    if (
      !j ||
      !ids.has(j.a) ||
      !ids.has(j.b) ||
      j.a === j.b ||
      !['finger', 'cross'].includes(j.type) ||
      !num(j.pitch, 1, 600) ||
      !num(j.split, 0.01, 0.99) ||
      typeof j.flip !== 'boolean' ||
      !num(j.start, 0, 600) ||
      !num(j.end, 0, 600)
    )
      return false;
    const key = pairKey(j.a, j.b);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}
type Range = [number, number];
const tolerance = 0.01;
function ranges(lines: Paths, axis: 'X' | 'Y'): Range[] {
  return lines.map(
    (line) => [Math.min(...line.map((p) => p[axis])), Math.max(...line.map((p) => p[axis]))] as Range
  );
}
export function footRanges(paths: Paths, edge = 0) {
  const b = bounds(paths);
  return ranges(
    clipLines(
      [
        [
          {X: b.x - 1, Y: edge + (edge < 0 ? 0.005 : -0.005)},
          {X: b.x + b.w + 1, Y: edge + (edge < 0 ? 0.005 : -0.005)},
        ],
      ],
      paths
    ),
    'X'
  );
}
export function seatingSpan(feet: Range[]): Range | undefined {
  if (!feet.length) return;
  return [Math.min(...feet.map(([lo]) => lo)), Math.max(...feet.map(([, hi]) => hi))];
}
function merged(ranges: Range[]) {
  const out: Range[] = [];
  for (const [lo, hi] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && lo <= last[1] + tolerance) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}
type Side = ReturnType<typeof section>;
function section(piece: Piece, origin: Vector3, along: Vector3, across: Vector3, half: number) {
  const inverse = piece.world.clone().invert();
  const o = origin.clone().applyMatrix4(inverse);
  const x = across.clone().transformDirection(inverse),
    y = along.clone().transformDirection(inverse);
  const paths = piece.designPaths.map((r) =>
    r.map((p) => ({X: (p.X - o.x) * x.x + (p.Y - o.y) * x.y, Y: (p.X - o.x) * y.x + (p.Y - o.y) * y.y}))
  );
  const bb = bounds(paths);
  function slice(at: number) {
    return ranges(
      clipLines(
        [
          [
            {X: at, Y: bb.y - 1},
            {X: at, Y: bb.y + bb.h + 1},
          ],
        ],
        paths
      ),
      'Y'
    );
  }
  const left = slice(-half - tolerance),
    right = slice(half + tolerance);
  // A butt joint can meet either outer face without reaching the centre plane.
  const contact = merged([...left, ...right, ...slice(0), ...slice(half - 0.005), ...slice(-half + 0.005)]);
  function point(t: number, s: number) {
    return {X: o.x + x.x * t + y.x * s, Y: o.y + x.y * t + y.y * s};
  }
  function band(lo: number, hi: number, extra = 0) {
    return [
      solid([
        point(-half - extra, lo),
        point(half + extra, lo),
        point(half + extra, hi),
        point(-half - extra, hi),
      ]),
    ];
  }
  // Extend only actual straight exterior edges into a butt joint. Filling the
  // entire overlap rectangle would also fill deliberately designed cutouts.
  const extensions: Paths = [];
  for (const [outline] of components(paths)) {
    const outer = solid(outline);
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i],
        b = outer[(i + 1) % outer.length];
      if (Math.abs(a.X - b.X) > 0.001 || Math.abs(a.Y - b.Y) < tolerance || Math.abs(a.X) > half + tolerance)
        continue;
      const end = b.Y > a.Y ? half : -half;
      if (Math.abs(end - a.X) < 0.001) continue;
      extensions.push(solid([point(a.X, a.Y), point(end, a.Y), point(end, b.Y), point(a.X, b.Y)]));
    }
  }
  return {left, right, contact, point, band, extensions, half};
}
export function contactBetween(a: Piece, b: Piece) {
  if (!fabricated(a.part) || !fabricated(b.part) || !a.veneerPaths.length || !b.veneerPaths.length) return;
  const normal = (p: Piece) => new Vector3(0, 0, 1).transformDirection(p.world);
  const mid = (p: Piece) => new Vector3(0, 0, -p.part.thickness / 2).applyMatrix4(p.world);
  const na = normal(a),
    nb = normal(b);
  if (Math.abs(na.dot(nb)) > 0.0001) return;
  const along = na.clone().cross(nb).normalize();
  const local = along.clone().transformDirection(a.world.clone().invert());
  if ((Math.abs(local.y) >= Math.abs(local.x) ? local.y : local.x) < 0) along.negate();
  const origin = mid(a);
  origin.addScaledVector(nb, mid(b).sub(origin).dot(nb));
  const A = section(a, origin, along, nb, b.part.thickness / 2),
    B = section(b, origin, along, na, a.part.thickness / 2);
  const overlaps = A.contact
    .flatMap((ar) =>
      B.contact.map((br) => ({ar, br, lo: Math.max(ar[0], br[0]), hi: Math.min(ar[1], br[1])}))
    )
    .filter((r) => r.hi - r.lo > 0.1)
    .sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
  if (!overlaps.length) return;
  const {ar, br, lo, hi} = overlaps[0];
  const center = (lo + hi) / 2;
  const contains = (rs: Range[]) => rs.some(([a, b]) => a < center && center < b);
  const interior = (s: Side) => contains(s.left) && contains(s.right);
  return {
    A,
    B,
    ar,
    br,
    lo,
    hi,
    corner: !interior(A) && !interior(B),
    type: interior(A) && interior(B) ? ('cross' as const) : ('finger' as const),
  };
}
export type Contact = NonNullable<ReturnType<typeof contactBetween>>;
export function crossingAtFoot(side: Side, lo: number, hi: number, edge = 0): Range | undefined {
  const a = side.point(0, lo),
    b = side.point(0, hi);
  a.Y -= edge;
  b.Y -= edge;
  if (Math.min(a.Y, b.Y) > 0.02 || Math.max(a.Y, b.Y) < -0.02 || Math.abs(b.Y - a.Y) < 0.001) return;
  const center = a.X - (a.Y * (b.X - a.X)) / (b.Y - a.Y);
  const width = (side.half * Math.hypot(b.X - a.X, b.Y - a.Y)) / Math.abs(b.Y - a.Y);
  return [center - width, center + width];
}
export function applyPanelJoint(
  a: Piece,
  b: Piece,
  c: Contact,
  j: PanelJoint,
  allowances: [number, number],
  nominalCuts?: [Paths, Paths]
) {
  const {A, B, ar, br} = c;
  if (j.type === 'cross') {
    const seam = c.lo + (c.hi - c.lo) * j.split;
    const cut = (piece: Piece, side: Side, range: Range, fromTop: boolean, allowance: number) => {
      const notch = side.band(
        fromTop ? range[0] - 0.02 : seam,
        fromTop ? seam : range[1] + 0.02,
        allowance / 2
      );
      piece.paths = boolean(piece.paths, notch, 'difference');
      nominalCuts?.[piece === a ? 0 : 1].push(
        ...side.band(fromTop ? range[0] - 0.02 : seam, fromTop ? seam : range[1] + 0.02)
      );
    };
    cut(a, A, ar, !j.flip, allowances[0]);
    cut(b, B, br, j.flip, allowances[1]);
  } else {
    const lo = c.lo + j.start,
      hi = c.hi - j.end;
    if (hi - lo < 1) return false;
    const count = Math.max(3, 2 * Math.round(((hi - lo) / j.pitch - 1) / 2) + 1);
    const pitch = (hi - lo) / count;
    for (let i = 0; i < count; i++) {
      const l = lo + i * pitch,
        h = lo + (i + 1) * pitch;
      for (const [piece, side, keep, allowance] of [
        [a, A, (i % 2 === 0) !== j.flip, allowances[0]],
        [b, B, (i % 2 === 1) !== j.flip, allowances[1]],
      ] as const) {
        const band = side.band(l, h);
        if (keep) {
          piece.paths = boolean(piece.paths, boolean(side.extensions, band, 'intersection'));
          piece.tabs.push(...boolean(piece.paths, band, 'intersection'));
        } else {
          piece.paths = boolean(
            piece.paths,
            side.band(l - allowance / 2, h + allowance / 2, Math.max(0, allowance / 2)),
            'difference'
          );
          nominalCuts?.[piece === a ? 0 : 1].push(...band);
        }
      }
    }
    for (const [piece, side] of [
      [a, A],
      [b, B],
    ] as const)
      piece.veneerPaths = boolean(
        piece.veneerPaths,
        boolean(side.extensions, side.band(lo, hi), 'intersection')
      );
  }
  return true;
}

// Project the entire wall thickness onto the receiving face. Even a small hole
// inside that footprint can make a proposed slot unusable.
export function mountingContact(child: Piece, support: Piece, edge: number, toFace: Matrix4) {
  const available: Range[] = [],
    outside: Range[] = [];
  const bend = child.part.bend;
  let ranges = footRanges(child.designPaths, edge);
  if (bend?.axis === 'X') {
    for (const band of panelBends(bend)) {
      const [start, end] = bendRange(band, child.part.thickness);
      ranges = ranges
        .flatMap(
          ([lo, hi]) =>
            [
              [lo, Math.min(hi, start)],
              [Math.max(lo, end), hi],
            ] as Range[]
        )
        .filter(([lo, hi]) => hi > lo);
    }
  }
  for (const [lo, hi] of ranges) {
    const frame = bend
      ? toFace.clone().multiply(foldFrame(bend, child.part.thickness, (lo + hi) / 2, edge))
      : toFace;
    const fromFace = frame.clone().invert();
    const strip = [
      solid(
        rect(lo, -child.part.thickness, hi - lo, child.part.thickness).map(({X, Y}) => {
          const pt = new Vector3(X, edge, Y).applyMatrix4(frame);
          return {X: pt.x, Y: pt.y};
        })
      ),
    ];
    function complement(polygons: Paths) {
      const covered = merged(
        components(polygons).map(([outer]) => {
          const xs = outer.map((pt) => new Vector3(pt.X, pt.Y, 0).applyMatrix4(fromFace).x);
          return [Math.min(...xs), Math.max(...xs)] as Range;
        })
      );
      let start = lo;
      const result: Range[] = [];
      for (const [a, b] of covered) {
        if (a > start + 0.002) result.push([start, Math.min(hi, a)]);
        start = Math.max(start, b);
      }
      if (hi > start + 0.002) result.push([start, hi]);
      return result;
    }
    available.push(...complement(boolean(strip, support.designPaths, 'difference')));
    outside.push(...complement(boolean(strip, support.designPaths, 'intersection')));
  }
  return {available, outside};
}
export function mountLayout(part: Part, paths: Paths, blocked: Range[] = [], edge = 0, contact?: Range[]) {
  const m =
    (edge === 0 ? part.mountJoint : part.oppositeJoint) ??
    (part.kind === 'shelf'
      ? {...defaultMount(), count: 2, margin: Math.max(0, part.width / 4 - part.tabWidth / 2)}
      : defaultMount());
  const original = footRanges(paths, edge);
  const feet = contact ?? original;
  const foot = seatingSpan(feet);

  if (!foot || m.mode === 'none') return {tabs: [] as Range[], foot};
  const [left, right] = foot;
  const [lo, hi] = seatingSpan(original)!;
  const mid = (lo + hi) / 2;
  const length = right - left - m.margin - (m.endMargin ?? m.margin);
  const fingers = m.spacing ? Math.min(100, Math.max(1, Math.ceil(length / m.spacing))) : m.count;
  const width = m.mode === 'fingers' ? length / (2 * fingers + 1) : part.tabWidth;
  if (width < 0.1) return {tabs: [] as Range[], foot, error: 'The joint span is too short.'};
  const inset = m.mode === 'fingers' ? 1.5 * width : width / 2;
  const low = left + m.margin + inset,
    high = right - (m.endMargin ?? m.margin) - inset;
  const count =
    m.mode === 'fingers'
      ? fingers
      : m.spacing
        ? Math.max(1, Math.min(100, Math.ceil(Math.max(0, high - low) / m.spacing) + 1))
        : m.count;
  const centers =
    m.centers?.map((x) => mid + x) ??
    Array.from(
      {length: count},
      (_, i) => (count === 1 ? (low + high) / 2 : low + ((high - low) * i) / (count - 1)) + part.tabOffset
    );
  const pins = new Map(m.centers ? [] : m.pinned?.map((p) => [p.index, mid + p.offset]));
  const tabs: Range[] = [];
  const occupied: Range[] = [...blocked];
  // Reserve hand-positioned tabs before distributing the rest. Keep the output
  // in pattern order so dragging a handle always changes the same tab.
  const indices = centers.map((_, i) => i).sort((a, b) => Number(pins.has(b)) - Number(pins.has(a)));
  let error: string | undefined;
  for (const i of indices) {
    let center = pins.get(i) ?? centers[i];
    const manual = !!m.centers || pins.has(i);
    const legal = (x: number) =>
      feet.some(([lo, hi]) => x >= lo + width / 2 - 0.001 && x <= hi - width / 2 + 0.001) &&
      (manual || (x >= low - 0.001 && x <= high + 0.001)) &&
      !occupied.some(([lo, hi]) => x + width / 2 > lo - 0.1 && x - width / 2 < hi + 0.1);
    if (!legal(center) && !manual) {
      const alternatives = [
        low,
        high,
        ...feet.flatMap(([lo, hi]) => [lo + width / 2, hi - width / 2]),
        ...occupied.flatMap(([lo, hi]) => [lo - width / 2 - 0.2, hi + width / 2 + 0.2]),
      ];
      center =
        alternatives.filter(legal).sort((a, b) => Math.abs(a - center) - Math.abs(b - center))[0] ?? center;
    }
    if (!legal(center)) error = 'A tab conflicts with another joint or the panel edge.';
    tabs[i] = [center - width / 2, center + width / 2];
    occupied.push(tabs[i]);
  }
  if (m.spacing && !m.centers) {
    const ordered = tabs.map(([a, b]) => (a + b) / 2).sort((a, b) => a - b);
    if (ordered.some((v, i) => i > 0 && v - ordered[i - 1] > m.spacing! + 0.01))
      error ??= 'The tabs cannot meet the maximum spacing on this edge.';
  }
  return {tabs, foot, error};
}
