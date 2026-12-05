import type { ReportMelt } from './mesh-progress';
import { Box3, Vector3 } from 'three';
import { bounds, type MeshData } from './mesh';
import { defaultSubdivision, subdivide, subdivideAppearance } from './subdivision';
import { crossingFaces, selfIntersectionRegions, hasSelfIntersections } from './mesh-intersections';
import { overhangClearance } from './melt-overhangs';
import { meltFootprint } from './melt-footprint';
import { refineCrossingFaces } from './refine-crossings';
import { recalculateNormals } from './recalculate-normals';

export type MeltSettings = { amount: number; spread: number; mode?: 'plate' | 'overhangs'; fusePuddle?: boolean };
export const defaultMelt: MeltSettings = { amount: 0, spread: 65, fusePuddle: true };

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

export function softenForMelt(input: MeshData, settings: MeltSettings, accepts?: (mesh: MeshData) => boolean) {
  if (settings.mode !== 'overhangs' || settings.amount <= 0) return input;
  const box = bounds(input);
  const span = Math.max(...box.getSize(new Vector3()).toArray());
  const mesh = input.indices.length <= 512 * 3 ? refineLongFaces(input, span) : input;
  const clearance = overhangClearance(input);
  // Thick upper masses still share the load with the core. Bound the bend
  // smoothly so a wide cap cannot collapse the entire empty column below it.
  const bendLength = (box.max.y - box.min.y) * .14;
  if (!bendLength) return mesh;
  const atBed = new Vector3();
  const bedHeight = box.min.y + bendLength * .25;
  let strength = .9 * (1 - Math.exp(-3.2 * settings.amount / 100));
  for (let attempt = 0; attempt < 5; attempt++, strength *= .65) {
    const softened = deformMeltMesh(mesh, span, box.min.y, 0, (point, out) => {
      if (point.y <= bedHeight) return out.copy(point);
      const air = clearance(point) - clearance(atBed.set(point.x, bedHeight, point.z));
      const fall = strength * bendLength * Math.tanh(air / bendLength);

      return out.set(point.x, Math.max(box.min.y, point.y - fall), point.z);
    });
    if (softened && (!accepts || accepts(softened))) return softened;
  }
  return mesh;
}

function meltTightRegions(mesh: MeshData, melted: MeshData, span: number, floor: number, drop: number,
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
      if (positions[i] === p.x && positions[i + 2] === p.z && positions[i + 1] === Math.fround(p.y - drop)) continue;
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

export function meltSurface(input: MeshData, settings: MeltSettings, report?: ReportMelt): MeshData {
  const amount = Math.max(0, Math.min(1, settings.amount / 100));
  const spread = Math.max(0, Math.min(1, settings.spread / 100));
  if (!amount) return input;
  const box = bounds(input);
  const { min, max } = box;
  const height = max.y - min.y;
  if (!(height > 0)) throw Error('Melt needs a model with some height.');
  const width = Math.max(max.x - min.x, max.z - min.z, height * .05);
  const drop = .92 * amount * height;
  const footprint = meltFootprint(input, box, drop, amount, spread);
  function meltPoint(point: Vector3, out: Vector3) {
    const h = point.y - min.y;
    // Each low feature settles rigidly across its own clearance. Once it
    // touches, it can compress and pool while the upper model keeps settling.
    const base = Math.min(footprint.clearance(point), Math.max(0, h));
    const contact = drop - base;
    if (contact <= 0) return out.set(point.x, point.y - drop, point.z);
    const front = contact / .86, blend = .12 * contact;
    const aboveBase = h - base;
    if (aboveBase >= front + blend) return out.set(point.x, point.y - drop, point.z);
    const y = .14 * aboveBase + .86 * softHinge(aboveBase - front, blend);
    out.set(point.x, min.y + y, point.z);
    footprint.flow?.(out, Math.max(0, y));
    return out;
  }

  const span = Math.max(height, width);
  const mesh = refineLongFaces(input, span);
  const melted = deformMeltMesh(mesh, span, min.y, drop, meltPoint, report, input);
  if (!melted) throw Error('This melt folds the surface through itself. Reduce the melt amount or puddle spread.');
  return recalculateNormals(melted, 65);
}

function deformMeltMesh(mesh: MeshData, span: number, floor: number, drop: number,
    meltPoint: (point: Vector3, out: Vector3) => Vector3, report?: ReportMelt, original = mesh) {
  function deform(mesh: MeshData, showProgress = false) {
    const positions = new Float32Array(mesh.positions.length);
    const p = new Vector3();
    for (let i = 0; i < positions.length; i += 3) {
      if (showProgress && i % 3072 === 0) report?.('Moving vertices', i / positions.length);
      meltPoint(p.fromArray(mesh.positions, i), p).toArray(positions, i);
    }
    return { ...mesh, positions };
  }
  const melted = deform(mesh, true);
  report?.('Checking the melted mesh');
  const maxFacesPerPass = 3000;
  let faces = crossingFaces(melted, maxFacesPerPass);
  if (!faces.size || hasSelfIntersections(original)) return melted;
  // The straight edges of a large triangle can cut across a bend in the melt
  // field. Split those faces in rest space and sample the field at the new
  // midpoints. Neighbours share the split edges to keep the surface closed.
  let rest = mesh;
  const initialCrossings = faces.size;
  for (let pass = 0; pass < 8 && faces.size <= maxFacesPerPass; pass++) {
    if (pass >= 4 && faces.size >= initialCrossings) break;
    rest = refineCrossingFaces(rest, faces);
    const candidate = deform(rest);
    faces = crossingFaces(candidate, maxFacesPerPass);
    if (!faces.size) return candidate;
  }
  // Very thin facets can reach floating-point precision before refinement
  // separates them. Start from the original tessellation for the local fit.
  return meltTightRegions(mesh, melted, span, floor, drop, meltPoint);
}
