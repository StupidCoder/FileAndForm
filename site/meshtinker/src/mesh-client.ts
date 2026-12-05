import type { ReportWork, WorkProgress } from './mesh-progress';
import type { MeshData } from './mesh';
import type { InflationProgress, Operation, Result } from './operations';

export function runMeshOperation(mesh: MeshData, operation: Operation, onProgress?: (progress: InflationProgress) => void, onWork?: ReportWork) {
  const worker = new Worker(new URL('./mesh-worker.ts', import.meta.url), { type: 'module' });
  let cancel: () => void;
  let queued: InflationProgress | undefined;
  let animation: number | undefined;
  function stop() {
    if (animation !== undefined) cancelAnimationFrame(animation);
    queued = undefined;
    worker.terminate();
  }

  const result = new Promise<Result>((resolve, reject) => {
    cancel = () => { stop(); reject(new DOMException('Cancelled', 'AbortError')); };
    worker.onmessage = ({ data }: MessageEvent<{ result?: Result; progress?: InflationProgress; work?: WorkProgress; error?: string }>) => {
      if (data.work) { onWork?.(data.work); return; }
      if (data.progress) {
        if (!onProgress) return;
        // Keep the newest step for the next paint without queuing a backlog.
        queued = { ...data.progress, topology: data.progress.topology ?? queued?.topology };
        animation ??= requestAnimationFrame(() => {
          animation = undefined;
          const frame = queued;
          queued = undefined;
          if (frame) onProgress(frame);
        });
        return;
      }
      stop();
      if (data.result) resolve(data.result);
      else reject(Error(data.error ?? 'The mesh operation failed.'));
    };
    worker.onerror = event => {
      stop();
      reject(Error(event.message || 'The mesh worker could not start.'));
    };
    const input = operation.kind === 'inspect' || operation.kind === 'issues' ? { positions: mesh.positions, indices: mesh.indices } : mesh;
    worker.postMessage({ mesh: input, operation });
  });
  return { result, cancel: () => cancel() };
}
