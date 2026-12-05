import { Vector3 } from 'three';
import type { MeshData } from './mesh';

// Six consistently oriented tetrahedra share the same face diagonals across
// cells. Linear crossings stay inside each tetrahedron, even in narrow gaps
// between two yarn loops. Neighboring triangles share crossing vertices.
const tetrahedra = [[0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]];
const cases = Array.from({ length: 16 }, (_, mask) => {
  const ref = [new Vector3(), new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  const inside = [0, 1, 2, 3].filter(i => mask & (1 << i));
  const outside = [0, 1, 2, 3].filter(i => !(mask & (1 << i)));
  if (!inside.length || !outside.length) return [];
  const polygon = inside.length === 2 ? [
    [inside[0], outside[0]], [inside[1], outside[0]], [inside[1], outside[1]], [inside[0], outside[1]],
  ] : inside.length === 1 ? outside.map(v => [inside[0], v]) : inside.map(v => [v, outside[0]]);
  const [a, b, c] = polygon.map(([i, j]) => ref[i].clone().lerp(ref[j], .5));
  if (b.sub(a).cross(c.sub(a)).dot(ref[outside[0]].clone().sub(ref[inside[0]])) < 0) polygon.reverse();
  return polygon.length === 3 ? polygon : [polygon[0], polygon[1], polygon[2], polygon[0], polygon[2], polygon[3]];
});

export function knitIsosurface(field: Float32Array, nx: number, ny: number, nz: number, origin: Vector3, cell: number): MeshData {
  const slab = nx * ny, offsets = [0, 1, nx, nx + 1, slab, slab + 1, slab + nx, slab + nx + 1];
  const vertices = new Map<number, number>();
  const positions: number[] = [], indices: number[] = [];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const base = x + nx * y + slab * z;
    let cube = 0;
    for (let i = 0; i < 8; i++) if (field[base + offsets[i]] > 0) cube |= 1 << i;
    if (cube === 0 || cube === 255) continue;
    for (const tetra of tetrahedra) {
      let mask = 0;
      for (let i = 0; i < 4; i++) if (cube & (1 << tetra[i])) mask |= 1 << i;
      for (const [i, j] of cases[mask]) {
        const a = Math.min(tetra[i], tetra[j]), b = Math.max(tetra[i], tetra[j]);
        const key = (base + offsets[a]) * 8 + (a ^ b);
        let id = vertices.get(key);
        if (id === undefined) {
          const va = field[base + offsets[a]], vb = field[base + offsets[b]];
          const t = Math.max(.02, Math.min(.98, va / (va - vb)));
          id = positions.length / 3;
          vertices.set(key, id);
          positions.push(origin.x + cell * (x + (a & 1) + t * ((b & 1) - (a & 1))),
            origin.y + cell * (y + ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1))),
            origin.z + cell * (z + (a >> 2) + t * ((b >> 2) - (a >> 2))));
        }
        indices.push(id);
      }
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}
