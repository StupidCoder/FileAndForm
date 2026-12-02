import { BranchingContourError, repairContours } from './repairContours';
import { buildContours, PointWelder } from './contours';
import { filterMinimumFeature } from './minimumFeature';
import { trimBranches } from './trimBranches';
import { validSliceSetup, type Point2, type Point3, type SliceInput, type SliceIssue, type SliceLayer, type SliceProgress, type SliceResult } from './types';
import { MAX_SLICE_TRIANGLES } from './limits';
export { MAX_SLICE_TRIANGLES } from './limits';

import { planLayers } from './layer-plan';
export { planLayers } from './layer-plan';

interface Triangle { a: number; b: number; c: number; min: number; max: number }
const difference = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Point3, b: Point3): Point3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function intersection(triangle: Triangle, points: Point3[], plane: number, epsilon: number): [Point2, Point2] | undefined {
  const vertices = [points[triangle.a], points[triangle.b], points[triangle.c]];
  // Half-open convention: vertices on the plane belong to the negative side.
  // Coplanar faces contribute nothing; incident faces bound the positive-side limit.
  const distances = vertices.map((p) => Math.abs(p[2] - plane) <= epsilon ? 0 : p[2] - plane);
  const hits: Point2[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    if ((distances[i] > 0) === (distances[j] > 0)) continue;
    const t = distances[i] / (distances[i] - distances[j]);
    hits.push([vertices[i][0] + t * (vertices[j][0] - vertices[i][0]), vertices[i][1] + t * (vertices[j][1] - vertices[i][1])]);
  }
  if (hits.length !== 2 || Math.hypot(hits[0][0] - hits[1][0], hits[0][1] - hits[1][1]) <= epsilon) return;
  const normal = cross(difference(vertices[1], vertices[0]), difference(vertices[2], vertices[0]));
  const forward = (hits[1][0] - hits[0][0]) * -normal[1] + (hits[1][1] - hits[0][1]) * normal[0];
  return forward >= 0 ? [hits[0], hits[1]] : [hits[1], hits[0]];
}

