import type { MeshData } from './mesh';
import { operate, type Operation } from './operations';

self.onmessage = async ({ data }: MessageEvent<{ mesh: MeshData; operation: Operation }>) => {
  try {
    const result = await operate(data.mesh, data.operation);
    const meshes = result.kind === 'mesh' ? [result.mesh] : result.kind === 'cut' ? result.parts : [];
    self.postMessage({ result }, { transfer: meshes.flatMap(mesh => [mesh.positions.buffer, mesh.indices.buffer] as ArrayBuffer[]) });
  } catch (issue) {
    self.postMessage({ error: issue instanceof Error ? issue.message : String(issue) });
  }
};
