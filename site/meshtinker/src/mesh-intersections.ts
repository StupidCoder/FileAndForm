import { Vector3 } from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { bounds, compact, edgeKey, type MeshData } from './mesh';
import type { MeshIssue } from './mesh-inspection';
import { surfaceCrossings } from './surface-crossings';

type CrossingRegion = { faces: number[]; pairs: number };

function meshCrossingSearch(mesh: MeshData) {
  const { positions, indices } = mesh;
  const center = bounds(mesh).getCenter(new Vector3()).toArray();
  const a = new Vector3(), b = new Vector3();
  let length = 0;
  for (let face = 0; face < indices.length; face += 3) {
    for (let corner = 0; corner < 3; corner++)
      length += a.fromArray(positions, indices[face + corner] * 3).distanceTo(b.fromArray(positions, indices[face + (corner + 1) % 3] * 3));
  }
  const unit = length / indices.length;
  if (!Number.isFinite(unit) || unit <= 0) return undefined;
  const normalized = Float64Array.from(positions, (value, axis) => (value - center[axis % 3]) / unit);
  return surfaceCrossings(normalized, indices);
}

export function hasSelfIntersections(mesh: MeshData) {
  const search = meshCrossingSearch(mesh);
  try { return search?.findCrossings(() => true) ?? false; }
  finally { search?.dispose(); }
}

export function crossingFaces(mesh: MeshData, limit: number) {
  const search = meshCrossingSearch(mesh);
  const faces = new Set<number>();
  try {
    search?.findCrossings((first, second) => {
      faces.add(first);
      faces.add(second);
      return faces.size > limit;
    });
  } finally { search?.dispose(); }
  return faces;
}

export function selfIntersectionRegions(mesh: MeshData): CrossingRegion[] {
  const search = meshCrossingSearch(mesh);
  if (!search) return [];
  const parent = new Int32Array(mesh.indices.length / 3).fill(-1);
  const pairs = new Uint32Array(parent.length);
  const firstAtVertex = new Int32Array(mesh.positions.length / 3).fill(-1);
  const faces: number[] = [];
  function root(face: number) {
    while (parent[face] !== face) {
      parent[face] = parent[parent[face]];
      face = parent[face];
    }
    return face;
  }
  function join(a: number, b: number) {
    const first = root(a), second = root(b);
    if (first === second) return;
    parent[second] = first;
    pairs[first] += pairs[second];
  }
  function include(face: number) {
    if (parent[face] !== -1) return;
    parent[face] = face;
    faces.push(face);
    for (let i = face * 3; i < face * 3 + 3; i++) {
      const vertex = mesh.indices[i], neighbor = firstAtVertex[vertex];
      if (neighbor < 0) firstAtVertex[vertex] = face;
      else join(face, neighbor);
    }
  }
  try {
    search.findCrossings((first, second) => {
      include(first);
      include(second);
      join(first, second);
      pairs[root(first)]++;
      return false;
    });
  } finally { search.dispose(); }
  const regions = new Map<number, CrossingRegion>();
  for (const face of faces) {
    const id = root(face), region = regions.get(id);
    if (region) region.faces.push(face);
    else regions.set(id, { faces: [face], pairs: pairs[id] });
  }
  return [...regions.values()].sort((a, b) => b.pairs - a.pairs);
}

export function intersectionIssues(mesh: MeshData, regions = selfIntersectionRegions(mesh)): MeshIssue[] {
  const { positions, indices } = mesh;
  return regions.map(({ faces, pairs }) => {
    const edges = new Set<number>();
    const corners: number[] = [];
    for (const face of faces) for (let i = 0; i < 3; i++) {
      const a = indices[face * 3 + i], b = indices[face * 3 + (i + 1) % 3];
      const key = edgeKey(a, b, positions.length / 3);
      if (edges.has(key)) continue;
      edges.add(key);
      corners.push(a, b);
    }
    const segments = new Float32Array(corners.length * 3);
    corners.forEach((corner, i) => segments.set(positions.subarray(corner * 3, corner * 3 + 3), i * 3));
    return { kind: 'intersection', segments, loop: false, pairs };
  });
}


// Lock the rest of the model while collapsing small edges at a crossing.
// Expand by a connected ring when the smallest repair cannot clear it.
export async function simplifyCrossingRegions(mesh: MeshData, regions: CrossingRegion[], valid: (mesh: MeshData) => boolean) {
  const vertices = new Set<number>();
  for (const region of regions) for (const face of region.faces)
    for (let i = face * 3; i < face * 3 + 3; i++) vertices.add(mesh.indices[i]);
  const limit = Math.max(12, Math.floor(mesh.positions.length / 3 * .05));
  if (vertices.size > limit) return undefined;
  await MeshoptSimplifier.ready;
  if (!MeshoptSimplifier.supported) return undefined;

  const extent = Math.max(...bounds(mesh).getSize(new Vector3()).toArray());
  const lock = new Uint8Array(mesh.positions.length / 3);
  const noAttributes = new Float32Array();
  for (const error of [0.00015, 0.0005, 0.0015]) {
    lock.fill(1);
    for (const vertex of vertices) lock[vertex] = 0;
    const [indices] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3,
      noAttributes, 0, [], lock, Math.max(12, mesh.indices.length - vertices.size * 6),
      extent * error, ['ErrorAbsolute', 'LockBorder']);
    if (indices.length < mesh.indices.length) {
      const candidate = compact({ positions: mesh.positions, indices });
      if (valid(candidate) && !hasSelfIntersections(candidate)) return { candidate, indices };
    }
    const prior = new Set(vertices);
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
      if (!prior.has(a) && !prior.has(b) && !prior.has(c)) continue;
      vertices.add(a); vertices.add(b); vertices.add(c);
    }
    if (vertices.size > limit) break;
  }
}
