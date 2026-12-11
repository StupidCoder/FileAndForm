import {Vector3} from 'three';
import {area, boolean, bounds, clipLines, components, rect, solid} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {bendPrismTolerance, bendRange, bendSolids, foldFrame, hingePatterns, panelBends} from './bends';
import {alignTabToKerfs, fabricated, mountingContact, mountingFootprint, mountingStations, pairKey} from './joinery';
import {stockAllowance} from './stockFits';
import {solidSection} from './interference';
import type {Piece, Project} from './model';
import {linkedAssemblyMembers} from './sceneParts';

type Span = [number, number];
const tolerance = 0.005;
const notchEndTolerance = 0.025;

function spans(paths: Paths): Span[] {
  return components(paths).map(([outer]) => {
    const {y, h} = bounds([outer]);
    return [y, y + h];
  });
}
function subtract([lo, hi]: Span, blocked: Span[]): Span[] {
  const available: Span[] = [];
  let start = lo;
  for (const [a, b] of blocked.slice().sort((x, y) => x[0] - y[0])) {
    if (b <= start) continue;
    if (a >= hi) break;
    if (a > start) available.push([start, a]);
    start = Math.max(start, b);
  }
  if (hi > start) available.push([start, hi]);
  return available;
}

function section(piece: Piece, origin: Vector3, across: Vector3, along: Vector3, width: number) {
  const inverse = piece.world.clone().invert();
  const o = origin.clone().applyMatrix4(inverse);
  const x = across.clone().transformDirection(inverse);
  const y = along.clone().transformDirection(inverse);
  const half = width / 2;
  const contours = piece.designPaths.map(ring => ring.map(p => ({
    X: (p.X - o.x) * x.x + (p.Y - o.y) * x.y,
    Y: (p.X - o.x) * y.x + (p.Y - o.y) * y.y,
  })));
  const profile = contours.filter(ring => {
    const box = bounds([ring]);
    return box.x <= half + tolerance && box.x + box.w >= -half - tolerance;
  });
  const box = bounds(profile);
  const strip = [rect(-half, box.y, width, box.h)];
  const full = subtract([box.y, box.y + box.h], spans(boolean(strip, profile, 'difference')));
  const slice = (at: number) => clipLines([[{X: at, Y: box.y - 1}, {X: at, Y: box.y + box.h + 1}]], profile)
    .map(line => bounds([line]));
  const left = slice(-half - tolerance), right = slice(half + tolerance);
  const contains = (intervals: ReturnType<typeof slice>, value: number) =>
    intervals.some(({y, h}) => value > y + tolerance && value < y + h - tolerance);
  const hasMaterial = (intervals: ReturnType<typeof slice>, lo: number, hi: number) =>
    intervals.some(({y, h}) => Math.min(y + h, hi) - Math.max(y, lo) > tolerance);
  return {
    full,
    interior: (value: number) => contains(left, value) && contains(right, value),
    band(lo: number, hi: number, extra: number, cutEnds?: {start: boolean; end: boolean}): Paths {
      const w = Math.max(tolerance, half + extra);
      // Extend open notches across the outline so rounding an oblique cut
      // cannot leave a hairline connecting the two sides of the notch.
      const x0 = cutEnds && !hasMaterial(left, lo, hi) ? Math.min(-w, -half - tolerance) : -w;
      const x1 = cutEnds && !hasMaterial(right, lo, hi) ? Math.max(w, half + tolerance) : w;
      const clearAt = (Y: number) => !clipLines([[{X: x0, Y}, {X: x1, Y}]],
        extra > tolerance ? contours : profile).length;
      // An almost flush end can leave a narrow spike against the next edge.
      // Clear it only when the notch reaches the end of the joint and the
      // profile ends within the tolerance across the full width of the cut.
      const y0 = cutEnds?.start && clearAt(lo - notchEndTolerance) ? lo - notchEndTolerance : lo;
      const y1 = cutEnds?.end && clearAt(hi + notchEndTolerance) ? hi + notchEndTolerance : hi;
      return [solid(rect(x0, y0, x1 - x0, y1 - y0).map(p => ({
        X: o.x + p.X * x.x + p.Y * y.x,
        Y: o.y + p.X * x.y + p.Y * y.y,
      })))];
    },
  };
}

