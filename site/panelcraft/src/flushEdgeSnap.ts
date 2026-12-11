import {Matrix4, Vector2, Vector3} from 'three';
import {area, bounds, clipLines, components} from '../../cutcharm/src/geometry';
import {descendants, type Part, type Piece, type Scene} from './model';

const tolerance = 0.002;
const cornerTolerance = 0.025;
const snapDistance = 3;
const snapPixels = 7;
type Edge = {id: string; name: string; a: Vector3; b: Vector3; face: number; gap: number};
type Neighbor = {piece: Piece; relative: Matrix4; normal: Vector3};
export type FlushEdgeSnap = {
  position: Vector3; name: string; flush: {edges: Vector3[]; outline: Vector3[]; endAligned: boolean};
};

function crossesEnd(neighbor: Neighbor, moving: Piece, end: Vector3, tangent: Vector3, shift: Vector3, reach: number) {
  const across = new Vector3(-tangent.y, tangent.x, 0);
  const line = [-reach, reach].map(distance => {
    const point = end.clone().addScaledVector(across, distance);
    return {X: point.x, Y: point.y};
  });
  const inverse = neighbor.relative.clone().invert();
  const contact = clipLines([line], moving.designPaths).map(span => span.map(({X, Y}) => {
    const point = new Vector3(X, Y, -moving.part.thickness / 2).add(shift).applyMatrix4(inverse);
    return {X: point.x, Y: point.y};
  }));
  return clipLines(contact, neighbor.piece.designPaths).some(span => {
    const {w, h} = bounds([span]);
    return Math.hypot(w, h) >= moving.part.thickness;
  });
}

