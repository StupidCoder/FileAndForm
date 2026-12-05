import type { MeshData } from './mesh';
import { operate, type InflationCache, type Operation } from './operations';

type Job = { mesh: MeshData; operation: Operation };
let inflationJob: Job | undefined;
const cache: InflationCache = {};

self.onmessage = async ({ data }: MessageEvent<Job | { volume: number }>) => {
  try {
    let job: Job;
    if ('volume' in data) {
      if (inflationJob?.operation.kind !== 'inflate') throw Error('No pressure preview to continue.');
      job = { mesh: inflationJob.mesh, operation: { kind: 'inflate', settings: { ...inflationJob.operation.settings, volume: data.volume } } };
    } else {
      job = data;
      if (job.operation.kind === 'inflate') inflationJob = job;
    }
    let lastUpdate = -Infinity;
    let lastPhase: number | undefined;
    let lastLabel = '';
    const result = await operate(job.mesh, job.operation, progress => {
      self.postMessage({ progress }, { transfer: [progress.positions.buffer as ArrayBuffer] });
    }, work => {
      const now = performance.now();
      if (now - lastUpdate < 32 && work.phase === lastPhase && (work.label === lastLabel || (job.operation.kind === 'inflate' && work.fraction !== undefined))) return;
      lastLabel = work.label;
      lastPhase = work.phase;
      lastUpdate = now;
      self.postMessage({ work });
    }, inflationJob ? cache : undefined);
    // The solver still owns the rest topology and material buffers after a preview.
    if (inflationJob && result.kind === 'mesh') {
      const transfer = result.mesh.positions.buffer === job.mesh.positions.buffer ? [] : [result.mesh.positions.buffer as ArrayBuffer];
      self.postMessage({ result }, { transfer });
      return;
    }
    const meshes: MeshData[] = [];
    if (result.kind === 'solids') for (const part of result.solids) meshes.push(...part.surfaces);
    if (result.kind === 'mesh') meshes.push(result.mesh);
    if (result.kind === 'cut') meshes.push(...result.parts);
    if (result.kind === 'restore') {
      if (result.prepared) meshes.push(result.prepared);
      if (result.cut) meshes.push(...result.cut.parts);
    }
    const transfer = meshes.flatMap(({ positions, indices, appearance }) => [
      positions.buffer, indices.buffer,
      ...(appearance ? [appearance.materials.buffer, ...Object.values(appearance.attributes).map(({ array }) => array.buffer)] : []),
    ] as ArrayBuffer[]);
    const report = result.kind === 'issues' || result.kind === 'mesh' ? result.report : undefined;
    if (report) for (const issue of report.issues) transfer.push(issue.segments.buffer as ArrayBuffer);
    if (result.kind === 'mesh') for (const patch of result.repairTextures ?? []) transfer.push(patch.pixels.buffer as ArrayBuffer);
    self.postMessage({ result }, { transfer });
  } catch (issue) {
    self.postMessage({ error: issue instanceof Error ? issue.message : String(issue) });
  }
};
