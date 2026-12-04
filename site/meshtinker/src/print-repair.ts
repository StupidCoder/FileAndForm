import { Box3, Vector3 } from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { bounds, compact, edgeIssues, type MeshData } from './mesh';
import { combineMeshParts, fillMeshOpening, inspectMeshIssues, keepMeshFaces, meshComponents, orientMeshFaces,
  solidifyMeshSheet } from './mesh-inspection';
import { hasSelfIntersections, selfIntersectionRegions, simplifyCrossingRegions } from './mesh-intersections';
import { transferLocalRepair } from './transfer-appearance';

export type PrintRepairMethod = 'local' | 'wrap' | 'rebuild';
export type RepairChecks = { isSolid: (mesh: MeshData) => boolean; isInward: (mesh: MeshData) => boolean };

export function verifiedSolid(mesh: MeshData, isSolid: RepairChecks['isSolid']) {
  const { open, branching } = edgeIssues(mesh);
  return !open && !branching && isSolid(mesh) && !hasSelfIntersections(mesh);
}

export async function repairPart(part: MeshData, checks: RepairChecks, modelSize: number) {
  let mesh = part;
  let issues = inspectMeshIssues(mesh);
  if (issues.some(issue => issue.kind === 'branching')) return;
  if (issues.some(issue => issue.kind === 'winding') || (!issues.length && checks.isInward(mesh))) {
    try { mesh = orientMeshFaces(mesh, mesh, undefined, !issues.length); }
    catch (error) { if (error instanceof Error) return; throw error; }
    issues = inspectMeshIssues(mesh);
  }
  if (issues.some(issue => issue.kind !== 'open')) return;
  if (issues.some(issue => issue.sheet)) {
    try { mesh = solidifyMeshSheet(mesh, mesh, issues.findIndex(issue => issue.sheet), Math.max(.001, modelSize * .004)).shell; }
    catch (error) { if (error instanceof Error) return; throw error; }
    return verifiedSolid(mesh, checks.isSolid) ? mesh : undefined;
  }

  const point = new Vector3();
  const rim = new Box3();
  const span = bounds(mesh).getSize(new Vector3()).length();
  for (let pass = 0; issues.length && pass < 24; pass++) {
    let patched: MeshData | undefined;
    for (let i = 0; i < issues.length && !patched; i++) {
      const { loop, segments } = issues[i];
      if (!loop) continue;
      rim.makeEmpty();
      for (let v = 0; v < segments.length; v += 3) rim.expandByPoint(point.fromArray(segments, v));
      // Large missing regions on a shell with several openings have no
      // reliable cap. A single rim, such as a missing flat base, can be larger.
      if (rim.getSize(point).length() > span * (issues.length === 1 ? .9 : .35)) continue;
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
  const crossings = selfIntersectionRegions(mesh);
  if (!crossings.length) return mesh;
  const local = await simplifyCrossingRegions(mesh, crossings, checks.isSolid);
  if (local) return transferLocalRepair(mesh, local.indices);
}

// Only rebuild touching groups. A separate component with a valid surface
// keeps its triangles and UVs even when another group needs reconstruction.
export function printRepairGroups(mesh: MeshData) {
  const { components } = meshComponents(mesh);
  if (components.length === 1 || components.length > 256) return [{ parts: [mesh], mesh }];
  const groups: { parts: MeshData[]; box: Box3 }[] = [];
  for (const faces of components) {
    const part = keepMeshFaces(mesh, mesh, faces);
    const group = { parts: [part] as MeshData[], box: bounds(part) };
    for (let i = 0; i < groups.length;) {
      const other = groups[i];
      if (!group.box.intersectsBox(other.box)) { i++; continue; }
      group.box.union(other.box);
      group.parts.push(...other.parts);
      groups.splice(i, 1);
      i = 0;
    }
    groups.push(group);
  }
  return groups.map(({ parts }) => ({ parts, mesh: parts.reduce(combineMeshParts) }));
}

// The reconstruction is already a solid before decimation. Choose a smaller
// representation only if it preserves that topology and stays crossing-free.
export async function simplifyRebuild(mesh: MeshData, size: number, valid: (mesh: MeshData) => boolean) {
  await MeshoptSimplifier.ready;
  if (!MeshoptSimplifier.supported || mesh.indices.length <= 12000 * 3) return mesh;
  for (const [fraction, tolerance] of [[.2, size / 650], [.5, size / 1600]]) {
    const target = Math.max(6000, Math.floor(mesh.indices.length / 3 * fraction)) * 3;
    const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, target, tolerance, ['ErrorAbsolute']);
    if (indices.length >= mesh.indices.length) continue;
    const candidate = compact({ positions: mesh.positions, indices });
    if (valid(candidate)) return candidate;
  }
  return mesh;
}
