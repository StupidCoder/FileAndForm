import { Box3, Vector3 } from 'three';
import { bounds, type MeshData } from './mesh';
import { defaultSubdivision, subdivide, subdivideAppearance } from './subdivision';
import { crossingFaces, selfIntersectionRegions, hasSelfIntersections } from './mesh-intersections';
import { refineCrossingFaces } from './refine-crossings';
import { recalculateNormals } from './recalculate-normals';

export type MeltSettings = { amount: number; spread: number };
export const defaultMelt: MeltSettings = { amount: 0, spread: 65 };

// A rounded hinge with slope zero below the transition and one above it.
function softHinge(value: number, width: number) {
  if (value <= -width) return 0;
  if (value >= width) return value;
  return (value + width) ** 2 / (4 * width);
}

function refineLongFaces(input: MeshData, span: number) {
  let longestSquared = 0;
  const { indices, positions } = input;
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i] * 3, b = indices[i % 3 === 2 ? i - 2 : i + 1] * 3;
    longestSquared = Math.max(longestSquared, (positions[a] - positions[b]) ** 2 +
      (positions[a + 1] - positions[b + 1]) ** 2 + (positions[a + 2] - positions[b + 2]) ** 2);
  }
  let mesh = input;
  // Linear subdivision samples the deformation between corners, including on
  // a twelve-triangle cube. Bound the extra work on already detailed imports.
  for (let length = Math.sqrt(longestSquared); length > span / 10 && mesh.indices.length / 3 <= 16000; length /= 2) {
    const refined = subdivide(mesh, { ...defaultSubdivision, strength: 0 }, false).mesh;
    const appearance = mesh.appearance && subdivideAppearance(mesh.appearance, mesh.indices.length / 3);
    mesh = { ...refined, appearance };
  }
  return mesh;
}

function meltTightRegions(mesh: MeshData, melted: MeshData, span: number, floor: number,
  meltPoint: (point: Vector3, out: Vector3) => Vector3) {
  // Fit a single affine deformation across each tight clearance. Both surfaces
  // then move together, including thin triangles with different diagonals.
  const regions = selfIntersectionRegions(melted);
  if (regions.length > 32) return;
  const p = new Vector3(), sample = new Vector3(), offset = new Vector3();
  const patches = regions.map(({ faces }) => {
    const box = new Box3();
    for (const face of faces) for (let i = face * 3; i < face * 3 + 3; i++)
      box.expandByPoint(p.fromArray(mesh.positions, mesh.indices[i] * 3));
    const center = box.getCenter(new Vector3());
    const radius = Math.max(box.getSize(p).length() * .55, span * .002);
    const anchor = center.clone();
    if (anchor.y - floor < 8 * radius) anchor.y = floor;
    const target = meltPoint(anchor, new Vector3());
    const delta = span * 1e-5;
    const axes = [0, 1, 2].map(axis => {
      offset.set(0, 0, 0).setComponent(axis, delta);
      const above = meltPoint(p.copy(anchor).add(offset), new Vector3());
      return above.sub(meltPoint(p.copy(anchor).sub(offset), sample)).multiplyScalar(.5 / delta);
    });
    return { center, anchor, target, axes, radius };
  });
  for (let range = 1; range <= 4; range *= 1.3) {
    const positions = melted.positions.slice();
    for (let i = 0; i < positions.length; i += 3) {
      p.fromArray(mesh.positions, i);
      for (const { center, anchor, target, axes, radius } of patches) {
        offset.subVectors(p, center);
        const t = Math.min(1, Math.max(0, 2 - offset.length() / (radius * range)));
        if (!t) continue;
        offset.subVectors(p, anchor);
        sample.copy(target).addScaledVector(axes[0], offset.x).addScaledVector(axes[1], offset.y).addScaledVector(axes[2], offset.z);
        offset.fromArray(positions, i).lerp(sample, t * t * (3 - 2 * t)).toArray(positions, i);
      }
    }
    const candidate = { ...mesh, positions };
    if (!hasSelfIntersections(candidate)) return candidate;
  }
}

export function meltSurface(input: MeshData, settings: MeltSettings): MeshData {
  const amount = Math.max(0, Math.min(1, settings.amount / 100));
  const spread = Math.max(0, Math.min(1, settings.spread / 100));
  if (!amount) return input;
  const { min, max } = bounds(input);
  const height = max.y - min.y;
  if (!(height > 0)) throw Error('Melt needs a model with some height.');
  const cx = (min.x + max.x) / 2, cz = (min.z + max.z) / 2;
  const width = Math.max(max.x - min.x, max.z - min.z, height * .05);
  function meltPoint(point: Vector3, out: Vector3) {
    const x = point.x - cx, z = point.z - cz;
    const h = (point.y - min.y) / height;
    // The heat front rises from the floor. Above it the model settles almost
    // rigidly, while softened layers retain a small, positive thickness.
    const heat = 1.02 + .1 * Math.sin((4 * x + 2 * z) / width) + .07 * Math.sin((3 * z - 5 * x) / width);
    const front = amount * heat, blend = .18 * amount;
    const y = .14 * h + .86 * softHinge(h - front, blend);
    // Spread only the material near the floor. Broad lobes give the puddle an
    // uneven rim. Along each horizontal ray the radial map stays increasing.
    const angle = Math.atan2(z, x);
    const lobes = 1 + .21 * Math.sin(3 * angle + .6) + .13 * Math.sin(5 * angle - .9);
    const pool = 1 / (1 + (y / (.055 + .105 * amount)) ** 2);
    const scale = 1 + 2.25 * spread * amount * lobes * pool;
    return out.set(cx + x * scale, min.y + height * y, cz + z * scale);
  }

  function deform(mesh: MeshData) {
    const positions = new Float32Array(mesh.positions.length);
    const p = new Vector3();
    for (let i = 0; i < positions.length; i += 3) meltPoint(p.fromArray(mesh.positions, i), p).toArray(positions, i);
    return { ...mesh, positions };
  }
  const span = Math.max(height, width);
  const mesh = refineLongFaces(input, span);
  const melted = deform(mesh);
  const maxFacesPerPass = 3000;
  let faces = crossingFaces(melted, maxFacesPerPass);
  if (!faces.size || hasSelfIntersections(input)) return recalculateNormals(melted, 65);
  // The straight edges of a large triangle can cut across a bend in the melt
  // field. Split those faces in rest space and sample the field at the new
  // midpoints. Neighbours share the split edges to keep the surface closed.
  let rest = mesh;
  for (let pass = 0; pass < 4 && faces.size <= maxFacesPerPass; pass++) {
    rest = refineCrossingFaces(rest, faces);
    const candidate = deform(rest);
    faces = crossingFaces(candidate, maxFacesPerPass);
    if (!faces.size) return recalculateNormals(candidate, 65);
  }
  // Very thin facets can reach floating-point precision before refinement
  // separates them. Start from the original tessellation for the local fit.
  const fitted = meltTightRegions(mesh, melted, span, min.y, meltPoint);
  if (fitted) return recalculateNormals(fitted, 65);
  throw Error('This melt folds the surface through itself. Reduce the melt amount or puddle spread.');
}
