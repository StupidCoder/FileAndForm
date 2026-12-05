import { MathUtils, Triangle, Vector3 } from 'three';
import type { ManifoldToplevel } from 'manifold-3d';
import { MeshoptSimplifier } from 'meshoptimizer';
import { bounds, compact, type MeshData } from './mesh';
import { faceAt } from './texture-sampling';
import { voxelField } from './voxel';
import { relaxReconstruction } from './print-repair';


export async function paperPanels(module: ManifoldToplevel, mesh: MeshData, size: number, valid: (mesh: MeshData) => boolean) {
  await MeshoptSimplifier.ready;
  const span = Math.max(...bounds(mesh).getSize(new Vector3()).toArray());
  const width = span * MathUtils.clamp(size, 5, 25) / 100;
  const triangle = new Triangle();
  function fold(surface: MeshData) {
    let area = 0;
    for (let face = 0; face < surface.indices.length / 3; face++) area += faceAt(surface, face, triangle).getArea();
    const count = 3 * MathUtils.clamp(Math.round(area / (.43 * width ** 2)), 12, 8000);
    // Plane quadrics favour collapses on flat cheeks before high-curvature
    // features. Regularization discourages long slivers between fold lines.
    for (const fraction of [1, 1.6]) {
      const target = Math.min(surface.indices.length, Math.round(count * fraction / 3) * 3);
      const positions = surface.positions.slice(), indices = surface.indices.slice();
      const [length] = MeshoptSimplifier.simplifyWithUpdate(indices, positions, 3, new Float32Array(0), 0, [], null,
        target, width * .65, ['Regularize', 'ErrorAbsolute']);
      const folded = compact({ positions, indices: indices.subarray(0, length) });
      if (valid(folded)) return folded;
    }
  }
  const exact = fold(mesh);
  if (exact) return exact;
  // Overlapping game shells may survive edge collapses. Fit the exterior
  // before laying out folds in that case, using a finer grid than the paper.
  for (const resolution of [76, 62]) {
    const field = voxelField(mesh, resolution, false, true) ?? voxelField(mesh, resolution, true, true)!;
    const solid = module.Manifold.levelSet(field.sdf, field.bounds, field.unit);
    try {
      const { vertProperties, triVerts } = solid.getMesh();
      const folded = fold(relaxReconstruction({ positions: vertProperties, indices: triVerts }));
      if (folded) return folded;
    } finally { solid.delete(); }
  }
  throw Error('Could not fold this surface cleanly. Try a different panel size or repair the model in Prepare.');
}
