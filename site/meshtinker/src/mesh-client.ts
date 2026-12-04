import type { MeshData } from './mesh';
import type { Operation, Result } from './operations';

export function runMeshOperation(mesh: MeshData, operation: Operation) {
  const worker = new Worker(new URL('./mesh-worker.ts', import.meta.url), { type: 'module' });
  let cancel: () => void;
  const result = new Promise<Result>((resolve, reject) => {
    cancel = () => { worker.terminate(); reject(new DOMException('Cancelled', 'AbortError')); };
    worker.onmessage = ({ data }: MessageEvent<{ result?: Result; error?: string }>) => {
      worker.terminate();
      if (data.result) resolve(data.result);
      else reject(Error(data.error ?? 'The mesh operation failed.'));
    };
    worker.onerror = event => {
      worker.terminate();
      reject(Error(event.message || 'The mesh worker could not start.'));
    };
    const input = operation.kind === 'inspect' || operation.kind === 'issues' ? { positions: mesh.positions, indices: mesh.indices } : mesh;
    worker.postMessage({ mesh: input, operation });
  });
  return { result, cancel: () => cancel() };
}
