import { MathUtils, Vector3 } from 'three';
import { edgeKey, type Appearance, type MeshData } from './mesh';

export type SubdivisionSettings = {
  strength: number;
  crease: number;
  preserveBoundaries: boolean;
};

export const defaultSubdivision: SubdivisionSettings = { strength: 75, crease: 60, preserveBoundaries: true };

type Edge = {
  a: number;
  b: number;
  left: number;
  right: number;
  leftFace: number;
  rightFace: number;
  midpoint: number;
  invalid: boolean;
};

/** One Loop refinement, with crease and boundary masks and a strength blend. */
export function subdivide({ positions, indices }: MeshData, settings: SubdivisionSettings): MeshData {
  if (indices.length > 750_000) throw Error('Subdivision would exceed one million triangles.');
  const size = positions.length / 3;
  const strength = MathUtils.clamp(settings.strength / 100, 0, 1);
  const creaseDot = Math.cos(MathUtils.degToRad(MathUtils.clamp(settings.crease, 0, 180)));
  const edges = new Map<number, Edge>();
  const normals = new Float64Array(indices.length);
  const outputIndices = new Uint32Array(indices.length * 4);
  const va = new Vector3(), vb = new Vector3(), vc = new Vector3();
  const normal = new Vector3(), otherNormal = new Vector3();

  function midpoint(a: number, b: number, opposite: number, face: number) {
    const key = edgeKey(a, b, size);
    const existing = edges.get(key);
    if (!existing) {
      const midpoint = size + edges.size;
      edges.set(key, { a, b, left: opposite, right: -1, leftFace: face, rightFace: -1, midpoint, invalid: a === b });
      return midpoint;
    }
    if (existing.right >= 0 || existing.a !== b || existing.b !== a) existing.invalid = true;
    existing.right = opposite;
    existing.rightFace = face;
    return existing.midpoint;
  }

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    va.fromArray(positions, a * 3);
    vb.fromArray(positions, b * 3);
    vc.fromArray(positions, c * 3);
    normal.subVectors(vb, va).cross(vc.sub(va)).normalize().toArray(normals, i);
    const ab = midpoint(a, b, c, i), bc = midpoint(b, c, a, i), ca = midpoint(c, a, b, i);
    outputIndices.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], i * 4);
  }

  const output = new Float32Array((size + edges.size) * 3);
  const degree = new Uint32Array(size);
  const neighbors = new Float64Array(positions.length);
  const creaseDegree = new Uint32Array(size);
  const creaseNeighbors = new Float64Array(positions.length);
  const fixed = new Uint8Array(size);
  for (const edge of edges.values()) {
    const { a, b, left, right, leftFace, rightFace, midpoint, invalid } = edge;
    let sharp = right < 0 || invalid;
    if (!sharp) {
      normal.fromArray(normals, leftFace);
      otherNormal.fromArray(normals, rightFace);
      sharp = !normal.lengthSq() || !otherNormal.lengthSq() || normal.dot(otherNormal) < creaseDot - 1e-12;
    }
    if (invalid || (right < 0 && settings.preserveBoundaries)) fixed[a] = fixed[b] = 1;
    degree[a]++;
    degree[b]++;
    if (sharp) {
      creaseDegree[a]++;
      creaseDegree[b]++;
    }
    for (let axis = 0; axis < 3; axis++) {
      const ai = a * 3 + axis, bi = b * 3 + axis;
      const average = (positions[ai] + positions[bi]) / 2;
      neighbors[ai] += positions[bi];
      neighbors[bi] += positions[ai];
      if (sharp) {
        creaseNeighbors[ai] += positions[bi];
        creaseNeighbors[bi] += positions[ai];
        output[midpoint * 3 + axis] = average;
      } else {
        const opposite = (positions[left * 3 + axis] + positions[right * 3 + axis]) / 2;
        output[midpoint * 3 + axis] = MathUtils.lerp(average, .75 * average + .25 * opposite, strength);
      }
    }
  }

  for (let vertex = 0; vertex < size; vertex++) {
    const valence = degree[vertex];
    const creases = creaseDegree[vertex];
    const keep = fixed[vertex] || creases >= 3 || valence < 2;
    const weight = keep ? 0 : creases === 2 ? .125 :
      (.625 - (.375 + .25 * Math.cos(2 * Math.PI / valence)) ** 2) / valence;
    const sum = creases === 2 ? creaseNeighbors : neighbors;
    const count = creases === 2 ? 2 : valence;
    for (let axis = 0; axis < 3; axis++) {
      const i = vertex * 3 + axis;
      output[i] = positions[i] + strength * weight * (sum[i] - count * positions[i]);
    }
  }
  return { positions: output, indices: outputIndices };
}

// Attributes follow the original triangle's parametric midpoints, including
// at UV seams, independently of how far the smoothed positions move.
export function subdivideAppearance(appearance: Appearance, faces: number, parents?: number[]): Appearance {
  const cornerPairs = [[0, 0], [0, 1], [2, 0], [0, 1], [1, 1], [1, 2], [2, 0], [1, 2], [2, 2], [0, 1], [1, 2], [2, 0]];
  const materials = new Int32Array(faces * 4);
  for (let face = 0; face < faces; face++) {
    materials.fill(appearance.materials[parents?.[face] ?? face], face * 4, face * 4 + 4);
  }
  const attributes: Appearance['attributes'] = {};
  for (const [name, { array, itemSize }] of Object.entries(appearance.attributes)) {
    if (name === 'normal') continue;
    const output = new Float32Array(faces * 12 * itemSize);
    for (let face = 0; face < faces; face++) {
      const first = (parents?.[face] ?? face) * 3;
      for (let corner = 0; corner < cornerPairs.length; corner++) {
        const [a, b] = cornerPairs[corner];
        const fromA = (first + a) * itemSize;
        const fromB = (first + b) * itemSize;
        const target = (face * 12 + corner) * itemSize;
        for (let c = 0; c < itemSize; c++) output[target + c] = (array[fromA + c] + array[fromB + c]) / 2;
      }
    }
    attributes[name] = { array: output, itemSize };
  }
  return { materials, attributes };
}
