import { DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { bounds, indexedGeometry, type MeshData } from './mesh';

// Compare the first visible surface in both directions. Hidden triangles
// inside overlapping game assets should disappear during a solid union.
export function followsVisibleSurface(source: MeshData, candidate: MeshData, tolerance: number) {
  const original = indexedGeometry(source), repaired = indexedGeometry(candidate);
  try {
    const a = new MeshBVH(original, { indirect: true }), b = new MeshBVH(repaired, { indirect: true });
    const box = bounds(source).union(bounds(candidate));
    const center = box.getCenter(new Vector3()), half = box.getSize(new Vector3()).multiplyScalar(.5);
    const extent = (v: Vector3) => Math.abs(v.x) * half.x + Math.abs(v.y) * half.y + Math.abs(v.z) * half.z;
    const ray = new Ray(), up = new Vector3(), across = new Vector3(), origin = new Vector3();
    const closest: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
    const close = (tree: MeshBVH, point: Vector3) =>
      (tree.closestPointToPoint(point, closest, tolerance, tolerance)?.distance ?? Infinity) <= tolerance;
    const samples = 72;
    for (const direction of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, .7, .8], [-.8, .7, 1]]) {
      ray.direction.fromArray(direction).normalize();
      across.set(0, Math.abs(ray.direction.y) < .9 ? 1 : 0, Math.abs(ray.direction.y) < .9 ? 0 : 1)
        .cross(ray.direction).normalize();
      up.crossVectors(ray.direction, across);
      const width = extent(across), height = extent(up);
      for (let side = 0; side < 2; side++, ray.direction.negate()) {
        origin.copy(center).addScaledVector(ray.direction, -half.length() - tolerance);
        for (let row = 0; row < samples; row++) for (let col = 0; col < samples; col++) {
          ray.origin.copy(origin).addScaledVector(across, width * ((col + .5) * 2 / samples - 1))
            .addScaledVector(up, height * ((row + .5) * 2 / samples - 1));
          const before = a.raycastFirst(ray, DoubleSide), after = b.raycastFirst(ray, DoubleSide);
          if ((!before && !after) || (before && after && Math.abs(before.distance - after.distance) <= tolerance)) continue;
          // A grazing ray can miss a nearly identical silhouette. Check the
          // nearer hit's geometric distance before calling it a lost feature.
          if (before && (!after || before.distance < after.distance)) {
            if (!close(b, before.point)) return false;
          } else if (after && !close(a, after.point)) return false;
        }
      }
    }
    return true;
  } finally { original.dispose(); repaired.dispose(); }
}
