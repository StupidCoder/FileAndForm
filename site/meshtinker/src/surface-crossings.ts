import { Matrix4, Triangle, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { contactFilter } from './contact-filter';
import { indexedGeometry } from './mesh';

export function surfaceCrossings(positions: Float64Array, indices: Uint32Array, epsilon = 1e-5) {
  const snapshot = Float32Array.from(positions);
  const geometry = indexedGeometry({ positions: snapshot, indices });
  const tree = new MeshBVH(geometry, { indirect: true });
  const filter = contactFilter(tree, snapshot, indices);
  const identity = new Matrix4();
  const axis = new Vector3(), firstNormal = new Vector3(), secondNormal = new Vector3(), line = new Vector3();
  const firstDistances = [0, 0, 0], secondDistances = [0, 0, 0];
  const firstRange = [0, 0], secondRange = [0, 0];
  let faceBounds: Float32Array;
  const firstTriangle = new Triangle(), secondTriangle = new Triangle();
  const boundsPadding = 8 * epsilon;

  function overlapInPlane(first: Triangle, second: Triangle) {
    for (const triangle of [first, second]) {
      const corners = [triangle.a, triangle.b, triangle.c];
      for (let k = 0; k < 3; k++) {
        axis.subVectors(corners[(k + 1) % 3], corners[k]).cross(firstNormal).normalize();
        const p = [first.a.dot(axis), first.b.dot(axis), first.c.dot(axis)];
        const q = [second.a.dot(axis), second.b.dot(axis), second.c.dot(axis)];
        if (Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)) <= epsilon) return false;
      }
    }
    return true;
  }

  function sharedCorners(first: number, second: number) {
    const a = indices[second * 3], b = indices[second * 3 + 1], c = indices[second * 3 + 2];
    let count = 0;
    for (let i = first * 3; i < first * 3 + 3; i++) {
      const vertex = indices[i];
      if (vertex === a || vertex === b || vertex === c) count++;
    }
    return count;
  }

  function distanceToPlane(triangle: Triangle, plane: Triangle, planeNormal: Vector3, distances: number[]) {
    const a = axis.subVectors(triangle.a, plane.a).dot(planeNormal);
    const b = axis.subVectors(triangle.b, plane.a).dot(planeNormal);
    const c = axis.subVectors(triangle.c, plane.a).dot(planeNormal);
    distances[0] = Math.abs(a) > epsilon ? a : 0;
    distances[1] = Math.abs(b) > epsilon ? b : 0;
    distances[2] = Math.abs(c) > epsilon ? c : 0;
    return distances.every(value => value > 0) || distances.every(value => value < 0);
  }

  function projectIntersection(triangle: Triangle, distances: number[], range: number[]) {
    const corners = [triangle.a, triangle.b, triangle.c];
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, a = distances[i], b = distances[j];
      let value;
      if (!a) value = corners[i].dot(line);
      else if (a * b < 0) value = axis.copy(corners[i]).lerp(corners[j], a / (a - b)).dot(line);
      else continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    range[0] = min;
    range[1] = max;
  }

  function sync(normals = false) {
    snapshot.set(positions);
    tree.refit();
    filter?.refit(normals);
  }

  function trianglesCross(first: Triangle, second: Triangle, i: number, j: number) {
    const shared = sharedCorners(i, j);
    if (shared === 3) return true;
    first.getNormal(firstNormal);
    second.getNormal(secondNormal);
    if (!firstNormal.lengthSq() || !secondNormal.lengthSq()) return false;
    const sideA = distanceToPlane(first, second, secondNormal, firstDistances);
    if (sideA) return false;
    const sideB = distanceToPlane(second, first, firstNormal, secondDistances);
    if (sideB) return false;
    const coplanar = firstDistances.every(value => !value) && secondDistances.every(value => !value);
    if (coplanar) return overlapInPlane(first, second);
    const crosses = (distances: number[]) => distances.some(value => value > 0) && distances.some(value => value < 0);
    if (!crosses(firstDistances) && !crosses(secondDistances)) return false;
    // Noncoplanar triangles that share an edge can only meet on that edge.
    if (shared >= 2) return false;
    line.crossVectors(firstNormal, secondNormal).normalize();
    if (!line.lengthSq()) return false;
    projectIntersection(first, firstDistances, firstRange);
    projectIntersection(second, secondDistances, secondRange);
    return Math.min(firstRange[1], secondRange[1]) - Math.max(firstRange[0], secondRange[0]) > epsilon;
  }

  function readTriangle(face: number, target: Triangle) {
    const start = face * 3;
    target.a.fromArray(snapshot, indices[start] * 3);
    target.b.fromArray(snapshot, indices[start + 1] * 3);
    target.c.fromArray(snapshot, indices[start + 2] * 3);
  }

  function updateFaceBounds() {
    faceBounds ??= new Float32Array(indices.length * 2);
    for (let start = 0; start < indices.length; start += 3) {
      const a = indices[start] * 3, b = indices[start + 1] * 3, c = indices[start + 2] * 3;
      for (let axis = 0; axis < 3; axis++) {
        const x = snapshot[a + axis], y = snapshot[b + axis], z = snapshot[c + axis];
        faceBounds[start * 2 + axis] = Math.min(x, y, z);
        faceBounds[start * 2 + axis + 3] = Math.max(x, y, z);
      }
    }
  }

  function boundsOverlap(first: number, second: number) {
    const a = first * 6, b = second * 6;
    return faceBounds[a + 3] + boundsPadding >= faceBounds[b] && faceBounds[b + 3] + boundsPadding >= faceBounds[a] &&
      faceBounds[a + 4] + boundsPadding >= faceBounds[b + 1] && faceBounds[b + 4] + boundsPadding >= faceBounds[a + 1] &&
      faceBounds[a + 5] + boundsPadding >= faceBounds[b + 2] && faceBounds[b + 5] + boundsPadding >= faceBounds[a + 2];
  }

  function findCrossings(visit: (first: number, second: number) => boolean) {
    sync(true);
    let boundsReady = false;
    return tree.bvhcast(tree, identity, {
      // Overlapping leaves still contain many distant face pairs. Check
      // their bounds before loading triangles and computing plane intersections.
      intersectsRanges(firstOffset, firstCount, secondOffset, secondCount) {
        if (filter && firstCount * secondCount * 2 <= filter.faces.length) {
          const used = filter.pairs(firstOffset, firstCount, secondOffset, secondCount, epsilon);
          for (let i = 0; i < used; i += 2) {
            const first = filter.faces[i], second = filter.faces[i + 1];
            readTriangle(first, firstTriangle);
            readTriangle(second, secondTriangle);
            if (trianglesCross(firstTriangle, secondTriangle, first, second) && visit(first, second)) return true;
          }
          return false;
        }
        if (!boundsReady) { updateFaceBounds(); boundsReady = true; }
        for (let j = secondOffset; j < secondOffset + secondCount; j++) {
          const second = tree.resolveTriangleIndex(j);
          let secondLoaded = false;
          for (let i = firstOffset; i < firstOffset + firstCount; i++) {
            const first = tree.resolveTriangleIndex(i);
            if (first >= second || !boundsOverlap(first, second)) continue;
            readTriangle(first, firstTriangle);
            if (!secondLoaded) {
              readTriangle(second, secondTriangle);
              secondLoaded = true;
            }
            if (trianglesCross(firstTriangle, secondTriangle, first, second) && visit(first, second)) return true;
          }
        }
        return false;
      },
    });
  }

  return { tree, filter, sync, readTriangle, findCrossings, trianglesCross, dispose: () => geometry.dispose() };
}