function fingerCount(length: number, pitch: number) {
  return Math.min(99, Math.max(3, 2 * Math.round((length / pitch - 1) / 2) + 1));
}

function flatJoint(a: Piece, b: Piece, project: Project) {
  if (a.part.bend || b.part.bend || !a.designPaths.length || !b.designPaths.length) return;
  const normal = (p: Piece) => new Vector3(0, 0, 1).transformDirection(p.world);
  const na = normal(a), nb = normal(b);
  if (Math.abs(na.dot(nb)) > 1e-6) return;
  const along = na.clone().cross(nb);
  const local = along.clone().transformDirection(a.world.clone().invert());
  if ((Math.abs(local.y) > Math.abs(local.x) ? local.y : local.x) < 0) along.negate();
  const mid = (p: Piece) => new Vector3(0, 0, -p.part.thickness / 2).applyMatrix4(p.world);
  const origin = mid(a);
  origin.addScaledVector(nb, mid(b).sub(origin).dot(nb));
  const A = section(a, origin, nb, along, b.part.thickness);
  const B = section(b, origin, na, along, a.part.thickness);
  const key = pairKey(a.part.id, b.part.id);
  const override = project.overlapOverrides?.[key];
  const settings = {pitch: override?.pitch ?? Math.max(6, a.part.thickness * 2, b.part.thickness * 2), flip: override?.flip ?? false};
  const joins = [];
  for (const [a0, a1] of A.full) for (const [b0, b1] of B.full) {
    const lo = Math.max(a0, b0), hi = Math.min(a1, b1);
    if (hi - lo < Math.max(a.part.thickness, b.part.thickness) * 2) continue;
    const center = (lo + hi) / 2;
    const aInside = A.interior(center), bInside = B.interior(center);
    const type = aInside && bInside && Math.abs(a0 - b0) <= tolerance && Math.abs(a1 - b1) <= tolerance
      ? 'cross-lap'
      : aInside !== bInside ? 'tabs and slots' : 'finger joint';
    const cuts: [Paths, Paths] = [[], []];
    const nominal: [Paths, Paths] = [[], []];
    const kept: [Paths, Paths] = [[], []];
    const fit = [stockAllowance(project, a.part) / 2, stockAllowance(project, b.part) / 2];
    const add = (i: 0 | 1, start: number, end: number) => {
      const side = i === 0 ? A : B;
      nominal[i].push(...side.band(start, end, 0));
      kept[1 - i].push(...(i === 0 ? B : A).band(start, end, 0));
      const cutEnds = {start: start === lo, end: end === hi};
      cuts[i].push(...side.band(cutEnds.start ? lo : start - fit[i], cutEnds.end ? hi : end + fit[i], fit[i], cutEnds));
    };
    if (type === 'cross-lap') {
      add(settings.flip ? 1 : 0, lo, center);
      add(settings.flip ? 0 : 1, center, hi);
    } else {
      const count = fingerCount(hi - lo, settings.pitch);
      const first = Number((aInside && !bInside) !== settings.flip);
      for (let i = 0; i < count; i++) {
        const start = lo + (hi - lo) * i / count;
        const end = i === count - 1 ? hi : lo + (hi - lo) * (i + 1) / count;
        add((i + first) % 2 as 0 | 1, start, end);
      }
    }
    joins.push({key, a, b, type, cuts, nominal, kept, ...settings});
  }
  return joins;
}

export type OverlapJoin = NonNullable<ReturnType<typeof flatJoint>>[number];

