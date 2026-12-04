import { MathUtils, Vector3 } from 'three';
import type { MeshData } from './mesh';

function nextCorner(corner: number) {
  return corner % 3 === 2 ? corner - 2 : corner + 1;
}

export function recalculateNormals(input: MeshData, crease: number): MeshData {
  const { positions, indices, appearance } = input;
  const count = indices.length;
  const vertexAtPosition = new Map<string, number>();
  const positionIds = new Uint32Array(positions.length / 3);
  for (let i = 0; i < positions.length; i += 3) {
    const key = `${positions[i]},${positions[i + 1]},${positions[i + 2]}`;
    let id = vertexAtPosition.get(key);
    if (id === undefined) {
      id = vertexAtPosition.size;
      vertexAtPosition.set(key, id);
    }
    positionIds[i / 3] = id;
  }

  const faceNormals = new Float64Array(count);
  const cornerAngles = new Float64Array(count);
  const points = [new Vector3(), new Vector3(), new Vector3()];
  const directions = [new Vector3(), new Vector3(), new Vector3()];
  const normal = new Vector3();
  for (let start = 0; start < count; start += 3) {
    for (let i = 0; i < 3; i++) points[i].fromArray(positions, indices[start + i] * 3);
    for (let i = 0; i < 3; i++) directions[i].subVectors(points[(i + 1) % 3], points[i]).normalize();
    normal.crossVectors(directions[0], directions[1]).normalize().toArray(faceNormals, start);
    for (let i = 0; i < 3; i++)
      cornerAngles[start + i] = Math.acos(MathUtils.clamp(-directions[(i + 2) % 3].dot(directions[i]), -1, 1));
  }

  const firstOnEdge = new Map<number, number>();
  const opposite = new Int32Array(count).fill(-1);
  const size = vertexAtPosition.size;
  for (let corner = 0; corner < count; corner++) {
    const a = positionIds[indices[corner]], b = positionIds[indices[nextCorner(corner)]];
    if (a === b) continue;
    const edge = Math.min(a, b) * size + Math.max(a, b);
    const first = firstOnEdge.get(edge);
    if (first === undefined) firstOnEdge.set(edge, corner);
    else if (opposite[first] === -1) opposite[first] = corner;
    else opposite[first] = -2; // Branching edges do not have one well-defined neighbour.
  }

  const parent = Int32Array.from({ length: count }, (_, corner) => corner);
  function root(corner: number) {
    while (parent[corner] !== corner) {
      parent[corner] = parent[parent[corner]];
      corner = parent[corner];
    }
    return corner;
  }

  const threshold = Math.cos(MathUtils.degToRad(MathUtils.clamp(crease, 0, 180)));
  const otherNormal = new Vector3();
  for (const first of firstOnEdge.values()) {
    const second = opposite[first];
    if (second < 0) continue;
    const nextFirst = nextCorner(first);
    const nextSecond = nextCorner(second);
    // Opposite edge directions ensure the faces form a properly oriented fan.
    if (positionIds[indices[first]] !== positionIds[indices[nextSecond]]) continue;
    normal.fromArray(faceNormals, first - first % 3);
    otherNormal.fromArray(faceNormals, second - second % 3);
    if (!normal.lengthSq() || !otherNormal.lengthSq() || normal.dot(otherNormal) < threshold - 1e-12) continue;
    parent[root(first)] = root(nextSecond);
    parent[root(nextFirst)] = root(second);
  }

  // Corner-angle weighting keeps the shading independent of triangle sizes.
  const sums = new Float32Array(count * 3);
  for (let corner = 0; corner < count; corner++) {
    const face = corner - corner % 3;
    const at = root(corner) * 3;
    for (let axis = 0; axis < 3; axis++)
      sums[at + axis] += faceNormals[face + axis] * cornerAngles[corner];
  }
  const normals = new Float32Array(count * 3);
  for (let corner = 0; corner < count; corner++) {
    normal.fromArray(sums, root(corner) * 3);
    if (normal.lengthSq() < 1e-12) normal.fromArray(faceNormals, corner - corner % 3);
    if (normal.lengthSq() === 0) normal.set(0, 0, 1);
    normal.normalize().toArray(normals, corner * 3);
  }
  return {
    ...input,
    appearance: {
      materials: appearance?.materials ?? new Int32Array(count / 3).fill(-1),
      attributes: { ...appearance?.attributes, normal: { array: normals, itemSize: 3 } },
    },
  };
}
