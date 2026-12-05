import { Box3, Vector3 } from 'three';
import type { Manifold, ManifoldToplevel, Vec3 } from 'manifold-3d';
import type { MeshData } from './mesh';
import type { selfIntersectionRegions } from './mesh-intersections';

type Regions = ReturnType<typeof selfIntersectionRegions>;
type Make = (mesh: MeshData, id?: number) => Manifold | undefined;
type Paint = (solid: Manifold, id: number) => MeshData;
type Validate = (mesh: MeshData) => boolean;

export function patchMicroCrossings(module: ManifoldToplevel, mesh: MeshData, regions: Vector3[][],
  make: Make, paint: Paint, valid: Validate, margin: number, expansion: number, floor = -Infinity) {
  // Enclose microscopic intersecting facets in a local solid patch. This
  // removes buried triangles, including tiny folds inherited from the import.
  if (!regions.length) return;
  const id = module.Manifold.reserveIDs(1);
  const original = make(mesh, id);
  if (!original) return;
  const owned: Manifold[] = [];
  try {
    for (const corners of regions) {
      const box = new Box3().setFromPoints(corners);
      const center = box.getCenter(new Vector3());
      const support: Vec3[] = [];
      for (const p of corners) {
        const expanded = p.clone().sub(center).multiplyScalar(expansion).add(center);
        for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
          const point = expanded.toArray();
          point[axis] += sign * margin;
          point[1] = Math.max(floor, point[1]);
          support.push(point);
        }
      }
      owned.push(module.Manifold.hull(support));
    }
    const united = module.Manifold.union([original, ...owned]);
    owned.push(united);
    if (united.status() !== 'NoError' || united.isEmpty()) return;
    const patched = paint(united, id);
    if (valid(patched)) return patched;
  } finally { for (const model of owned.reverse()) model.delete(); }
}

export function crossingPoints(mesh: MeshData, regions: Regions) {
  return regions.map(({ faces }) => {
    const points = new Set<number>();
    for (const face of faces) for (let k = 0; k < 3; k++) points.add(mesh.indices[3 * face + k]);
    return [...points].map(i => new Vector3().fromArray(mesh.positions, 3 * i));
  });
}

export function patchPrintFolds(module: ManifoldToplevel, mesh: MeshData, regions: Regions,
  span: number, make: Make, paint: Paint, valid: Validate) {
  // Cap both the extent of each patch and the total fraction of affected faces.
  if (regions.length > 96 || regions.reduce((count, region) => count + region.faces.length, 0) > mesh.indices.length / 3 * .025) return;
  const points = crossingPoints(mesh, regions);
  if (points.some(corners => new Box3().setFromPoints(corners).getSize(new Vector3()).length() > span * .025)) return;
  for (const fraction of [.00022, .0005, .001]) {
    const patched = patchMicroCrossings(module, mesh, points, make, paint, valid, fraction * span, 1.15);
    if (patched) return patched;
  }
}


// Replace only the neighborhoods containing folds. The clean exterior carries
// its exact original face IDs through the Boolean for texture reprojection.
export function spliceRebuiltRegions(module: ManifoldToplevel, source: MeshData, donor: Manifold,
  span: number, make: Make, paint: Paint, regions: Regions, valid: Validate) {
  if (!regions.length || regions.length > 96) return;
  const boxes = crossingPoints(source, regions).map(points => new Box3().setFromPoints(points));
  const size = new Vector3();
  if (boxes.some(box => box.getSize(size).length() >= span * .18)) return;
  const id = module.Manifold.reserveIDs(1);
  const original = make(source, id);
  if (!original) return;
  for (const margin of [.003, .006, .012]) {
    const owned: Manifold[] = [];
    function own(solid: Manifold) { owned.push(solid); return solid; }
    try {
      const masks = boxes.map(box => {
        const padded = box.clone().expandByScalar(span * margin);
        return own(own(module.Manifold.cube(padded.getSize(size).toArray())).translate(padded.min.toArray()));
      });
      const mask = own(module.Manifold.union(masks));
      const body = own(own(original.subtract(mask)).add(own(donor.intersect(mask))));
      if (body.status() !== 'NoError' || body.isEmpty()) continue;
      const { vertProperties, triVerts } = body.getMesh();
      if (valid({ positions: vertProperties, indices: triVerts })) return paint(body, id);
    } finally { for (const solid of owned.reverse()) solid.delete(); }
  }
}