function foldedJoint(wall: Piece, plate: Piece, project: Project): OverlapJoin[] {
  const bend = wall.part.bend;
  if (bend?.axis !== 'X' || plate.part.bend || !wall.designPaths.length || !plate.designPaths.length) return [];
  const transform = plate.world.clone().invert().multiply(wall.world);
  const direction = new Vector3(0, 1, 0).transformDirection(transform).z;
  if (Math.abs(direction) < 1 - 1e-8) return [];
  const key = pairKey(wall.part.id, plate.part.id);
  const override = project.overlapOverrides?.[key];

  const depth = plate.part.thickness, thickness = wall.part.thickness;
  const wallBox = bounds(wall.designPaths);
  const z = transform.elements[14];
  const y0 = (0 - z) / direction, y1 = (-depth - z) / direction;
  const low = Math.min(y0, y1), high = Math.max(y0, y1);
  if (low < wallBox.y - tolerance || high > wallBox.y + wallBox.h + tolerance) return [];
  const atEdge = Math.abs(low - wallBox.y) <= tolerance ||
    Math.abs(high - wallBox.y - wallBox.h) <= tolerance;
  const y = (low + high) / 2;
  const band = [rect(wallBox.x, low, wallBox.w, depth)];
  const holes = components(boolean(band, wall.designPaths, 'difference')).map(([outer]) => {
    const {x, w} = bounds([outer]);
    return [x, x + w] as Span;
  });
  const spans = subtract([wallBox.x, wallBox.x + wallBox.w], holes);
  const fitted = wall.part.mountJoint?.perimeter;
  const {available} = mountingContact(wall, plate, y, transform, spans, {fitStraightPerimeter: true});
  const pitch = override?.pitch ?? Math.max(12, 4 * thickness);
  const flip = override?.flip ?? false;
  const allowance = [stockAllowance(project, wall.part), stockAllowance(project, plate.part)];
  const patterns = hingePatterns(bend, thickness);
  const nominal: [Paths, Paths] = [[], []];
  const cuts: [Paths, Paths] = [[], []];
  const kept: [Paths, Paths] = [[], []];
  const prismTolerance = bendPrismTolerance(bend, thickness);
  for (const [lo, hi] of available) {
    if (hi - lo < 3 * thickness) continue;
    const count = fingerCount(hi - lo, pitch);
    const step = (hi - lo) / count;
    const borders = Array.from({length: count + 1}, (_, i) => {
      const x = lo + step * i;
      return i && i < count ? alignTabToKerfs(patterns, 0, x, x - step / 4, x + step / 4) : x;
    });
    for (let i = 0; i < count; i++) {
      const left = borders[i], right = borders[i + 1];
      if ((i % 2 === Number(flip)) === atEdge) {
        const footprint = (extra: number, along = 0) => {
          const stations = mountingStations(wall, left - along, right + along);
          return mountingFootprint(wall, transform, y, stations, -thickness - extra, thickness + 2 * extra);
        };
        cuts[1].push(footprint(allowance[1] / 2 + (fitted ? 0.06 : 0), allowance[1] / 2));
        kept[0].push(rect(left, low, right - left, depth));
        nominal[1].push(footprint(prismTolerance + (fitted ? 0.08 : 0)));
      } else {
        cuts[0].push(rect(left - allowance[0] / 2, low - allowance[0] / 2,
          right - left + allowance[0], depth + allowance[0]));
        nominal[0].push(rect(left, low, right - left, depth));
        kept[1].push(mountingFootprint(wall, transform, y,
          mountingStations(wall, left, right), -thickness, thickness));
        // Tangent collision strips extend slightly past the planar footprints.
        nominal[1].push(mountingFootprint(wall, transform, y,
          mountingStations(wall, left, right), -thickness - prismTolerance, thickness + 2 * prismTolerance));
      }
    }
  }
  if (!cuts[0].length || !cuts[1].length) return [];
  return [{key, a: wall, b: plate, type: 'tabs and slots', pitch, flip, cuts, nominal, kept}];
}

