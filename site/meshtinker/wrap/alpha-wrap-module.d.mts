interface AlphaWrapModule {
  HEAPF32: Float32Array;
  HEAPU32: Uint32Array;
  _malloc(bytes: number): number;
  _free(address: number): void;
  _wrap_mesh(positions: number, indices: number, count: number, alpha: number, offset: number): number;
  _wrap_positions(result: number): number;
  _wrap_indices(result: number): number;
  _wrap_vertex_count(result: number): number;
  _wrap_index_count(result: number): number;
  _wrap_release(result: number): void;
}

declare function createModule(options: { locateFile: () => string; wasmBinary?: ArrayBuffer }): Promise<AlphaWrapModule>;
export default createModule;
