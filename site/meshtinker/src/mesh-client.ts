import type { ReportWork, WorkProgress } from './mesh-progress';
import type { MeshData } from './mesh';
import type { InflationProgress, Operation, Result } from './operations';

export function runMeshOperation(mesh: MeshData, operation: Operation, onProgress?: (progress: InflationProgress) => void, onWork?: ReportWork) {
  const worker = new Worker(new URL('./mesh-worker.ts', import.meta.url), { type: 'module' });
  let sentVolume = operation.kind === 'inflate' ? operation.settings.volume : undefined;
  let wantedVolume = sentVolume;
  let queued: InflationProgress | undefined;
  let animation: number | undefined;
  let resolve: ((result: Result) => void) | undefined;
  let reject: ((reason: Error) => void) | undefined;
  const waitForResult = () => new Promise<Result>((yes, no) => { resolve = yes; reject = no; });
  let result = waitForResult();

  function stop(reason?: Error) {
    if (animation !== undefined) cancelAnimationFrame(animation);
    queued = undefined;
    worker.terminate();
    if (reason) reject?.(reason);
    resolve = reject = undefined;
  }

  worker.onmessage = ({ data }: MessageEvent<{ result?: Result; progress?: InflationProgress; work?: WorkProgress; error?: string }>) => {
    if (data.work) { onWork?.(data.work); return; }
    if (data.progress) {
      if (!onProgress) return;
      queued = { ...data.progress, topology: data.progress.topology ?? queued?.topology };
      animation ??= requestAnimationFrame(() => {
        animation = undefined;
        if (queued) onProgress(queued);
        queued = undefined;
      });
      return;
    }
    if (!data.result) { stop(Error(data.error ?? 'The mesh operation failed.')); return; }
    if (wantedVolume !== sentVolume) {
      sentVolume = wantedVolume;
      worker.postMessage({ volume: wantedVolume });
      return;
    }
    // Deliver the last topology even if the worker finished before the next paint.
    if (animation !== undefined) cancelAnimationFrame(animation);
    animation = undefined;
    if (queued) onProgress?.(queued);
    queued = undefined;
    resolve?.(data.result);
    resolve = reject = undefined;
    if (operation.kind !== 'inflate') stop();
  };
  worker.onerror = event => stop(Error(event.message || 'The mesh worker could not start.'));
  const input = operation.kind === 'inspect' || operation.kind === 'issues' ? { positions: mesh.positions, indices: mesh.indices } : mesh;
  worker.postMessage({ mesh: input, operation });

  return {
    get result() { return result; },
    extend(volume: number) {
      wantedVolume = volume;
      if (!resolve) {
        result = waitForResult();
        sentVolume = volume;
        worker.postMessage({ volume });
      }
      return result;
    },
    cancel: () => stop(new DOMException('Cancelled', 'AbortError')),
  };
}
