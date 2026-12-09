import {hingePatterns, panelBends, combineBends} from './bends';
import {Matrix4, Vector3} from 'three';
import {boolean, bounds, components, offset, rect, solid} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {alignTabToKerfs, fabricated, mountingContact, mountingFootprint, mountingStations} from './joinery';
import type {Piece, Project, Scene} from './model';
import {outlineFitTolerance} from './wallOutline';
import {stockAllowance} from './stockFits';

const edges = ['lowY', 'highY', 'lowX', 'highX'] as const;
type Edge = (typeof edges)[number];
export type EdgeJoint = {wall: string; receiver: string; edge: Edge; face: 1 | -1; spacing: number};
export const edgeKey = (j: EdgeJoint) => JSON.stringify([j.wall, j.receiver, j.edge, j.face]);

export function validEdgeJoints(project: Project) {
  const joints = project.edgeJoints;
  if (joints === undefined) return true;
  if (!Array.isArray(joints) || joints.length > 1770) return false;
  const ids = new Set(project.parts.filter((p) => p && fabricated(p)).map((p) => p.id));
  return (
    joints.every(
      (j) =>
        j &&
        ids.has(j.wall) &&
        ids.has(j.receiver) &&
        j.wall !== j.receiver &&
        edges.includes(j.edge) &&
        (j.face === 1 || j.face === -1) &&
        Number.isFinite(j.spacing) &&
        j.spacing >= 2 &&
        j.spacing <= 600
    ) && new Set(joints.map(edgeKey)).size === joints.length
  );
}

// Express a side edge in the same developed coordinates used by floor tabs.
function edgeFrame(source: Piece, receiver: Piece, edge: Edge, followInset = false) {
  if (receiver.part.bend || !source.designPaths.length || !receiver.designPaths.length) return;
  const sideways = edge === 'lowX' || edge === 'highX';
  if (source.part.bend && source.part.bend.axis !== (sideways ? 'Y' : 'X')) return;
  const wall = sideways
    ? {
        ...source,
        part: {
          ...source.part,
          bend: combineBends(panelBends(source.part.bend).map((b) => ({...b, axis: 'X'}))),
        },
        paths: source.paths.map((r) => r.map(({X, Y}) => ({X: Y, Y: -X}))),
        designPaths: source.designPaths.map((r) => r.map(({X, Y}) => ({X: Y, Y: -X}))),
        world: source.world.clone().multiply(new Matrix4().makeRotationZ(Math.PI / 2)),
      }
    : source;
  const outward = edge === 'lowY' || edge === 'highX' ? -1 : 1;
  const box = bounds(wall.designPaths);
  const at = outward < 0 ? box.y : box.y + box.h;
  const transform = receiver.world.clone().invert().multiply(wall.world);
  const normal = new Vector3(0, outward, 0).transformDirection(transform);
  if (Math.abs(normal.z) < 1 - 1e-8) return;
  const face = normal.z > 0 ? 1 : -1;
  const surface = face === 1 ? -receiver.part.thickness : 0;
  const distance = (new Vector3(0, at, 0).applyMatrix4(transform).z - surface) * normal.z;
  if (distance < -0.01 || distance >= box.h + receiver.part.thickness - 0.01) return;
  const inset = distance > 0.01;
  if (inset && !followInset) return;
  return {wall, at: inset ? at - outward * distance : at, outward, sideways, transform, face, inset} as const;
}

type Span = [number, number];

// The input intervals are ordered along the developed wall.
function gaps([lo, hi]: Span, occupied: Span[]): Span[] {
  const result: Span[] = [];
  let start = lo;
  for (const [left, right] of occupied) {
    if (left >= hi) break;
    if (left > start) result.push([start, left]);
    start = Math.max(start, right);
  }
  if (start < hi) result.push([start, hi]);
  return result;
}

function projectedSpans(paths: Paths): Span[] {
  return components(paths).map(([outer]) => bounds([outer])).sort((a, b) => a.x - b.x)
    .map(({x, w}) => [x, x + w]);
}

