import { Box3, Triangle, Vector3 } from 'three';
import { surfaceCrossings } from './surface-crossings';

export function inflationCollisions(positions: Float64Array, indices: Uint32Array, neighbours: Set<number>[]) {
  const epsilon = 1e-5;
  const { tree, sync, findCrossings, dispose } = surfaceCrossings(positions, indices, epsilon);
  const probe = new Vector3(), closest = new Vector3(), weights = new Vector3(), normal = new Vector3();
  const contactNormal = new Vector3(), contactWeights = new Vector3();
  const low = new Vector3(), high = new Vector3();
  const box = new Box3();
  const resolveCrossing = crossingSolver(positions, indices, epsilon);
  return {
    intersects: () => findCrossings(() => true),

    resolveCrossings(previous: Float64Array, inverseMass: Float64Array) {
      // A triangle can cross another at two edges without putting a vertex
      // close to the opposing face. Resolve those pairs before reducing the step.
      for (let sweep = 0; sweep < 20; sweep++) {
        const pairs: [number, number][] = [];
        findCrossings((a, b) => {
          pairs.push([a, b]);
          return pairs.length >= 256;
        });
        if (!pairs.length) return true;
        for (const [a, b] of pairs) resolveCrossing(a, b, previous, inverseMass);
      }
      return !findCrossings(() => true);
    },

    separate(previous: Float64Array, inverseMass: Float64Array, clearance: number) {
      sync();
      for (let vertex = 0; vertex < inverseMass.length; vertex++) {
        const at = vertex * 3;
        probe.fromArray(positions, at);
        low.fromArray(previous, at).min(probe).addScalar(-clearance);
        high.fromArray(previous, at).max(probe).addScalar(clearance);
        box.set(low, high);
        let contact = -1, deepest = 0;
        tree.shapecast({
          intersectsBounds: bounds => bounds.intersectsBox(box),
          intersectsTriangle(triangle, face) {
            const a = indices[face * 3], b = indices[face * 3 + 1], c = indices[face * 3 + 2];
            const adjacent = neighbours[vertex];
            if (adjacent.has(a) || adjacent.has(b) || adjacent.has(c)) return false;
            triangle.closestPointToPoint(probe, closest);
            if (closest.distanceToSquared(probe) >= clearance * clearance || !triangle.getBarycoord(closest, weights)) return false;
            triangle.getNormal(normal);
            const before = (previous[at] - (weights.x * previous[a * 3] + weights.y * previous[b * 3] + weights.z * previous[c * 3])) * normal.x +
              (previous[at + 1] - (weights.x * previous[a * 3 + 1] + weights.y * previous[b * 3 + 1] + weights.z * previous[c * 3 + 1])) * normal.y +
              (previous[at + 2] - (weights.x * previous[a * 3 + 2] + weights.y * previous[b * 3 + 2] + weights.z * previous[c * 3 + 2])) * normal.z;
            if (before < 0) normal.negate();
            // Existing narrow creases keep the clearance they already have.
            const gap = Math.min(clearance, Math.abs(before));
            const penetration = gap - normal.dot(closest.subVectors(probe, closest));
            if (penetration > deepest) {
              contact = face;
              deepest = penetration;
              contactNormal.copy(normal);
              contactWeights.copy(weights);
            }
            return false;
          },
        });
        if (contact < 0) continue;
        const a = indices[contact * 3], b = indices[contact * 3 + 1], c = indices[contact * 3 + 2];
        const { x, y, z } = contactWeights;
        const impulse = deepest / (inverseMass[vertex] + inverseMass[a] * x * x + inverseMass[b] * y * y + inverseMass[c] * z * z);
        shift(vertex, impulse);
        shift(a, -impulse * x);
        shift(b, -impulse * y);
        shift(c, -impulse * z);
        function shift(index: number, weight: number) {
          const delta = weight * inverseMass[index];
          positions[index * 3] += delta * contactNormal.x;
          positions[index * 3 + 1] += delta * contactNormal.y;
          positions[index * 3 + 2] += delta * contactNormal.z;
        }
      }
    },
    dispose,
  };
}


