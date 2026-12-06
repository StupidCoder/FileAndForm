import { edgeKey, type Appearance, type MeshData } from './mesh';

// Corners 0..2 are the original vertices, 3..5 are the midpoints of AB, BC, CA.
// Index by the three-bit mask of edges shared with a face that needs refinement.
const children = [
  [0, 1, 2],
  [0, 3, 2, 3, 1, 2],
  [1, 4, 0, 4, 2, 0],
  [3, 1, 4, 0, 3, 4, 0, 4, 2],
  [2, 5, 1, 5, 0, 1],
  [5, 0, 3, 2, 5, 3, 2, 3, 1],
  [4, 2, 5, 1, 4, 5, 1, 5, 0],
  [0, 3, 5, 1, 4, 3, 2, 5, 4, 3, 4, 5],
];

export function refineCrossingFaces(mesh: MeshData, faces: Iterable<number>, onMidpoint?: (a: number, b: number) => void): MeshData {
  const { indices, positions, appearance } = mesh;
  const count = positions.length / 3;
  const midpoints = new Map<number, number>();
  const extra: number[] = [];
  for (const face of faces) {
    for (let k = 0; k < 3; k++) {
      const a = indices[3 * face + k], b = indices[3 * face + (k + 1) % 3];
      const key = edgeKey(a, b, count);
      if (midpoints.has(key)) continue;
      onMidpoint?.(a, b);
      midpoints.set(key, count + extra.length / 3);
      for (let axis = 0; axis < 3; axis++)
        extra.push((positions[3 * a + axis] + positions[3 * b + axis]) / 2);
    }
  }
  const refined = new Float32Array(positions.length + extra.length);
  refined.set(positions);
  refined.set(extra, positions.length);
  const masks = new Uint8Array(indices.length / 3);
  let length = 0;
  for (let face = 0; face < masks.length; face++) {
    for (let k = 0; k < 3; k++)
      if (midpoints.has(edgeKey(indices[3 * face + k], indices[3 * face + (k + 1) % 3], count))) masks[face] |= 1 << k;
    length += children[masks[face]].length;
  }
  const corners = new Uint32Array(length);
  const materials = appearance && new Int32Array(length / 3);
  const attributes: Appearance['attributes'] = {};
  const channels = Object.entries(appearance?.attributes ?? {}).map(([name, src]) => {
    const dst = new Float32Array(length * src.itemSize);
    attributes[name] = { array: dst, itemSize: src.itemSize };
    return { src, dst, normal: name === 'normal' };
  });
  const vertices = new Uint32Array(6);
  let offset = 0;
  for (let face = 0; face < masks.length; face++) {
    const start = face * 3;
    vertices.set(indices.subarray(start, start + 3));
    const mask = masks[face];
    for (let k = 0; k < 3; k++) {
      if (mask & (1 << k)) vertices[3 + k] = midpoints.get(edgeKey(vertices[k], vertices[(k + 1) % 3], count))!;
    }
    const pattern = children[mask];
    materials?.fill(appearance!.materials[face], offset / 3, (offset + pattern.length) / 3);
    for (const local of pattern) {
      corners[offset] = vertices[local];
      const a = start + local % 3, b = local < 3 ? a : start + (local + 1) % 3;
      for (const { src: { array, itemSize }, dst, normal } of channels) {
        for (let axis = 0; axis < itemSize; axis++)
          dst[offset * itemSize + axis] = (array[a * itemSize + axis] + array[b * itemSize + axis]) / 2;
        if (normal && a !== b) {
          const i = offset * 3;
          const length = Math.hypot(dst[i], dst[i + 1], dst[i + 2]);
          if (length) for (let axis = 0; axis < 3; axis++) dst[i + axis] /= length;
        }
      }
      offset++;
    }
  }
  return { positions: refined, indices: corners, appearance: materials && { materials, attributes } };
}