export function flushEdgeSnaps(
  model: Scene, part: Part, hidden: Set<string>, origin: Vector3, axis: string,
  project: (point: Vector3) => Vector2, cameraNormal?: Vector3,
) {
  const moving = model.byId.get(part.id);
  if (!model.joinery || !moving || part.kind !== 'panel' || part.bend || !moving.designPaths.length) return;
  const normal = new Vector3(0, 0, 1).transformDirection(moving.world);
  // Axis-aligned faces already have a plane to snap to in the bounding-box snap.
  if (Math.max(Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)) > 1 - 1e-8) return;
  const allowed = (vector: Vector3) => {
    const masked = new Vector3(
      axis.includes('X') ? vector.x : 0,
      axis.includes('Y') ? vector.y : 0,
      axis.includes('Z') ? vector.z : 0,
    );
    if (axis === 'XYZ' && cameraNormal) masked.addScaledVector(cameraNormal, -masked.dot(cameraNormal));
    return masked;
  };
  const direction = allowed(normal);
  if (direction.lengthSq() < 1e-10) return;
  direction.normalize();

  const inverse = moving.world.clone().invert();
  const movingParts = descendants([...model.byId.values()].map(({part}) => part), part.id);
  const joined = new Set(model.overlaps.flatMap(({a, b}) =>
    a.part.id === part.id ? [b.part.id] : b.part.id === part.id ? [a.part.id] : []));
  const edges: Edge[] = [];
  const neighbors: Neighbor[] = [];
  for (const target of model.pieces) {
    const side = target.part;
    if (movingParts.has(side.id) || hidden.has(side.id) || side.kind !== 'panel' || side.bend) continue;
    const relative = inverse.clone().multiply(target.world);
    if (Math.abs(relative.elements[10]) > 1e-5) continue;
    neighbors.push({piece: target, relative, normal: new Vector3(0, 0, 1).transformDirection(relative)});
    for (const [outer] of components(target.designPaths)) {
      const winding = Math.sign(area(outer));
      for (let i = 0; i < outer.length; i++) {
        const p = outer[i], q = outer[(i + 1) % outer.length];
        const dx = q.X - p.X, dy = q.Y - p.Y;
        if (Math.hypot(dx, dy) < Math.max(2, part.thickness)) continue;
        // The middle of the side's thickness must actually cross the moving face.
        const a = new Vector3(p.X, p.Y, -side.thickness / 2).applyMatrix4(relative);
        const b = new Vector3(q.X, q.Y, -side.thickness / 2).applyMatrix4(relative);
        if (Math.abs(a.z - b.z) > tolerance) continue;
        // Match the face that leaves both sheets on the material side of the edge.
        const inward = winding * (-dy * relative.elements[2] + dx * relative.elements[6]);
        const face = inward > 0 ? -part.thickness : 0;
        edges.push({id: side.id, name: side.name, a, b, face, gap: (a.z + b.z) / 2 - face});
      }
    }
  }
  if (!edges.length) return;

  const groups: {face: number; gap: number; edges: Edge[]}[] = [];
  for (const edge of edges) {
    const group = groups.find(g => g.face === edge.face && Math.abs(g.gap - edge.gap) <= tolerance);
    if (group) group.edges.push(edge);
    else groups.push({face: edge.face, gap: edge.gap, edges: [edge]});
  }
  const component = normal.dot(direction);
  const localOrigin = origin.clone().applyMatrix4(inverse);
  const {w, h} = bounds(moving.designPaths);
  const reach = Math.hypot(w, h) + 1;
  return (position: Vector3): FlushEdgeSnap | undefined => {
    const delta = position.clone().sub(origin);
    const screenPosition = project(position.clone());
    const nearby = (point: Vector3) => point.distanceTo(position) <= snapDistance &&
      screenPosition.distanceTo(project(point.clone())) <= snapPixels;
    let best: {position: Vector3; distance: number; matches: Edge[]; sides: number; face: number} | undefined;
    for (const group of groups) {
      const offset = (group.gap - normal.dot(delta)) / component;
      const candidate = position.clone().addScaledVector(direction, offset);
      if (!nearby(candidate)) continue;
      const localDelta = candidate.clone().applyMatrix4(inverse).sub(localOrigin);
      const matches = group.edges.filter(({a, b}) => {
        const line = [a, b].map(p => ({X: p.x - localDelta.x, Y: p.y - localDelta.y}));
        return clipLines([line], moving.designPaths).some(points =>
          Math.hypot(points.at(-1)!.X - points[0].X, points.at(-1)!.Y - points[0].Y) >=
            Math.min(a.distanceTo(b) / 2, part.thickness * 2));
      });
      if (!matches.length) continue;
      const sides = new Set(matches.map(edge => edge.id)).size;
      const distance = Math.abs(offset);
      if (!best || sides > best.sides || (sides === best.sides && distance < best.distance))
        best = {position: candidate, distance, matches, sides, face: group.face};
    }
    if (!best) return;
    const {position: flushPosition, matches, face} = best;
    const localDelta = flushPosition.clone().applyMatrix4(inverse).sub(localOrigin);
    let bestEnd: {position: Vector3; rank: number; guide?: Edge} | undefined;
    const consider = (candidate: Vector3, rank: number, guide?: Edge) => {
      if (!nearby(candidate)) return;
      if (!bestEnd || rank > bestEnd.rank ||
        (rank === bestEnd.rank && candidate.distanceToSquared(position) < bestEnd.position.distanceToSquared(position)))
        bestEnd = {position: candidate, rank, guide};
    };
    for (const {a, b} of matches) {
      const tangent = new Vector3(b.x - a.x, b.y - a.y, 0).normalize();
      const worldTangent = tangent.clone().transformDirection(moving.world);
      const along = allowed(worldTangent);
      // Move within both the gizmo's drag plane and the already-flush face.
      along.addScaledVector(direction, -along.dot(direction));
      if (along.lengthSq() < 1e-10) continue;
      along.normalize();
      const moveAlong = (correction: number) => flushPosition.clone().addScaledVector(along, correction / along.dot(worldTangent));
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const start = a.clone().sub(localDelta);
      const pointAt = (distance: number) => ({
        X: start.x + tangent.x * distance, Y: start.y + tangent.y * distance,
      });
      // Include a little of the panel beyond each corner to measure overhang as well as a gap.
      const line = [pointAt(-2 * snapDistance), pointAt(length + 2 * snapDistance)];
      const distanceFromStart = ({X, Y}: {X: number; Y: number}) =>
        (X - start.x) * tangent.x + (Y - start.y) * tangent.y;
      for (const span of clipLines([line], moving.designPaths)) {
        const ends = [distanceFromStart(span[0]), distanceFromStart(span.at(-1)!)].sort((a, b) => a - b);
        if (Math.min(length, ends[1]) - Math.max(0, ends[0]) < Math.min(length / 2, part.thickness * 2)) continue;
        const corrections = [-ends[0], length - ends[1]];
        const cornerCorrections = Math.abs(corrections[0] - corrections[1]) <= 0.005
          ? [(corrections[0] + corrections[1]) / 2] : corrections;
        for (const correction of cornerCorrections) consider(moveAlong(correction), 0);
        for (const [index, corner] of [a, b].entries()) {
          if (Math.abs(corrections[index]) > snapDistance + cornerTolerance) continue;
          const outward = index === 0 ? -1 : 1;
          const end = start.clone().addScaledVector(tangent, ends[index] - outward * tolerance);
          for (const neighbor of neighbors) {
            const alignment = neighbor.normal.dot(tangent);
            if (Math.abs(alignment) < 1 - 1e-8) continue;
            const depth = alignment * outward > 0 ? 0 : -neighbor.piece.part.thickness;
            const mate = new Vector3(0, 0, depth).applyMatrix4(neighbor.relative);
            const gap = mate.sub(corner).dot(neighbor.normal) / alignment;
            if (Math.abs(gap) > cornerTolerance) continue;
            const correction = corrections[index] + gap;
            const candidate = moveAlong(correction);
            const mates = (point: Vector3) => nearby(point) && crossesEnd(neighbor, moving, end, tangent,
              point.clone().applyMatrix4(inverse).sub(localOrigin), reach);
            const rank = joined.has(neighbor.piece.part.id) ? 3 : 1;
            if (mates(candidate)) consider(candidate, rank);
            // The neighboring panel can end slightly short of the side profile.
            // Align with its actual edge while retaining the end-to-face snap.
            for (const guide of edges) {
              const difference = guide.gap - localDelta.z;
              if (guide.id !== neighbor.piece.part.id || guide.face !== face ||
                Math.abs(difference) <= 0.005 || Math.abs(difference) > cornerTolerance)
                continue;
              const normalShift = direction.clone().multiplyScalar(difference / component);
              const seated = moveAlong(correction - normalShift.dot(worldTangent)).add(normalShift);
              if (mates(seated)) consider(seated, rank + 1, guide);
            }
          }
        }
      }
    }
    const snapped = bestEnd?.position ?? flushPosition;
    const shift = snapped.clone().sub(origin);
    return {
      position: snapped,
      name: bestEnd?.guide?.name ?? matches[0].name,
      flush: {
        endAligned: !!bestEnd,
        edges: (bestEnd?.guide ? [bestEnd.guide] : matches)
          .flatMap(({a, b}) => [a, b].map(p => p.clone().applyMatrix4(moving.world))),
        outline: moving.designPaths.flatMap(ring => ring.flatMap((p, i) => [p, ring[(i + 1) % ring.length]]
          .map(({X, Y}) => new Vector3(X, Y, face).applyMatrix4(moving.world).add(shift)))),
      },
    };
  };
}
