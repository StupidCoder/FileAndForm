import { Box3, BufferAttribute, BufferGeometry, Vector3 } from 'three';

export type CornerAttribute = { array: Float32Array; itemSize: number };
export type Appearance = {
  /** Material per triangle. A negative index marks fabricated surfaces. */
  materials: Int32Array;
  /** UVs, colors and normals per triangle corner, including across seams. */
  attributes: Record<string, CornerAttribute>;
};
export type MeshData = { positions: Float32Array; indices: Uint32Array; appearance?: Appearance };

export function fromGeometry(geometry: BufferGeometry): MeshData {
  const position = geometry.getAttribute('position');
  const positions = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    positions[i * 3] = position.getX(i);
    positions[i * 3 + 1] = position.getY(i);
    positions[i * 3 + 2] = position.getZ(i);
  }
  const indices = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: position.count }, (_, i) => i);
  return { positions, indices };
}

export function indexedGeometry({ positions, indices }: MeshData) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return geometry;
}

export function toGeometry(mesh: MeshData) {
  const geometry = indexedGeometry(mesh);
  geometry.computeVertexNormals();
  return geometry;
}

export function bounds({ positions }: MeshData) {
  return new Box3().setFromBufferAttribute(new BufferAttribute(positions, 3));
}

export function compact({ positions, indices }: MeshData): MeshData {
  const vertices = new Map<number, number>();
  const packed: number[] = [];
  const faces = indices.map(index => {
    const mapped = vertices.get(index);
    if (mapped !== undefined) return mapped;
    const next = packed.length / 3;
    vertices.set(index, next);
    const start = index * 3;
    packed.push(positions[start], positions[start + 1], positions[start + 2]);
    return next;
  });
  return { positions: Float32Array.from(packed), indices: faces };
}

export function weld({ positions, indices }: MeshData, sourceFaces?: number[]): MeshData {
  const vertices = new Map<string, number>();
  const packed: number[] = [];
  const tolerance = 100_000; // Coordinates are in millimetres.
  const remap = new Int32Array(positions.length / 3).fill(-1);
  const faces: number[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < indices.length; i += 3) {
    const face = [indices[i], indices[i + 1], indices[i + 2]].map(index => {
      if (remap[index] !== -1) return remap[index];
      const start = index * 3;
      const x = positions[start], y = positions[start + 1], z = positions[start + 2];
      const key = [x, y, z].map(value => Math.round(value * tolerance)).join(',');
      let vertex = vertices.get(key);
      if (vertex === undefined) {
        vertex = packed.length / 3;
        vertices.set(key, vertex);
        packed.push(x, y, z);
      }
      return remap[index] = vertex;
    });
    if (new Set(face).size !== 3) continue;
    const key = [...face].sort((a, b) => a - b).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    faces.push(...face);
    sourceFaces?.push(i / 3);
  }
  return compact({ positions: Float32Array.from(packed), indices: Uint32Array.from(faces) });
}

const edgeKey = (a: number, b: number, size: number) => a < b ? a * size + b : b * size + a;

export function edgeIssues({ positions, indices }: MeshData) {
  const size = positions.length / 3;
  const edges = new Map<number, number>();
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const key = edgeKey(indices[i + j], indices[i + (j + 1) % 3], size);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let open = 0, branching = 0;
  for (const count of edges.values()) {
    if (count === 1) open++;
    if (count > 2) branching++;
  }
  return { open, branching };
}

export function subdivide({ positions, indices }: MeshData): MeshData {
  if (indices.length > 750_000) throw Error('Subdivision would exceed one million triangles.');
  const size = positions.length / 3;
  const midpoints = new Map<number, number>();
  const output = Array.from(positions);
  function midpoint(a: number, b: number) {
    const key = edgeKey(a, b, size);
    let index = midpoints.get(key);
    if (index === undefined) {
      index = output.length / 3;
      for (let axis = 0; axis < 3; axis++)
        output.push((positions[a * 3 + axis] + positions[b * 3 + axis]) / 2);
      midpoints.set(key, index);
    }
    return index;
  }
  const triangles = new Uint32Array(indices.length * 4);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
    triangles.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], i * 4);
  }
  return { positions: Float32Array.from(output), indices: triangles };
}

export type CutSettings = {
  yaw: number; tilt: number; offset: number;
  pin: boolean; diameter: number; depth: number; clearance: number; across: number; up: number;
};

export function cutFrame(settings: CutSettings) {
  const yaw = settings.yaw * Math.PI / 180, tilt = settings.tilt * Math.PI / 180;
  const normal = new Vector3(Math.sin(tilt) * Math.sin(yaw), Math.cos(tilt), Math.sin(tilt) * Math.cos(yaw));
  const across = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const up = normal.clone().cross(across);
  return { normal, across, up };
}
