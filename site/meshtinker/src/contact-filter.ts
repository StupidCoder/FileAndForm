import type { MeshBVH } from 'three-mesh-bvh';
import binary from '../contact/filter.wasm?inline&url';

type FilterExports = {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  face_bytes(): number;
  bind_faces(points: number, faces: number, output: number, indices: number, order: number, count: number): void;
  refit_faces(count: number, normals: number): void;
  near_point(first: number, count: number, x: number, y: number, z: number, radius: number): number;
  crossing_candidates(first: number, count: number, second: number, otherCount: number, epsilon: number): number;
};

let compiled: WebAssembly.Module | undefined;
const capacity = 2048;

// The filter owns one refitted triangle table per solver. Its scratch buffer is
// consumed immediately, in the same face order as the BVH's leaf callbacks.
export function contactFilter(tree: MeshBVH, snapshot: Float32Array, indices: Uint32Array) {
  const count = indices.length / 3;
  if (count < 64 || count * 80 + snapshot.byteLength > 64 * 1024 ** 2) return;
  try {
    compiled ??= new WebAssembly.Module(Uint8Array.from(atob(binary.slice(binary.indexOf(',') + 1)), char => char.charCodeAt(0)));
    const api = new WebAssembly.Instance(compiled).exports as FilterExports;
    const points = Number(api.__heap_base.value);
    const table = Math.ceil((points + snapshot.byteLength) / 8) * 8;
    const output = table + api.face_bytes() * count;
    const connectivity = output + capacity * 4;
    const order = connectivity + indices.byteLength;
    const bytes = order + count * 4;
    const memory = api.memory;
    if (bytes > memory.buffer.byteLength) memory.grow(Math.ceil((bytes - memory.buffer.byteLength) / 65536));
    new Uint32Array(memory.buffer, connectivity, indices.length).set(indices);
    const faceOrder = new Uint32Array(memory.buffer, order, count);
    for (let i = 0; i < count; i++) faceOrder[i] = tree.resolveTriangleIndex(i);
    api.bind_faces(points, table, output, connectivity, order, count);
    const coords = new Float32Array(memory.buffer, points, snapshot.length);
    return {
      refit(normals: boolean) {
        coords.set(snapshot);
        api.refit_faces(count, Number(normals));
      },
      faces: new Uint32Array(memory.buffer, output, capacity),
      near: api.near_point, pairs: api.crossing_candidates,
    };
  } catch {
    // The JS triangle checks also work when a browser restricts WASM memory.
    return undefined;
  }
}