// Choose a separating plane that worked on the last accepted surface. Project
// only the offending separation along its normal, leaving sliding unrestricted.
function crossingSolver(positions: Float64Array, indices: Uint32Array, epsilon: number) {
  const before = [new Triangle(), new Triangle()];
  const edges = Array.from({ length: 2 }, () => Array.from({ length: 3 }, () => new Vector3()));
  const normals = [new Vector3(), new Vector3()];
  const axis = new Vector3(), direction = new Vector3(), point = new Vector3();
  const ids = [[0, 0, 0], [0, 0, 0]];

  return (a: number, b: number, previous: Float64Array, inverseMass: Float64Array) => {
    const faces = [a, b];
    for (let side = 0; side < 2; side++) {
      const corners = [before[side].a, before[side].b, before[side].c];
      for (let k = 0; k < 3; k++) {
        const vertex = indices[faces[side] * 3 + k];
        ids[side][k] = vertex;
        corners[k].fromArray(previous, vertex * 3);
      }
      before[side].getNormal(normals[side]);
      for (let k = 0; k < 3; k++) edges[side][k].subVectors(corners[(k + 1) % 3], corners[k]).normalize();
    }

    const shared = ids[0].filter(vertex => ids[1].includes(vertex));
    let best = Infinity, gap = 0;
    function consider() {
      if (axis.lengthSq() < 1e-14) return;
      axis.normalize();
      const p = before[0], q = before[1];
      const pa = [p.a.dot(axis), p.b.dot(axis), p.c.dot(axis)];
      const qa = [q.a.dot(axis), q.b.dot(axis), q.c.dot(axis)];
      const forward = Math.min(...qa) - Math.max(...pa);
      const reverse = Math.min(...pa) - Math.max(...qa);
      const separation = Math.max(forward, reverse);
      if (separation < -epsilon) return;
      if (reverse > forward) axis.negate();
      const first = ids[0].map(vertex => point.fromArray(positions, vertex * 3).dot(axis));
      const second = ids[1].map(vertex => point.fromArray(positions, vertex * 3).dot(axis));
      const clearance = shared.length ? 0 : Math.min(Math.max(4 * epsilon, separation), 1e-3);
      const penetration = clearance + Math.max(...first) - Math.min(...second);
      if (penetration < best) {
        best = penetration;
        gap = clearance;
        direction.copy(axis);
      }
    }

    for (let side = 0; side < 2; side++) {
      axis.copy(normals[side]); consider();
      // Coplanar pairs can separate on an axis in their plane.
      for (const edge of edges[side]) { axis.crossVectors(edge, normals[side]); consider(); }
    }
    for (const first of edges[0]) for (const second of edges[1]) { axis.crossVectors(first, second); consider(); }
    if (!Number.isFinite(best)) return;
    if (shared.length === 1) {
      // A shared corner belongs on both sides of the plane. Treat it as the
      // pivot instead of letting the two triangles pull it in opposite directions.
      const pivot = point.fromArray(positions, shared[0] * 3).dot(direction);
      for (let side = 0; side < 2; side++) {
        const outward = side === 0 ? -1 : 1;
        for (const vertex of ids[side]) {
          if (vertex === shared[0]) continue;
          const i = vertex * 3;
          point.fromArray(positions, i);
          const correction = 4 * epsilon - outward * (point.dot(direction) - pivot);
          if (correction <= 0) continue;
          point.addScaledVector(direction, outward * correction).toArray(positions, i);
        }
      }
      return;
    }
    if (best <= 0) return;

    // Solve the unilateral plane constraint for the active corner pairs.
    // Rechecking all corners also handles crossed edges and near-parallel faces.
    for (const first of ids[0]) for (const second of ids[1]) {
      if (first === second) continue;
      const i = first * 3, j = second * 3;
      const penetration = gap + point.fromArray(positions, i).dot(direction) - point.fromArray(positions, j).dot(direction);
      if (penetration <= 0) continue;
      const impulse = penetration / (inverseMass[first] + inverseMass[second]);
      for (let axis = 0; axis < 3; axis++) {
        const offset = direction.getComponent(axis) * impulse;
        positions[i + axis] -= inverseMass[first] * offset;
        positions[j + axis] += inverseMass[second] * offset;
      }
    }
  };
}