/** Pure, deterministic engine. Production callers run this exclusively in a worker. */
export function sliceMesh(input: SliceInput, progress: (value: SliceProgress) => void = () => {}): SliceResult {
  const { positions, indices, setup } = input;
  if (!validSliceSetup(setup)) throw new Error('The physical model settings are invalid.');
  const vertexCount = positions.length / 3;
  const triangleCount = (indices?.length ?? vertexCount) / 3;
  if (!vertexCount || positions.length % 3 || triangleCount % 1 || !triangleCount) throw new Error('The model contains no complete triangles.');
  if (triangleCount > MAX_SLICE_TRIANGLES) throw new Error(`Simplify this model to ${MAX_SLICE_TRIANGLES.toLocaleString()} triangles or fewer before slicing.`);
  const sourceMin: Point3 = [Infinity, Infinity, Infinity], sourceMax: Point3 = [-Infinity, -Infinity, -Infinity];
  progress({ fraction: 0, phase: 'Preparing model' });
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) throw new Error('The model contains invalid vertex coordinates.');
    sourceMin[i % 3] = Math.min(sourceMin[i % 3], positions[i]);
    sourceMax[i % 3] = Math.max(sourceMax[i % 3], positions[i]);
  }
  const longest = Math.max(...sourceMax.map((n, i) => n - sourceMin[i]));
  if (longest <= 0) throw new Error('The model has no measurable size.');
  const scale = setup.sizeMm / longest;
  const center = sourceMin.map((n, i) => (n + sourceMax[i]) / 2);
  const [rx, ry, rz] = setup.rotationDeg.map((n) => n * Math.PI / 180);
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
  const min: Point3 = [Infinity, Infinity, Infinity], max: Point3 = [-Infinity, -Infinity, -Infinity];
  // Scale-relative tolerance in physical mm. Never silently bridge fabrication-sized gaps.
  const epsilon = Math.max(1e-8, setup.sizeMm * 1e-7);
  const weld = new PointWelder(epsilon);
  const vertexIds = new Uint32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    const x = (positions[i * 3] - center[0]) * scale, y = (positions[i * 3 + 1] - center[1]) * scale, z = (positions[i * 3 + 2] - center[2]) * scale;
    // XYZ Euler rotation, then right-handed slice frame (X, -Z, Y).
    const point: Point3 = [c * e * x - c * f * y + d * z,
      -((b * f - a * e * d) * x + (b * e + a * f * d) * y + a * c * z),
      (a * f + b * e * d) * x + (a * e - b * f * d) * y - b * c * z];
    vertexIds[i] = weld.add(point);
    point.forEach((value, axis) => { min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value); });
    if (i % 8192 === 0) progress({ fraction: 0.2 * i / vertexCount, phase: 'Preparing model' });
  }
  if (max[2] - min[2] <= epsilon) throw new Error('The model has no thickness along the stack direction. Rotate it or choose a solid model.');
  const plan = planLayers(min[2], max[2], setup.thicknessMm, setup.samplingOffsetMm);
  const triangles: Triangle[] = [];
  const edges = new Map<string, { count: number; direction: number }>();
  const issues: SliceIssue[] = [];
  let degenerate = 0;
  for (let t = 0; t < triangleCount; t++) {
    const ids = [0, 1, 2].map((j) => {
      const index = indices ? indices[t * 3 + j] : t * 3 + j;
      if (index >= vertexCount) throw new Error('The model contains an invalid triangle index.');
      return vertexIds[index];
    });
    const [a, b, c] = ids;
    const p = weld.points[a], q = weld.points[b], r = weld.points[c];
    const normal = cross(difference(q, p), difference(r, p));
    if (new Set(ids).size < 3 || Math.hypot(...normal) <= epsilon * epsilon) { degenerate++; continue; }
    triangles.push({ a, b, c, min: Math.min(p[2], q[2], r[2]), max: Math.max(p[2], q[2], r[2]) });
    for (let j = 0; j < 3; j++) {
      const start = ids[j], end = ids[(j + 1) % 3];
      const key = start < end ? `${start}:${end}` : `${end}:${start}`;
      const direction = start < end ? 1 : -1;
      const edge = edges.get(key);
      if (edge) { edge.count++; edge.direction += direction; }
      else edges.set(key, { count: 1, direction });
    }
    if (t % 8192 === 0) progress({ fraction: 0.2 + 0.2 * t / triangleCount, phase: 'Checking mesh boundaries' });
  }
  let open = 0, nonManifold = 0, inconsistent = 0;
  for (const edge of edges.values()) {
    if (edge.count === 1) open++;
    else if (edge.count > 2) nonManifold++;
    else if (edge.direction !== 0) inconsistent++;
  }
  const assisted = setup.repairMode === 'assisted';
  const topologySeverity = assisted ? 'warning' : 'error';
  if (open) issues.push({ code: 'open-mesh', severity: assisted || setup.repairMode === 'automatic' ? 'warning' : 'error', message: assisted
    ? 'The source mesh has open edges. Review the generated outlines and any repairs.' : setup.repairMode === 'automatic'
    ? `${open.toLocaleString()} open mesh edges. Repair infers filled 2D sections; the source mesh is unchanged. Inspect the repaired outlines.`
    : `${open.toLocaleString()} open mesh edges. Close the holes or enable section repair before using these sections for fabrication.` });
  if (nonManifold) issues.push({ code: 'non-manifold', severity: topologySeverity, message: `${nonManifold.toLocaleString()} edges have more than two faces. Inspect any touching or duplicate surfaces.` });
  if (inconsistent) issues.push({ code: 'winding', severity: topologySeverity, message: `${inconsistent.toLocaleString()} edges have inconsistent face orientation. Inspect the resulting outlines and holes.` });
  if (degenerate) issues.push({ code: 'degenerate-triangles', severity: topologySeverity, message: `${degenerate.toLocaleString()} collapsed triangles were excluded. Inspect the resulting contours.` });
  if (!triangles.length) throw new Error('No usable triangles remain after mesh validation.');
  // Sweep in plane order: visit only triangles that can intersect each layer.
  const ordered = triangles.sort((a, b) => a.min - b.min);
  const active = new Set<Triangle>();
  let next = 0, totalSegments = 0, intersections = 0;
  const layers: SliceLayer[] = [];
  for (let index = 0; index < plan.count; index++) {
    const sampleMm = plan.firstSample + index * setup.thicknessMm;
    while (next < ordered.length && ordered[next].min <= sampleMm + epsilon) active.add(ordered[next++]);
    const segments: [Point2, Point2][] = [];
    for (const triangle of active) {
      if (triangle.max < sampleMm - epsilon) { active.delete(triangle); continue; }
      if (++intersections > 30_000_000) throw new Error('This setup is too detailed to slice in the browser. Increase thickness or simplify the model.');
      const segment = intersection(triangle, weld.points, sampleMm, epsilon);
      if (segment) segments.push(segment);
    }
    totalSegments += segments.length;
    if (totalSegments > 2_000_000) throw new Error('This setup produces too many contour segments. Increase thickness or simplify the model.');
    const contours = setup.repairMode === 'automatic' ? undefined : buildContours(segments, epsilon, index);
    let pieces = contours?.pieces ?? [], error = contours?.error, code = contours?.code;
    let faults = contours?.faults;
    let repair: SliceLayer['repair'];
    let suggestion: SliceLayer['suggestion'];
    const action = setup.layerRepairs?.[index];
    const gap = (typeof action === 'number' ? action : setup.repairGapMm) ??
      (assisted ? Math.min(0.5, setup.thicknessMm / 6) : 0.5);
    if (setup.repairMode === 'automatic' || (assisted && error)) {
      try {
        const { pieces: fixed, faults: unresolvedEnds, ...details } = repairContours(segments, epsilon, index, gap);
        pieces = fixed; repair = { ...details, originalSegments: segments };
        if (details.unresolvedPaths) {
          faults = unresolvedEnds;
          code = 'unresolved-repair';
          error = `${details.unresolvedPaths} open paths still need attention.`;
          const widerGap = Math.min(2 * gap, setup.thicknessMm / 2, 1);
          if (assisted && widerGap > gap + epsilon) {
            const candidate = repairContours(segments, epsilon, index, widerGap);
            if (!candidate.unresolvedPaths && candidate.pieces.length)
              suggestion = { action: widerGap, pieces: candidate.pieces, bridges: candidate.bridges };
          }
        } else if (!assisted || fixed.length) error = undefined;
      } catch (failure) {
        if (!repair) {
          code = 'repair-failed';
          error = failure instanceof Error ? failure.message : 'Could not repair this layer.';
          if (failure instanceof BranchingContourError) {
            faults = failure.faults;
            // Keep the repair local and require an explicit choice before
            // discarding any feature from the section.
            let candidate: SliceLayer['suggestion'];
            try {
              const trimmed = trimBranches(segments, epsilon, index, Math.min(0.5, setup.thicknessMm / 6));
              if (trimmed) candidate = { action: 'trim-branches', ...trimmed };
              else {
                const separated = repairContours(segments, epsilon, index, 0, { separateContacts: true });
                if (!separated.unresolvedPaths && separated.pieces.length) {
                  candidate = { action: 'separate-contacts', pieces: separated.pieces };
                }
              }
            } catch { /* Leave the junction unresolved if the candidate cannot be validated. */ }
            if (candidate && action === candidate.action) {
              pieces = candidate.pieces;
              repair = { originalSegments: segments, bridges: [],
                ...(candidate.trimmedBranches ? { trimmedBranches: candidate.trimmedBranches } : { separatedContacts: true }),
                closedLoops: pieces.reduce((count, piece) => count + 1 + piece.holes.length, 0),
                attachedPaths: 0, shortGaps: 0, unresolvedPaths: 0 };
              error = undefined;
            } else if (candidate) {
              suggestion = candidate;
            }
          }
        }
      }
    }
    const minFeature = setup.minimumFeatureMm ?? 0;
    const filtered = error ? { pieces } : filterMinimumFeature(pieces, minFeature, epsilon, index);
    if (suggestion) suggestion = { ...suggestion, ...filterMinimumFeature(suggestion.pieces, minFeature, epsilon, index) };
    if (error) issues.push({ code: code!, severity: 'error', layer: index, message: error });
    layers.push({ index, sampleMm, bottomMm: plan.bottom + index * setup.thicknessMm,
      topMm: plan.bottom + (index + 1) * setup.thicknessMm, ...filtered, valid: !error,
      ...(repair ? { repair } : {}), ...(suggestion ? { suggestion } : {}), ...(error ? { invalidSegments: segments, ...(faults?.length ? { contourFaults: faults } : {}) } : {}) });
    progress({ fraction: 0.4 + 0.6 * (index + 1) / plan.count, phase: `Slicing layer ${index + 1} of ${plan.count}` });
  }
  if (setup.repairMode === 'automatic') {
    const attached = layers.reduce((sum, layer) => sum + (layer.repair?.attachedPaths ?? 0), 0);
    const gaps = layers.reduce((sum, layer) => sum + (layer.repair?.shortGaps ?? 0), 0);
    issues.push({ code: 'section-repair', severity: 'warning', message: `Section repair enabled: closed regions unioned, ${gaps} small seams joined, ${attached} open paths attached or absorbed. Tolerance ${setup.repairGapMm ?? 0.5} mm. Review the original-contour overlay; this is an inferred shape, not a guarantee of assembly strength.` });
  }
  const populated = layers.filter((layer) => layer.pieces.length);
  const emptyLayers = layers.filter((layer) => layer.valid && !layer.pieces.length).length;
  if (emptyLayers) issues.push({ code: 'empty-layers', severity: 'warning', message: `${emptyLayers} layer${emptyLayers === 1 ? ' has' : 's have'} no pieces. Empty layers retain their position; adjust the sampling offset, orientation or thickness if this creates a gap.` });
  if (!populated.length) issues.push({ code: 'no-pieces', severity: 'error', message: layers.some(layer => layer.beforeWidthFilter)
    ? 'No pieces remain at this minimum cut width. Lower it or increase the model size.'
    : 'No usable pieces were generated. Adjust the setup or repair the model.' });
  return {
    layers, bounds: { min, max }, modelSizeMm: [max[0] - min[0], max[2] - min[2], max[1] - min[1]],
    plannedStackMm: plan.stack,
    occupiedStackMm: populated.length ? populated[populated.length - 1].topMm - populated[0].bottomMm : 0,
    pieceCount: populated.reduce((count, layer) => count + layer.pieces.length, 0), emptyLayers,
    valid: !issues.some((issue) => issue.severity === 'error'), issues,
  };
}
