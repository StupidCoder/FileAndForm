import { Quaternion, Vector3 } from 'three';
import type { MeshData } from './mesh';
import { recalculateNormals } from './recalculate-normals';

// One vertex may carry several shading normals (a crease), or share a normal
// across different UV charts and materials. Keep those fans as the mesh bends.
export function deformationShading(rest: MeshData, fallbackCrease: number) {
  const appearance = rest.appearance?.attributes.normal ? rest.appearance : recalculateNormals(rest, fallbackCrease).appearance!;
  const authored = appearance.attributes.normal.array;
  const { indices } = rest;
  const groups = new Uint32Array(indices.length);
  const weights = new Float32Array(indices.length);
  const representatives: number[] = [];
  const byVertex = new Map<number, number[]>();
  const points = [new Vector3(), new Vector3(), new Vector3()];
  const u = new Vector3(), v = new Vector3(), n = new Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) points[j].fromArray(rest.positions, indices[i + j] * 3);
    for (let j = 0; j < 3; j++) {
      const corner = i + j, vertex = indices[corner];
      const neighbours = byVertex.get(vertex) ?? [];
      n.fromArray(authored, corner * 3);
      let group = neighbours.find(id => u.fromArray(authored, representatives[id] * 3).distanceToSquared(n) < 1e-8);
      if (group === undefined) {
        group = representatives.length;
        representatives.push(corner);
        neighbours.push(group);
        byVertex.set(vertex, neighbours);
      }
      groups[corner] = group;
      weights[corner] = u.subVectors(points[(j + 1) % 3], points[j]).angleTo(v.subVectors(points[(j + 2) % 3], points[j]));
    }
  }

  function fanNormals(positions: Float32Array, sums: Float32Array) {
    sums.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) points[j].fromArray(positions, indices[i + j] * 3);
      n.crossVectors(u.subVectors(points[1], points[0]), v.subVectors(points[2], points[0])).normalize();
      for (let j = i; j < i + 3; j++) {
        const at = groups[j] * 3;
        sums[at] += n.x * weights[j];
        sums[at + 1] += n.y * weights[j];
        sums[at + 2] += n.z * weights[j];
      }
    }
  }
  const reference = new Float32Array(representatives.length * 3);
  const current = new Float32Array(reference.length);
  fanNormals(rest.positions, reference);
  const rotation = new Quaternion();
  return {
    appearance,
    update(positions: Float32Array, output: Float32Array) {
      fanNormals(positions, current);
      for (let group = 0; group < representatives.length; group++) {
        const at = group * 3;
        u.fromArray(reference, at).normalize();
        v.fromArray(current, at).normalize();
        n.fromArray(authored, representatives[group] * 3);
        if (!n.lengthSq()) n.copy(v);
        else if (u.lengthSq() && v.lengthSq()) n.applyQuaternion(rotation.setFromUnitVectors(u, v));
        n.normalize().toArray(current, at);
      }
      for (let i = 0; i < groups.length; i++)
        n.fromArray(current, groups[i] * 3).toArray(output, i * 3);
    },
  };
}

export function shadeDeformation(rest: MeshData, positions: Float32Array, crease: number): MeshData {
  const { appearance, update } = deformationShading(rest, crease);
  const normal = { array: new Float32Array(rest.indices.length * 3), itemSize: 3 };
  update(positions, normal.array);
  return { ...rest, positions, appearance: { ...appearance, attributes: { ...appearance.attributes, normal } } };
}