// A nearly square corner may land in the last few millimetres of a bend.
// Measure the solid overlap there in the plane across the wall height, then
// project it back into each flat blank for alternating through-cuts.
function bentCorner(a: Piece, b: Piece, project: Project, endA: number, endB: number): OverlapJoin | undefined {
  if (!a.part.bend || !b.part.bend || a.part.bend.axis !== 'X' || b.part.bend.axis !== 'X') return;
  const key = pairKey(a.part.id, b.part.id);
  const override = project.overlapOverrides?.[key];

  const boxA = bounds(a.designPaths), boxB = bounds(b.designPaths);
  const xA = boxA.x + endA * boxA.w, xB = boxB.x + endB * boxB.w;
  const tA = a.part.thickness, tB = b.part.thickness;
  const inverse = a.world.clone().invert();
  const relative = inverse.clone().multiply(b.world);
  const vertical = new Vector3(0, 1, 0).transformDirection(relative).y;
  if (Math.abs(vertical) < 1 - 1e-8) return;
  const along = (y: number) => relative.elements[13] + vertical * y;
  const frameA = foldFrame(a.part.bend, tA, xA, 0);
  const frameB = relative.clone().multiply(foldFrame(b.part.bend, tB, xB, 0));
  const centerA = new Vector3(xA, 0, -tA / 2).applyMatrix4(frameA).setY(0);
  const centerB = new Vector3(xB, 0, -tB / 2).applyMatrix4(frameB).setY(0);
  if (centerA.distanceTo(centerB) > Math.hypot(tA, tB)) return;
  const aTangent = new Vector3(1, 0, 0).transformDirection(frameA);
  const bTangent = new Vector3(1, 0, 0).transformDirection(frameB);
  if (Math.abs(aTangent.dot(bTangent)) > Math.sin(3 * Math.PI / 180)) return;
  const lo = Math.max(boxA.y, Math.min(along(boxB.y), along(boxB.y + boxB.h)));
  const hi = Math.min(boxA.y + boxA.h, Math.max(along(boxB.y), along(boxB.y + boxB.h)));
  if (hi - lo < 2 * Math.max(tA, tB)) return;

  function terminalStrips(piece: Piece, end: number, reach: number) {
    const box = bounds(piece.designPaths);
    const edge = end ? box.x + box.w : box.x;
    const left = end ? edge - reach : edge;
    if (box.w < 2 * reach || boolean([rect(left, box.y, reach, box.h)], piece.designPaths, 'difference').length)
      return [];
    return bendSolids({...piece, paths: piece.designPaths}).flatMap(strip => {
      const stripBox = bounds(strip.paths);
      const start = Math.max(left, stripBox.x), finish = Math.min(left + reach, stripBox.x + stripBox.w);
      if (finish - start < tolerance) return [];
      const frame = inverse.clone().multiply(strip.world);
      const footprint = solid(rect(start, -piece.part.thickness, finish - start, piece.part.thickness).map(p => {
        const point = new Vector3(p.X, 0, p.Y).applyMatrix4(frame);
        return {X: point.x, Y: point.z};
      }));
      return [{footprint, inverse: frame.invert()}];
    });
  }

  const stripsA = terminalStrips(a, endA, 1.25 * tB);
  const stripsB = terminalStrips(b, endB, 1.25 * tA);
  const overlap: Paths = [];
  const stations: [number[], number[]] = [[], []];
  for (const A of stripsA) for (const B of stripsB) {
    for (const ring of boolean([A.footprint], [B.footprint], 'intersection')) {
      overlap.push(ring);
      for (const p of ring) {
        const vertex = new Vector3(p.X, 0, p.Y);
        stations[0].push(vertex.clone().applyMatrix4(A.inverse).x);
        stations[1].push(vertex.applyMatrix4(B.inverse).x);
      }
    }
  }
  // Reject partial overlap and contacts away from the actual ends.
  if (Math.abs(boolean(overlap).reduce((sum, ring) => sum + area(ring), 0)) < 0.9 * tA * tB) return;
  const depths = stations.map((values, i) => {
    const end = i === 0 ? endA : endB, x = i === 0 ? xA : xB;
    return end ? x - Math.min(...values) : Math.max(...values) - x;
  });
  const pitch = override?.pitch ?? Math.max(6, 2 * tA, 2 * tB);
  const flip = override?.flip ?? false;
  const count = fingerCount(hi - lo, pitch);
  const cuts: [Paths, Paths] = [[], []], nominal: [Paths, Paths] = [[], []], kept: [Paths, Paths] = [[], []];
  for (let i = 0; i < count; i++) {
    const cut = (i + Number(flip)) % 2 as 0 | 1;
    const y0 = lo + (hi - lo) * i / count, y1 = lo + (hi - lo) * (i + 1) / count;
    for (const side of [0, 1] as const) {
      const x = side === 0 ? xA : xB, end = side === 0 ? endA : endB;
      const localY = (y: number) => side === 0 ? y : (y - relative.elements[13]) / vertical;
      const low = Math.min(localY(y0), localY(y1)), height = y1 - y0;
      const notch = (extra: number, fit = 0) => {
        const depth = depths[side] + extra;
        return rect(end ? x - depth : x - tolerance, low - fit, depth + tolerance, height + 2 * fit);
      };
      if (side === cut) {
        const fit = stockAllowance(project, side === 0 ? a.part : b.part) / 2;
        cuts[side].push(notch(tolerance + fit, fit));
        nominal[side].push(notch(2 * tolerance));
      } else kept[side].push(notch(0));
    }
  }
  return {key, a, b, type: 'finger joint', pitch, flip, cuts, nominal, kept};
}

