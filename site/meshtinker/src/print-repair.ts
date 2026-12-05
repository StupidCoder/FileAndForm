import { Box3, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { MeshoptSimplifier } from 'meshoptimizer';
import { bounds, compact, edgeIssues, indexedGeometry, type MeshData } from './mesh';
import { combineMeshParts, fillMeshOpening, inspectMeshIssues, keepMeshFaces, meshComponents, orientMeshFaces,
  solidifyMeshSheet } from './mesh-inspection';
import { hasSelfIntersections, selfIntersectionRegions, simplifyCrossingRegions } from './mesh-intersections';
import { transferLocalRepair } from './transfer-appearance';

export type PrintRepairMethod = 'local' | 'wrap' | 'rebuild';
export type RepairChecks = { isSolid: (mesh: MeshData) => boolean; isInward: (mesh: MeshData) => boolean;
  patchFolds: (mesh: MeshData, regions: ReturnType<typeof selfIntersectionRegions>) => MeshData | undefined };

export function verifiedSolid(mesh: MeshData, isSolid: RepairChecks['isSolid']) {
  const { open, branching } = edgeIssues(mesh);
  return !open && !branching && isSolid(mesh) && !hasSelfIntersections(mesh);
}

function planarRim(segments: Float32Array, diameter: number) {
  const origin = new Vector3().fromArray(segments);
  const a = new Vector3(), b = new Vector3(), normal = new Vector3();
  for (let i = 0; i < segments.length; i += 6)
    normal.add(a.fromArray(segments, i).sub(origin).cross(b.fromArray(segments, i + 3).sub(origin)));
  if (normal.lengthSq() < diameter ** 4 * 1e-12) return false;
  normal.normalize();
  for (let i = 0; i < segments.length; i += 3)
    if (Math.abs(a.fromArray(segments, i).sub(origin).dot(normal)) > diameter * .01) return false;
  return true;
}

export async function repairPart(part: MeshData, checks: RepairChecks, modelSize: number, report?: (label: string, fraction?: number) => void) {
  let mesh = part;
  report?.('Checking the component surface');
  let issues = inspectMeshIssues(mesh);
  if (issues.some(issue => issue.kind === 'branching')) return;
  if (issues.some(issue => issue.kind === 'winding') || (!issues.length && checks.isInward(mesh))) {
    report?.('Orienting surface triangles');
    try { mesh = orientMeshFaces(mesh, mesh, undefined, !issues.length); }
    catch (error) { if (error instanceof Error) return; throw error; }
    issues = inspectMeshIssues(mesh);
  }
  if (issues.some(issue => issue.kind !== 'open')) return;
  if (issues.some(issue => issue.sheet)) {
    report?.('Closing the sheet');
    try { mesh = solidifyMeshSheet(mesh, mesh, issues.findIndex(issue => issue.sheet), Math.max(.001, modelSize * .004)).shell; }
    catch (error) { if (error instanceof Error) return; throw error; }
    return verifiedSolid(mesh, checks.isSolid) ? mesh : undefined;
  }

  const point = new Vector3();
  const rim = new Box3();
  const span = bounds(mesh).getSize(new Vector3()).length();
  const openings = issues.length;
  for (let pass = 0; issues.length && pass < 24; pass++) {
    report?.('Patching openings', Math.max(0, 1 - issues.length / openings));
    let patched: MeshData | undefined;
    for (let i = 0; i < issues.length && !patched; i++) {
      const { loop, segments } = issues[i];
      if (!loop) continue;
      rim.makeEmpty();
      for (let v = 0; v < segments.length; v += 3) rim.expandByPoint(point.fromArray(segments, v));
      // A broad rim has a reliable cap if its boundary lies in one plane.
      // Keep the size limit for irregular openings on a multiply open shell.
      const diameter = rim.getSize(point).length();
      if (diameter > span * (issues.length === 1 ? .9 : .35) && !planarRim(segments, diameter)) continue;
      try { patched = fillMeshOpening(mesh, mesh, i, checks.isSolid).mesh; }
      catch (error) { if (!(error instanceof Error)) throw error; }
    }
    if (!patched) return;
    mesh = patched;
    issues = inspectMeshIssues(mesh);
  }
  if (issues.length) return;
  if (checks.isInward(mesh)) mesh = orientMeshFaces(mesh, mesh, undefined, true);
  if (!checks.isSolid(mesh)) return;
  report?.('Checking for surface crossings');
  const crossings = selfIntersectionRegions(mesh);
  if (!crossings.length) return mesh;
  report?.('Repairing surface crossings');
  const local = await simplifyCrossingRegions(mesh, crossings, checks.isSolid);
  if (local) return transferLocalRepair(mesh, local.indices);
  return checks.patchFolds(mesh, crossings);
}

// Only rebuild touching groups. A separate component with a valid surface
// keeps its triangles and UVs even when another group needs reconstruction.
export function printRepairGroups(mesh: MeshData, progress?: (fraction: number) => void) {
  const { components } = meshComponents(mesh);
  if (components.length === 1 || components.length > 256) return [{ parts: [mesh], mesh }];
  const parts = components.map(faces => {
    const part = keepMeshFaces(mesh, mesh, faces);
    return { part, box: bounds(part), geometry: indexedGeometry(part), tree: undefined as MeshBVH | undefined };
  });
  const identity = new Matrix4();
  const ray = new Ray(new Vector3(), new Vector3(1, .371, .193).normalize());
  // Skinning can leave two copies of a seam a few float ULPs apart.
  const epsilon = bounds(mesh).getSize(new Vector3()).length() * 1e-6;
  const expanded = new Box3();
  type Part = typeof parts[number];
  const tree = (item: Part) => item.tree ??= new MeshBVH(item.geometry, { indirect: true });
  function touches(a: Part, b: Part) {
    if (!expanded.copy(a.box).expandByScalar(epsilon).intersectsBox(b.box)) return false;
    if (tree(a).bvhcast(tree(b), identity, { intersectsTriangles: (first, second) => first.intersectsTriangle(second) })) return true;
    b.geometry.boundsTree = tree(b);
    const nearest = tree(a).closestPointToGeometry(b.geometry, identity, undefined, undefined, epsilon, epsilon);
    return (nearest?.distance ?? Infinity) <= epsilon || contains(a, b) || contains(b, a);
  }
  function contains(container: Part, member: Part) {
    if (!container.box.containsBox(member.box) || edgeIssues(container.part).open) return false;
    ray.origin.fromArray(member.part.positions);
    return tree(container).raycast(ray, DoubleSide).length % 2 === 1;
  }
  const groups: Part[][] = [];
  try {
    for (const [index, part] of parts.entries()) {
      progress?.(index / parts.length);
      const group = [part];
      for (let i = groups.length - 1; i >= 0; i--) {
        if (groups[i].some(other => touches(part, other))) {
          group.push(...groups[i]);
          groups.splice(i, 1);
        }
      }
      groups.push(group);
    }
    progress?.(1);
    return groups.map(group => {
      const parts = group.map(item => item.part);
      return { parts, mesh: groups.length === 1 ? mesh : parts.reduce(combineMeshParts) };
    });
  } finally { for (const part of parts) part.geometry.dispose(); }
}

// A fitted voxel surface can have distinct vertices at the same grid saddle.
// Relax the normalized manifold topology before decimation. Alternating the
// Laplacian weights opens these pinches with very little net shrinkage.
export function relaxReconstruction(mesh: MeshData): MeshData {
  const count = mesh.positions.length / 3;
  const degree = new Uint32Array(count);
  let positions = mesh.positions;
  let next: Float32Array = new Float32Array(positions.length);
  for (const vertex of mesh.indices) degree[vertex]++;
  for (const weight of [.4, -.36, .4, -.36]) {
    next.fill(0);
    for (let face = 0; face < mesh.indices.length; face += 3) {
      for (let corner = 0; corner < 3; corner++) {
        const a = mesh.indices[face + corner] * 3, b = mesh.indices[face + (corner + 1) % 3] * 3;
        for (let axis = 0; axis < 3; axis++)
          next[a + axis] += positions[b + axis] - positions[a + axis];
      }
    }
    for (let i = 0; i < next.length; i++) next[i] = positions[i] + weight * next[i] / (degree[Math.floor(i / 3)] || 1);
    const previous = positions;
    positions = next;
    next = previous === mesh.positions ? new Float32Array(positions.length) : previous;
  }
  return { positions, indices: mesh.indices };
}

// The reconstruction is already a solid before decimation. Choose a smaller
// representation only if it preserves that topology and stays crossing-free.
export async function simplifyRebuild(mesh: MeshData, size: number, valid: (mesh: MeshData) => boolean) {
  await MeshoptSimplifier.ready;
  if (!MeshoptSimplifier.supported || mesh.indices.length <= 12000 * 3) return mesh;
  for (const [fraction, tolerance] of [[.2, size / 650], [.2, size / 900], [.3, size / 1250], [.5, size / 1600]]) {
    const target = Math.max(6000, Math.floor(mesh.indices.length / 3 * fraction)) * 3;
    const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, target, tolerance, ['ErrorAbsolute']);
    if (indices.length >= mesh.indices.length) continue;
    const candidate = compact({ positions: mesh.positions, indices });
    if (valid(candidate)) return candidate;
  }
  return mesh;
}
