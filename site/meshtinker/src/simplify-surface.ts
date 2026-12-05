import { MeshoptSimplifier } from 'meshoptimizer';
import { compact, edgeKey, type MeshData } from './mesh';
import { meshComponents } from './mesh-inspection';
import { selfIntersectionRegions } from './mesh-intersections';

// Retry from the original mesh. Pin the endpoints of invalid edges and faces
// involved in crossings, plus nearby vertices that could collapse onto them.
export async function simplifyWithLocks(mesh: MeshData, target: number, tolerance: number, valid: (mesh: MeshData) => boolean,
    report?: (label: string, pass: number, fraction?: number) => void) {
  await MeshoptSimplifier.ready;
  const count = mesh.positions.length / 3;
  const lock = new Uint8Array(count);
  if (!MeshoptSimplifier.supported) return;
  for (let pass = 0; pass < 12; pass++) {
    report?.('Reducing triangles', pass + 1);
    const [indices] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3,
      new Float32Array(0), 0, [], lock, target, tolerance, ['ErrorAbsolute', 'LockBorder']);
    const surface = { positions: mesh.positions, indices };
    const candidate = compact(surface);
    report?.('Checking edge collapses', pass + 1);
    if (valid(candidate)) return { candidate, indices };
    report?.('Finding unsafe edges', pass + 1);
    const affected = new Uint8Array(count);
    const counts = new Map<number, number>();
    for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
      const key = edgeKey(indices[i + k], indices[i + (k + 1) % 3], count);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, degree] of counts) if (degree !== 2) {
      affected[Math.floor(key / count)] = 1;
      affected[key % count] = 1;
    }
    for (const { faces } of selfIntersectionRegions(candidate)) for (const face of faces)
      for (let k = 0; k < 3; k++) affected[indices[3 * face + k]] = 1;
    if (!affected.includes(1)) {
      // A tiny detached shell can disappear without leaving a bad edge.
      const survivors = new Set(indices);
      for (const component of meshComponents(mesh).components) {
        if (component.some(f => [0, 1, 2].some(k => survivors.has(mesh.indices[3 * f + k])))) continue;
        for (const f of component) for (let k = 0; k < 3; k++) affected[mesh.indices[3 * f + k]] = 1;
      }
    }
    for (let ring = 0; ring < 2; ring++) {
      const prior = affected.slice();
      for (let i = 0; i < mesh.indices.length; i += 3) {
        if (i % 12288 === 0) report?.('Protecting nearby triangles', pass + 1, (ring + i / mesh.indices.length) / 2);
        const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
        if (prior[a] || prior[b] || prior[c]) affected[a] = affected[b] = affected[c] = 1;
      }
    }
    if (affected.every((v, i) => !v || lock[i])) {
      // A sub-tolerance contact can survive in an already pinned one-ring.
      // Back off the reduction slightly and retry the remaining free surface.
      target += 3 * Math.max(2, Math.ceil((mesh.indices.length - target) / 300));
      if (target >= mesh.indices.length) break;
    }
    for (let i = 0; i < count; i++) lock[i] |= affected[i];
  }
}
