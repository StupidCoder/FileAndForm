import createModule from '../wrap/alpha-wrap-module.mjs';
import wasmUrl from '../wrap/alpha-wrap-module.wasm?url';
import type { MeshData } from './mesh';

let kernel: ReturnType<typeof createModule> | undefined;

async function loadKernel() {
  const wasmBinary = import.meta.env.SSR ? await import('node:fs/promises').then(async ({ readFile }) => {
    const buffer = await readFile(new URL('../wrap/alpha-wrap-module.wasm', import.meta.url));
    return Uint8Array.from(buffer).buffer;
  }) : undefined;
  return createModule({ locateFile: () => wasmUrl, wasmBinary });
}

export async function alphaWrap(mesh: MeshData, alpha: number, offset: number): Promise<MeshData | undefined> {
  const module = await (kernel ??= loadKernel());
  const positions = module._malloc(mesh.positions.byteLength);
  const indices = module._malloc(mesh.indices.byteLength);
  let result = 0;
  try {
    if (!positions || !indices) return;
    module.HEAPF32.set(mesh.positions, positions / 4);
    module.HEAPU32.set(mesh.indices, indices / 4);
    result = module._wrap_mesh(positions, indices, mesh.indices.length, alpha, offset);
    if (!result) return;
    const outPositions = module._wrap_positions(result) / 4;
    const outIndices = module._wrap_indices(result) / 4;
    return {
      positions: module.HEAPF32.slice(outPositions, outPositions + module._wrap_vertex_count(result) * 3),
      indices: module.HEAPU32.slice(outIndices, outIndices + module._wrap_index_count(result)),
    };
  } finally {
    if (result) module._wrap_release(result);
    module._free(indices);
    module._free(positions);
  }
}