function straightEnds(piece: Piece): (Piece | undefined)[] {
  const {bend, thickness} = piece.part;
  if (!bend) return [piece];
  const box = bounds(piece.designPaths);
  const x = bend.axis === 'X';
  const low = x ? box.x : box.y, high = x ? box.x + box.w : box.y + box.h;
  const ranges = panelBends(bend).map(band => bendRange(band, thickness));
  const first = Math.min(...ranges.map(range => range[0]));
  const last = Math.max(...ranges.map(range => range[1]));
  return ([[low, first], [last, high]] as Span[]).map(([start, end]) => {
    if (end - start < 0.001) return;
    const direction = x ? rect(start, box.y, end - start, box.h) : rect(box.x, start, box.w, end - start);
    const station = (start + end) / 2;
    const paths = boolean(piece.designPaths, [direction], 'intersection');
    return paths.length ? {
      ...piece, part: {...piece.part, bend: undefined},
      world: piece.world.clone().multiply(foldFrame(bend, thickness, x ? station : 0, x ? 0 : station)),
      paths, designPaths: paths,
    } : undefined;
  });
}

export function removeCutSlivers(paths: Paths) {
  // Boolean quantization at fitted bend tangencies occasionally leaves
  // islands smaller than a laser kerf. Keep genuine disconnected pieces.
  return components(paths).filter(([outer]) => Math.abs(area(outer)) > tolerance ** 2).flat();
}

export function overlapJoints(project: Project, pieces: Piece[]) {
  const sources = linkedAssemblyMembers(project);
  const order = (id: string) => {
    while (sources.has(id)) id = sources.get(id)!;
    return id;
  };
  const panels = pieces.filter(p => fabricated(p.part)).sort((a, b) =>
    order(a.part.id).localeCompare(order(b.part.id)) || a.part.id.localeCompare(b.part.id));
  const result: OverlapJoin[] = [];
  for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) {
    const a = panels[i], b = panels[j];
    const joins = a.part.bend ? foldedJoint(a, b, project) : b.part.bend ? foldedJoint(b, a, project) : flatJoint(a, b, project);
    if (joins?.length) result.push(...joins);
    else if (a.part.bend || b.part.bend) {
      for (const [i, endA] of straightEnds(a).entries()) for (const [j, endB] of straightEnds(b).entries()) {
        const endJoints = endA && endB ? flatJoint(endA, endB, project) : undefined;
        if (endJoints?.length) result.push(...endJoints.map(joint => ({...joint, a, b})));
        else {
          const corner = bentCorner(a, b, project, i, j);
          if (corner) result.push(corner);
        }
      }
    }
  }
  return result;
}

export function exposedFaces(pieces: Piece[]) {
  let volumes: Piece[] | undefined;
  return (panel: Piece) => {
    if (!fabricated(panel.part) || !(panel.veneerUncutPaths ?? panel.veneerPaths).length) return;
    volumes ??= pieces.filter(p => fabricated(p.part) && p.veneerPaths.length)
      .flatMap(p => bendSolids({...p, paths: p.veneerPaths}));
    const faces = {front: [] as Paths, back: [] as Paths};
    for (const strip of bendSolids({...panel, paths: panel.veneerUncutPaths ?? panel.veneerPaths})) {
      const inverse = strip.world.clone().invert();
      const others = volumes.filter(other => other.part.id !== panel.part.id).map(other => ({
        ...other, world: inverse.clone().multiply(other.world),
      }));
      for (const side of ['front', 'back'] as const) {
        // Front is the negative-Z face in the panel's local coordinates.
        const station = side === 'front' ? -panel.part.thickness - tolerance : tolerance;
        const covered = others.flatMap(other => solidSection(other.paths, other.world, other.part.thickness, station));
        faces[side].push(...boolean(strip.paths, covered, 'difference'));
      }
    }
    return {front: boolean(faces.front), back: boolean(faces.back)};
  };
}