export function edgePattern(project: Project, source: Piece, receiver: Piece, joint: EdgeJoint) {
  const frame = edgeFrame(source, receiver, joint.edge, true);
  if (!frame || frame.face !== joint.face) return;
  const {wall, at, outward, sideways, transform, inset} = frame;
  const depth = receiver.part.thickness, thickness = wall.part.thickness;
  const bandStart = outward < 0 ? at - depth : at;
  const wallBounds = bounds(wall.designPaths);
  const low = Math.max(bandStart, wallBounds.y);
  const high = Math.min(bandStart + depth, wallBounds.y + wallBounds.h);
  if (inset && high - low < 0.001) return;
  function wallRect(left: number, y: number, width: number, height: number) {
    const path = rect(left, y, width, height);
    return sideways ? path.map(({X, Y}) => ({X: -Y, Y: X})) : path;
  }
  // Only collinear segments provide a seating edge. A tangent point on a
  // rounded blank can appear to have width if sampled just inside the outline.
  const stock = bounds(wall.paths);
  const band = inset ? [rect(stock.x, low, stock.w, high - low)] : [];
  const seating = inset
    ? gaps([stock.x, stock.x + stock.w], projectedSpans(boolean(band, wall.paths, 'difference')))
    : wall.designPaths.flatMap((path) =>
        path.flatMap((p, i): Span[] => {
          const q = path[(i + 1) % path.length];
          return Math.max(Math.abs(at - p.Y), Math.abs(at - q.Y)) < 0.001
            ? [[Math.min(p.X, q.X), Math.max(p.X, q.X)]]
            : [];
        })
      );
  const {available} = mountingContact(wall, receiver, at, transform, seating);
  const tabs: Paths = [],
    slots: Paths[] = [];
  const fit = stockAllowance(project, inset ? wall.part : receiver.part);
  const holes = components(receiver.designPaths).flatMap(([, ...holes]) => holes.map(solid));
  const innerMargin = holes.length ? offset(holes, depth / 2) : [];
  const hinges = wall.part.bend ? hingePatterns(wall.part.bend, thickness) : [];
  const tongueSpans: Span[] = [];
  let thinWeb = false;
  for (const [lo, hi] of available) {
    // Leave stock at both ends, including the end fingers of a wrapped wall.
    const margin = Math.max(thickness, depth);
    const length = hi - lo - 2 * margin;
    const width = Math.min(wall.part.tabWidth, joint.spacing / 2, length);
    if (width < Math.max(1, thickness)) continue;
    const count = Math.min(100, Math.max(1, Math.ceil(length / joint.spacing)));
    for (let i = 0; i < count; ++i) {
      const cell = length / count;
      const startOfCell = lo + margin + cell * i;
      const center = alignTabToKerfs(hinges, width, startOfCell + cell / 2,
        startOfCell + width / 2, startOfCell + cell - width / 2);
      const left = center - width / 2;
      const stations = mountingStations(wall, left, left + width);
      const footprint = (z: number, w: number) => mountingFootprint(wall, transform, at, stations, z, w);
      // Open an outside notch where the developed curve approaches the perimeter.
      const beyond = Math.max(0.02, thickness / 4);
      const outside =
        wall.part.mountJoint?.perimeter &&
        !boolean([footprint(beyond, 0.02)], receiver.designPaths, 'intersection').length;
      const start = -thickness - fit / 2;
      const slot = [footprint(start, (outside ? beyond : fit / 2) - start)];
      if (!boolean(slot, receiver.designPaths, 'intersection').length) continue;
      if (innerMargin.length && boolean(slot, innerMargin, 'intersection').length) thinWeb = true;
      if (inset) {
        const tongue = boolean([footprint(-thickness, thickness)], receiver.designPaths, 'intersection');
        if (tongue.length !== 1) continue;
        tabs.push(tongue[0]);
        tongueSpans.push([left, left + width]);
        slots.push([wallRect(left, bandStart - fit / 2, width, depth + fit)]);
      } else {
        tabs.push(wallRect(left, bandStart, width, depth));
        slots.push(slot);
      }
    }
  }
  if (!tabs.length) return;
  // A plate inside the walls supplies the tongues. Trim its shoulders around
  // all wall material at this height, including fingers at adjoining corners.
  const trim: Paths = [];
  if (inset) {
    for (const occupied of projectedSpans(boolean(band, wall.paths, 'intersection'))) {
      for (const [start, end] of gaps(occupied, tongueSpans)) {
        const stations = mountingStations(wall, start, end);
        const beyond = Math.max(0.02, thickness / 4);
        const outside = wall.part.mountJoint?.perimeter && !boolean(
          [mountingFootprint(wall, transform, at, stations, beyond, 0.02)], receiver.designPaths, 'intersection'
        ).length;
        // Extend through fitted perimeter corners to avoid loose slivers.
        if (outside && start === occupied[0]) stations[0] -= outlineFitTolerance;
        if (outside && end === occupied[1]) stations[stations.length - 1] += outlineFitTolerance;
        trim.push(mountingFootprint(wall, transform, at, stations, -thickness, thickness + (outside ? beyond : 0)));
      }
    }
  }
  return {tabs, slots, thinWeb, inset, trim};
}

export function joinMembers(model: Scene, id: string) {
  return model.pieces.filter((piece) => {
    if (!fabricated(piece.part)) return false;
    let part = piece.part;
    while (part.id !== id && part.owner) part = model.byId.get(part.owner)!.part;
    return part.id === id;
  });
}

export function findEdgeJoints(
  project: Project,
  model: Scene,
  first: string,
  second: string,
  spacing: number
) {
  const a = joinMembers(model, first),
    b = joinMembers(model, second);
  if (a.some((p) => b.includes(p))) return [];
  const proposals: EdgeJoint[] = [];
  for (const one of a)
    for (const two of b) {
      for (const [wall, receiver] of [
        [one, two],
        [two, one],
      ]) {
        if (
          !wall.part.flat &&
          (model.supportFor(wall.part) === receiver || wall.part.opposite === receiver.part.id)
        )
          continue;
        if (
          project.joints?.some(
            (j) =>
              (j.a === wall.part.id && j.b === receiver.part.id) ||
              (j.b === wall.part.id && j.a === receiver.part.id)
          )
        )
          continue;
        for (const edge of edges) {
          const frame = edgeFrame(wall, receiver, edge);
          if (!frame) continue;
          const joint = {wall: wall.part.id, receiver: receiver.part.id, edge, face: frame.face, spacing};
          if (edgePattern(project, wall, receiver, joint)) proposals.push(joint);
        }
      }
    }
  return proposals;
}
