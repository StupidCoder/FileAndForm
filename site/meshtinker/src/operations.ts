import initManifold, { type Manifold, type Mat4, type Vec3 } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4, Vector3 } from 'three';
import { bounds, compact, cutFrame, edgeIssues, weld, type CutSettings, type MeshData } from './mesh';
import { transferAppearance, transferLocalRepair } from './transfer-appearance';
import { hasSelfIntersections, intersectionIssues, selfIntersectionRegions, simplifyCrossingRegions } from './mesh-intersections';
import { shadeDeformation } from './deformed-normals';
import { recalculateNormals } from './recalculate-normals';
import { combineMeshParts, faceSubset, fillMeshOpening, inspectMeshIssues, keepMeshFaces,
  orientMeshFaces, solidifyMeshSheet, type MeshIssue } from './mesh-inspection';
import { defaultSubdivision, subdivide, subdivideAppearance, type SubdivisionSettings } from './subdivision';
import { voxelField } from './voxel';
import { createPressureSolver, type InflationSettings, type InflationStep } from './inflation';
import { brickify, type BrickLayout, type BrickMaterialSample, type BrickSettings } from './brickify';
import { printRepairGroups, relaxReconstruction, repairPart, simplifyRebuild, verifiedSolid, type PrintRepairMethod } from './print-repair';
import { bakeRepairTextures, type RepairMaterialSample, type RepairTexture } from './repair-textures';
import { bakeRepairAtlas } from './repair-atlas';
import { followsVisibleSurface } from './repair-fidelity';
import { fusedMeltPhases, surfaceMeltPhases, type MeltPhase, type ReportWork } from './mesh-progress';
import { meltSurface, softenForMelt, type MeltSettings } from './melt';
import { puddleColor } from './puddle-color';
import { patchPrintFolds, spliceRebuiltRegions } from './local-surface-repair';
import { moltenPuddle, printablePuddle, resolvePuddleSeam } from './molten-puddle';
import { knitSkin } from './knit-skin';
import { simplifyWithLocks } from './simplify-surface';
import type { KnitSettings } from './tinker-settings';
import { paperPanels } from './papercraft';
import { tinkerFinish } from './tinker-finish';
import { alphaWrap } from './alpha-wrap';

export type SurfaceStyle = { kind: 'papercraft'; settings: { size: number } } | { kind: 'knit'; settings: KnitSettings };

export type Operation = (SurfaceStyle & { materials: BrickMaterialSample[] }) | { kind: 'inspect' } |
  { kind: 'solids' } |
  { kind: 'merge' } |
  { kind: 'issues' } |
  { kind: 'orient' } |
  { kind: 'fill-opening'; issue: number } |
  { kind: 'solidify'; issue: number; thickness: number; join: boolean } |
  { kind: 'auto-repair'; detail: number; materials?: RepairMaterialSample[] } |
  { kind: 'repair'; detail: number; shell: boolean; materials?: RepairMaterialSample[] } |
  { kind: 'repair-intersections'; detail: number } |
  { kind: 'simplify'; percent: number; error: number } |
  { kind: 'subdivide'; settings?: SubdivisionSettings } |
  { kind: 'normals'; crease: number } |
  { kind: 'inflate'; settings: InflationSettings } |
  { kind: 'melt'; settings: MeltSettings; materials?: BrickMaterialSample[] } |
  { kind: 'brickify'; settings: BrickSettings; materials: BrickMaterialSample[] } |
  { kind: 'cut'; settings: CutSettings } |
  { kind: 'restore'; prepared?: MeshData; cut?: CutSettings };

export type InflationProgress = InflationStep;

export type IssueReport = { issues: MeshIssue[]; inward: boolean; intersectionsChecked?: boolean };
export type IntersectionRepair = 'local' | 'merge' | 'rebuild';
export type SolidPart = { surfaces: MeshData[]; volume: number };
export type Diagnostics = { triangles: number; open: number; branching: number; solids: number | null };
type CutResult = { kind: 'cut'; parts: [MeshData, MeshData]; normal: [number, number, number] };
export type Result =
  { kind: 'inspect'; diagnostics: Diagnostics } |
  { kind: 'solids'; solids: SolidPart[] } |
  { kind: 'issues'; report: IssueReport } |
  { kind: 'brickify'; layout: BrickLayout } |
  { kind: 'mesh'; mesh: MeshData; diagnostics: Diagnostics; report?: IssueReport; patchOverlapsSolid?: boolean; smoothingLimited?: boolean;
    intersectionRepair?: IntersectionRepair; printRepair?: PrintRepairMethod; repairTextures?: RepairTexture[];
    inflation?: { volume: number; limited: boolean } } |
  CutResult |
  { kind: 'restore'; prepared?: MeshData; diagnostics?: Diagnostics; cut?: CutResult; issue?: string };

let kernel: ReturnType<typeof initManifold> | undefined;
function loadKernel() {
  kernel ??= initManifold(import.meta.env.SSR ? undefined : { locateFile: () => wasmUrl }).then(module => {
    module.setup();
    return module;
  });
  return kernel;
}

function readMesh(model: Manifold, source?: MeshData, sourceId?: number, projectNew = false): MeshData {
  const { vertProperties, triVerts, faceID, runIndex, runOriginalID } = model.getMesh();
  const mesh = { positions: vertProperties, indices: triVerts };
  if (!source?.appearance || sourceId === undefined) return mesh;
  const parents = new Int32Array(triVerts.length / 3).fill(-1);
  runOriginalID.forEach((id, run) => {
    if (id !== sourceId) return;
    const start = runIndex[run] / 3, end = runIndex[run + 1] / 3;
    parents.set(faceID.subarray(start, end), start);
  });
  return transferAppearance(source, mesh, parents, projectNew);
}

function solidRegions(shells: Manifold[]) {
  const regions = shells.map(shell => ({ shell, volume: shell.volume() }));
  const solids = regions.filter(({ volume }) => volume > 0).sort((a, b) => a.volume - b.volume)
    .map(({ shell, volume }) => ({ shell, box: shell.boundingBox(), volume, boundaries: [shell] }));
  let unassigned = regions.some(({ volume }) => volume === 0);
  for (const { shell, volume } of regions) {
    if (volume >= 0) continue;
    const { vertProperties } = shell.getMesh();
    const point: Vec3 = [vertProperties[0], vertProperties[1], vertProperties[2]];
    const cavity = shell.boundingBox();
    // An inward-facing shell bounds a cavity of the smallest enclosing solid.
    const host = solids.find(({ shell: exterior, box }) => {
      if (cavity.min.some((value, axis) => value < box.min[axis] || cavity.max[axis] > box.max[axis])) return false;
      const span = Math.max(...box.max.map((value, axis) => value - box.min[axis]));
      const direction = new Vector3(span * 1.13, span * .37, span * .19);
      const end = direction.clone().add(new Vector3(...point));
      const hit = exterior.rayCast(point, end.toArray()).find(hit => Math.abs(direction.dot(new Vector3(...hit.normal))) > span * 1e-8);
      return hit && direction.dot(new Vector3(...hit.normal)) > 0;
    });
    if (host) {
      host.boundaries.push(shell);
      host.volume += volume;
    } else unassigned = true;
  }
  return { solids, unassigned };
}

function solidParts(shells: Manifold[], source: MeshData, sourceId?: number): SolidPart[] {
  return solidRegions(shells).solids.sort((a, b) => b.volume - a.volume)
    .map(({ volume, boundaries }) => ({ volume, surfaces: boundaries.map(shell => readMesh(shell, source, sourceId)) }));
}

function overlappingGroups(solids: Manifold[]) {
  const sorted = solids.map(solid => ({ solid, box: solid.boundingBox(), volume: solid.volume() }))
    .sort((a, b) => a.box.min[0] - b.box.min[0]);
  const parent = sorted.map((_, i) => i);
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }

  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].box.min[0] < a.box.max[0]; j++) {
      const first = root(i), second = root(j);
      if (first === second) continue;
      const b = sorted[j];
      if ([1, 2].some(axis => Math.min(a.box.max[axis], b.box.max[axis]) <= Math.max(a.box.min[axis], b.box.min[axis]))) continue;
      const intersection = a.solid.intersect(b.solid);
      try {
        if (intersection.status() !== 'NoError') throw Error('MeshTinker could not check the overlap between these solids.');
        // Ignore numerical slivers from surfaces that only touch.
        if (intersection.volume() > Math.min(a.volume, b.volume) * 1e-9) parent[second] = first;
      } finally {
        intersection.delete();
      }
    }
  }

  const groups = new Map<number, Manifold[]>();
  sorted.forEach(({ solid }, i) => {
    const id = root(i);
    const group = groups.get(id);
    if (group) group.push(solid);
    else groups.set(id, [solid]);
  });
  return [...groups.values()];
}

async function restoreMaterials(source: MeshData, operation: Extract<Operation, { kind: 'restore' }>): Promise<Result> {
  const prepared = operation.prepared && (operation.prepared.appearance ? operation.prepared : transferAppearance(source, operation.prepared));
  const inspection = prepared ? undefined : await operate(source, { kind: 'inspect' });
  const diagnostics = inspection?.kind === 'inspect' ? inspection.diagnostics : undefined;
  try {
    const cut = operation.cut && await operate(prepared ?? source, { kind: 'cut', settings: operation.cut });
    return { kind: 'restore', prepared, diagnostics, cut: cut?.kind === 'cut' ? cut : undefined };
  } catch (issue) {
    return { kind: 'restore', prepared, diagnostics, issue: issue instanceof Error ? issue.message : String(issue) };
  }
}

export type InflationCache = { solver?: ReturnType<typeof createPressureSolver> };

export async function operate(input: MeshData, operation: Operation, onProgress?: (progress: InflationProgress) => void, onWork?: ReportWork, inflationCache?: InflationCache): Promise<Result> {
  if (operation.kind === 'restore') return restoreMaterials(input, operation);
  if (operation.kind === 'brickify') return { kind: 'brickify', layout: brickify(input, operation.settings, operation.materials) };
  const prepareProgress = (phase: number, label: string, fraction?: number, phaseFraction = fraction, attempt?: number) =>
    onWork?.({ label, phase, phases: 4, fraction, phaseFraction, attempt });
  if (operation.kind === 'auto-repair' || operation.kind === 'simplify') prepareProgress(1, 'Checking the original mesh');
  const module = await loadKernel();
  const owned: Manifold[] = [];
  const own = (model: Manifold) => { owned.push(model); return model; };
  function make({ positions, indices }: MeshData, sourceId?: number, sourceFaces?: ArrayLike<number>) {
    const provenance = sourceId === undefined ? {} : {
      runIndex: Uint32Array.of(0, indices.length),
      runOriginalID: Uint32Array.of(sourceId),
      faceID: sourceFaces ? Uint32Array.from(sourceFaces) : Uint32Array.from({ length: indices.length / 3 }, (_, face) => face),
    };
    try {
      return own(new module.Manifold(new module.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices, ...provenance })));
    } catch (issue) {
      // The binding throws for an invalid input mesh instead of returning a status.
      if (!(issue instanceof Error) || issue.name !== 'ManifoldError') throw issue;
      return undefined;
    }
  }
  const usable = (model: Manifold | undefined): model is Manifold =>
    !!model && model.status() === 'NoError' && !model.isEmpty() && model.volume() > 0;
  function inspect(mesh: MeshData, model = make(mesh)): Diagnostics {
    const isSolid = usable(model);
    return {
      triangles: mesh.indices.length / 3,
      ...edgeIssues(mesh),
      solids: isSolid ? model.decompose().map(part => { own(part); return part.volume(); }).filter(volume => volume > 0).length : null,
    };
  }
  const isSolid = (mesh: MeshData) => usable(make(mesh));
  const valid = (mesh: MeshData) => verifiedSolid(mesh, isSolid);

  async function paintReconstruction(source: MeshData, mesh: MeshData, materials: RepairMaterialSample[] | undefined, patches: RepairTexture[], progress?: (fraction: number) => void) {
    const id = Math.max(materials?.length ?? 0, ...patches.map(patch => patch.material + 1));
    const baked = await bakeRepairAtlas(source, mesh, materials, patches, id, progress);
    if (baked) patches.push(baked.texture);
    const donor = source.appearance;
    if (baked && donor?.attributes.normal) {
      const normalsOnly = { ...source, appearance: { materials: donor.materials, attributes: { normal: donor.attributes.normal } } };
      return { ...baked.mesh, appearance: { ...baked.mesh.appearance, attributes: { ...baked.mesh.appearance.attributes,
        normal: transferAppearance(normalsOnly, mesh).appearance!.attributes.normal } } };
    }
    const painted: MeshData = baked?.mesh ?? transferAppearance(source, mesh, undefined, false, progress);
    return painted.appearance?.attributes.normal ? painted : recalculateNormals(painted, 65);
  }

  async function reconstruct(input: MeshData, detail: number, shell: boolean, preserveShape = false, report?: (label: string) => void) {
    const box = bounds(input);
    const size = box.getSize(new Vector3());
    const physicalSpan = Math.max(size.x, size.y, size.z);
    if (!physicalSpan) return;
    // Imports can be millimetres or metres across. Work in a common frame so
    // welding and grid-saddle decisions do not depend on the printing scale.
    const span = 100;
    const center = box.getCenter(new Vector3()).toArray();
    const scale = span / physicalSpan;
    const source = { indices: input.indices, positions: input.positions.map((value, i) =>
      Math.round((value - center[i % 3]) * scale * 1e4) / 1e4) };
    const resolution = preserveShape ? Math.max(96, detail) : detail;
    function accepted(candidate: MeshData, method: 'wrap' | 'rebuild') {
      if (!valid(candidate)) return;
      const mesh = { indices: candidate.indices, positions: candidate.positions.map((v, i) => v / scale + center[i % 3]) };
      if (valid(mesh) && (!preserveShape || followsVisibleSurface(input, mesh, physicalSpan * 2 / resolution)))
        return { mesh, method };
    }
    if (!shell) {
      await MeshoptSimplifier.ready;
      if (MeshoptSimplifier.supported) {
        // Moving the lattice slightly can resolve a non-manifold grid saddle
        // without increasing the distance to the source surface.
        const resolutions = preserveShape ? [resolution, resolution + 1, resolution - 1] : [resolution];
        for (const cells of resolutions) for (const flags of [['Solve'] as const, [] as const]) {
          report?.('Rebuilding the damaged surface');
          const positions = MeshoptSimplifier.remesh(source.indices, source.positions, 3, cells, [...flags]);
          if (!positions.length) continue;
          const indices = Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
          const rebuilt = weld({ positions, indices });
          let model = make(rebuilt);
          if (!usable(model)) {
            // Dual contouring can emit coincident, oppositely wound facets at
            // a grid saddle. Deduplicating those faces can tear an open edge.
            const soup = new module.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices });
            soup.merge();
            try { model = own(new module.Manifold(soup)); }
            catch (error) { if (!(error instanceof Error) || error.name !== 'ManifoldError') throw error; }
          }
          if (!usable(model)) continue;
          const candidate = await simplifyRebuild(relaxReconstruction(readMesh(model)), span, valid);
          const result = accepted(candidate, 'rebuild');
          if (result) return result;
        }
      }
      try {
        const radius = preserveShape ? span * 1.5 / resolution : size.length() * scale / Math.max(12, Math.round(detail / 2.8));
        report?.('Wrapping the damaged surface');
        const wrapped = await alphaWrap(source, radius, radius / 40);
        if (wrapped) {
          const candidate = await simplifyRebuild(wrapped, span, valid);
          const result = accepted(candidate, 'wrap');
          if (result) return result;
        }
      } catch (error) {
        if (!(error instanceof Error)) throw error;
      }
    }
    // At some resolutions opposing grid cells meet at a point or an edge.
    // Try a slightly coarser fit before returning a failed reconstruction.
    for (const cells of new Set([resolution, Math.max(24, Math.round(resolution * 5 / 6))])) {
      report?.('Sampling the damaged surface');
      const field = voxelField(source, cells, shell, true);
      if (!field) continue;
      const model = own(module.Manifold.levelSet(field.sdf, field.bounds, field.unit));
      if (!usable(model)) continue;
      const candidate = await simplifyRebuild(readMesh(model), span, valid);
      const result = accepted(candidate, 'rebuild');
      if (result) return result;
    }
  }
  function advanceInflation(solver: ReturnType<typeof createPressureSolver>, target: number): Result {
    const result = solver.advance(target, onProgress, onWork);
    onWork?.({ label: 'Finishing preview' });
    const diagnostics = inspect(result.mesh);
    if (diagnostics.solids === null) throw Error('The inflation solver did not converge. Try a smaller volume change.');
    return { kind: 'mesh', mesh: shadeDeformation(result.rest, result.mesh.positions, 70), diagnostics,
      inflation: { volume: result.volume, limited: result.limited } };
  }
  try {
    if (operation.kind === 'inflate' && inflationCache?.solver)
      return advanceInflation(inflationCache.solver, operation.settings.volume);
    const tracksFaces = !!input.appearance && operation.kind !== 'inspect' && operation.kind !== 'normals' && operation.kind !== 'issues';
    const sourceId = tracksFaces && (operation.kind === 'cut' || operation.kind === 'repair' || operation.kind === 'solids' || operation.kind === 'merge') ? module.Manifold.reserveIDs(1) : undefined;
    // A rebuilt solid can have separate topological vertices at the same
    // coordinates. Keep its indices when Manifold already accepts them.
    const indexed = input.indices.length > input.positions.length / 3 ? make(input, sourceId) : undefined;
    const solid = usable(indexed) ? indexed : undefined;
    const sourceFaces: number[] | undefined = tracksFaces && !solid ? [] : undefined;
    let mesh = solid ? input : weld(input, sourceFaces);
    if (!mesh.indices.length) throw Error('This model has no usable triangles.');
    if (operation.kind === 'inspect') return { kind: 'inspect', diagnostics: inspect(mesh, solid) };
    if (operation.kind === 'normals')
      return { kind: 'mesh', mesh: recalculateNormals(input, operation.crease), diagnostics: inspect(mesh, solid) };
    if (operation.kind === 'auto-repair') {
      const { detail, materials } = operation;
      const painted = sourceFaces ? keepMeshFaces(input, mesh, sourceFaces.map((_, face) => face), sourceFaces) : mesh;
      const { mesh: original, patches } = bakeRepairTextures(painted, materials);
      const size = bounds(mesh).getSize(new Vector3());
      const span = Math.max(size.x, size.y, size.z);
      const printablePatch = (candidate: MeshData) => valid(weld(candidate)) && valid(candidate);
      const checks = {
        isSolid,
        patchFolds: (part: MeshData, regions: ReturnType<typeof selfIntersectionRegions>) =>
          patchPrintFolds(module, part, regions, span, make, (body, id) => readMesh(body, part, id, true), printablePatch),
        isInward: (mesh: MeshData) => {
          const model = make(mesh);
          return !!model && model.status() === 'NoError' && model.volume() < 0;
        },
      };
      const result = (mesh: MeshData, printRepair: PrintRepairMethod): Result => {
        prepareProgress(4, 'Checking the repaired solids');
        const diagnostics = inspect(mesh);
        prepareProgress(4, 'Checking the repaired solids', 1);
        return { kind: 'mesh', mesh, diagnostics, printRepair, repairTextures: patches.length ? patches : undefined };
      };
      async function mergeClosed(source: MeshData) {
        const model = make(source);
        if (!usable(model)) return;
        const { solids, unassigned } = solidRegions(model.decompose().map(own));
        if (unassigned) return;
        if (solids.length > 1) {
          try {
            const merged = await operate(source, { kind: 'merge' });
            if (merged.kind === 'mesh' && valid(merged.mesh)) return merged.mesh;
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            if (error.message !== 'No solids share volume.') return;
          }
        }
        if (verifiedSolid(source, () => true)) return source;
      }
      const closed = await mergeClosed(original);
      if (closed) return result(closed, 'local');

      prepareProgress(2, 'Grouping touching parts');
      const groups = printRepairGroups(original, fraction => prepareProgress(2, 'Grouping touching parts', fraction));
      const parts: MeshData[] = [];
      const repairing = (label: string, fraction?: number) => prepareProgress(3, label, fraction, parts.length / groups.length);
      let method: PrintRepairMethod = 'local';
      async function rebuildDamagedPart(part: MeshData) {
        const rebuilt = await reconstruct(part, detail, false, true, repairing);
        if (!rebuilt) return;
        if (isSolid(part)) {
          const donor = make(rebuilt.mesh);
          const hybrid = donor && spliceRebuiltRegions(module, part, donor, span, make,
            (body, id) => readMesh(body, part, id, true), selfIntersectionRegions(part), printablePatch);
          if (hybrid) return { mesh: hybrid, method: 'local' as const };
        }
        repairing('Transferring surface colours');
        return { mesh: await paintReconstruction(part, rebuilt.mesh, materials, patches,
          fraction => repairing('Transferring surface colours', fraction)), method: rebuilt.method };
      }
      async function repairGroup(group: ReturnType<typeof printRepairGroups>[number]) {
        repairing('Checking closed parts');
        const exact = await mergeClosed(group.mesh);
        if (exact) return exact;
        const repaired: MeshData[] = [];
        const patchStart = patches.length;
        let partMethod: PrintRepairMethod = 'local';
        for (const part of group.parts) {
          const fixed = await repairPart(part, checks, span, repairing);
          if (fixed) { repaired.push(fixed); continue; }
          if (group.parts.length === 1) break;
          const rebuilt = await rebuildDamagedPart(part);
          if (!rebuilt) break;
          repaired.push(rebuilt.mesh);
          if (rebuilt.method !== 'local') partMethod = rebuilt.method;
        }
        if (repaired.length === group.parts.length) {
          const joined = await mergeClosed(repaired.reduce(combineMeshParts));
          if (joined) {
            if (partMethod !== 'local') method = partMethod;
            return joined;
          }
        }
        patches.length = patchStart;
        const rebuilt = await rebuildDamagedPart(group.mesh);
        if (!rebuilt) return;
        if (rebuilt.method !== 'local') method = rebuilt.method;
        return rebuilt.mesh;
      }
      for (const group of groups) {
        const repaired = await repairGroup(group);
        if (!repaired) break;
        parts.push(repaired);
      }
      if (parts.length === groups.length) {
        prepareProgress(4, 'Checking the repaired solids');
        const assembled = parts.reduce(combineMeshParts);
        const joined = await mergeClosed(assembled);
        if (joined) return result(joined, method);
        // Rechecking independently repaired parts at the full model's scale can
        // reveal a grazing contact that passed the individual shell checks.
        if (parts.length > 1 && isSolid(assembled)) {
          const crossings = selfIntersectionRegions(assembled);
          if (crossings.length) {
            const local = await simplifyCrossingRegions(assembled, crossings, candidate => valid(weld(candidate)));
            if (local) return result(transferLocalRepair(assembled, local.indices), method);
            const patched = checks.patchFolds(assembled, crossings);
            if (patched) return result(patched, method);
          }
        }
      }
      throw Error('Automatic repair could not preserve the shape. Open Manual repair to inspect the mesh.');
    }
    if (operation.kind === 'papercraft' || operation.kind === 'knit') {
      let styled: MeshData;
      if (operation.kind === 'papercraft') {
        styled = await paperPanels(module, mesh, operation.settings.size, candidate => valid(weld(candidate)));
      } else {
        const settings = operation.settings;
        const fabric = knitSkin(module, mesh, settings);
        const span = Math.max(...bounds(mesh).getSize(new Vector3()).toArray());
        const target = Math.floor(fabric.indices.length / 27) * 3;
        const reduced = await simplifyWithLocks(fabric, target, span * settings.size / 100 * .022, candidate => valid(weld(candidate)));
        styled = weld(reduced?.candidate ?? fabric);
        if (!reduced && !valid(styled)) throw Error('Could not make a closed knit surface. Try a different stitch size.');
      }
      const painted = tinkerFinish(input, styled, operation.materials, operation.kind === 'papercraft' ? 'paper' : 'yarn');
      return { kind: 'mesh', ...painted, diagnostics: inspect(styled) };
    }
    if (operation.kind === 'melt') {
      const settings = operation.settings;
      // Warm the model in air first. The plate starts consuming height once
      // the wax has softened enough to flow, catching up by half melt.
      const warmup = Math.max(0, Math.min(1, (settings.amount - 25) / 25));
      const melt = settings.mode === 'overhangs'
        ? { ...settings, amount: settings.amount * warmup * warmup * (3 - 2 * warmup) }
        : settings;
      const platePhases = settings.fusePuddle === false ? surfaceMeltPhases : fusedMeltPhases;
      const phases: readonly MeltPhase[] = settings.mode !== 'overhangs' ? platePhases : !melt.amount
        ? ['Softening overhangs', 'Finishing preview'] : [...platePhases.slice(0, -1), 'Softening overhangs', 'Finishing preview'];
      let attempt = 1;
      const report = onWork && ((label: MeltPhase, fraction?: number) =>
        onWork({ label, fraction, phase: phases.indexOf(label) + 1, phases: phases.length, attempt }));
      report?.(phases[0]);
      const painted = sourceFaces ? keepMeshFaces(input, mesh, sourceFaces.map((_, face) => face), sourceFaces) : mesh;
      if (settings.amount > 0 && !melt.amount) {
        const closed = usable(solid ?? make(mesh));
        if (settings.fusePuddle !== false && !closed) throw Error('Repair the mesh in Prepare before fusing a puddle.');
        const wax = softenForMelt(painted, settings, closed ? candidate => valid(weld(candidate)) : undefined);
        report?.('Finishing preview');
        return { kind: 'mesh', mesh: recalculateNormals(wax, 65), diagnostics: inspect(wax) };
      }
      if (melt.fusePuddle !== false && melt.amount > 0) {
        let source = painted;
        const id = source.appearance ? module.Manifold.reserveIDs(1) : undefined;
        let body = make(source, id);
        if (!usable(body)) throw Error('Repair the mesh in Prepare before fusing a puddle.');
        const box = bounds(source);
        const line = box.min.y + (box.max.y - box.min.y) * melt.amount / 100;
        const color = source.appearance && operation.materials?.length ? puddleColor(source, line, operation.materials) : undefined;
        // Retry grazing contacts on a different lattice, then reconstruct the
        // continuous liquid and body together if their Boolean seam fails.
        for (const resolution of [160, 200, 192, undefined]) {
          const puddle = moltenPuddle(module, body, source, id, melt, color, resolution, report);
          report?.('Checking the melted mesh');
          const result = await printablePuddle(module, puddle, make, isSolid);
          if (result) {
            if (settings.mode === 'overhangs') report?.('Softening overhangs');
            const softened = softenForMelt(result, settings, candidate => valid(weld(candidate)));
            report?.('Finishing preview');
            return { kind: 'mesh', mesh: recalculateNormals(softened, 65), diagnostics: inspect(softened), repairTextures: color && [color.texture] };
          }
          if (resolution === 160 && hasSelfIntersections(source)) {
            const repaired = await resolvePuddleSeam(module, source, make, isSolid);
            const repairedSolid = repaired && make(repaired, id);
            if (repaired && usable(repairedSolid)) { source = repaired; body = repairedSolid; }
          }
          attempt++;
        }
        throw Error('Could not join the puddle cleanly. Try adjusting the melt amount or puddle spread.');
      }
      const surface = meltSurface(painted, melt, report);
      if (settings.mode === 'overhangs') report?.('Softening overhangs');
      const softened = softenForMelt(surface, settings);
      const melted = softened === surface ? surface : recalculateNormals(softened, 65);
      report?.('Finishing preview');
      const diagnostics = inspect(melted);
      if (diagnostics.solids === null && usable(solid ?? make(mesh)))
        throw Error('This melt folds the surface through itself. Reduce the melt amount or puddle spread.');
      return { kind: 'mesh', mesh: melted, diagnostics };
    }
    if (operation.kind === 'inflate') {
      onWork?.({ label: 'Preparing pressure solver' });
      if (!usable(solid ?? make(mesh))) throw Error('Prepare a closed mesh before inflating it.');
      const { settings } = operation;
      const rebuild = settings.rebuild && settings.volume !== 100;
      if (rebuild) {
        const field = voxelField(mesh, 32, false, true);
        if (!field) throw Error('Could not rebuild a closed simulation mesh.');
        const simulationMesh = own(module.Manifold.levelSet(field.sdf, field.bounds, field.unit));
        if (!usable(simulationMesh)) throw Error('Could not rebuild a closed simulation mesh.');
        mesh = readMesh(simulationMesh);
      }
      const restAppearance = rebuild ? transferAppearance(input, mesh).appearance :
        sourceFaces ? keepMeshFaces(input, mesh, sourceFaces.map((_, face) => face), sourceFaces).appearance : input.appearance;
      if (rebuild && settings.ground) {
        const dy = bounds(input).min.y - bounds(mesh).min.y;
        for (let i = 1; i < mesh.positions.length; i += 3) mesh.positions[i] += dy;
      }
      const prepared = { ...mesh, appearance: restAppearance };
      if (settings.volume === 100) return { kind: 'mesh', mesh: prepared.appearance?.attributes.normal ? prepared : recalculateNormals(prepared, 70), diagnostics: inspect(mesh),
        inflation: { volume: 100, limited: false } };
      const solver = createPressureSolver(prepared, settings);
      if (inflationCache) inflationCache.solver = solver;
      try { return advanceInflation(solver, settings.volume); }
      finally { if (!inflationCache) solver.dispose(); }
    }
    if (operation.kind === 'solids') {
      const model = solid ?? make(mesh, sourceId, sourceFaces);
      if (!usable(model)) throw Error('A closed mesh is required to inspect its solids.');
      return { kind: 'solids', solids: solidParts(model.decompose().map(own), input, sourceId) };
    }
    if (operation.kind === 'merge') {
      const model = solid ?? make(mesh, sourceId, sourceFaces);
      if (!usable(model)) throw Error('Close the mesh before merging its solids.');
      const shells = model.decompose().map(own);
      const { solids: regions, unassigned } = solidRegions(shells);
      if (unassigned) throw Error('Every shell needs to belong to a closed solid before merging.');
      // Reassemble the supplied boundaries by index, preserving cavities
      // and coincident surfaces between groups that have no volume overlap.
      function assemble(parts: Manifold[]) {
        if (parts.length === 1) return parts[0];
        const meshes = parts.map(part => part.getMesh());
        const positions = new Float32Array(meshes.reduce((count, part) => count + part.vertProperties.length, 0));
        const indices = new Uint32Array(meshes.reduce((count, part) => count + part.triVerts.length, 0));
        const faces = sourceId === undefined ? undefined : new Uint32Array(indices.length / 3);
        let pointOffset = 0, indexOffset = 0;
        for (const part of meshes) {
          positions.set(part.vertProperties, pointOffset);
          for (let i = 0; i < part.triVerts.length; i++) indices[indexOffset + i] = part.triVerts[i] + pointOffset / 3;
          faces?.set(part.faceID, indexOffset / 3);
          pointOffset += part.vertProperties.length;
          indexOffset += part.triVerts.length;
        }
        return make({ positions, indices }, sourceId, faces);
      }
      const solids = regions.map(({ boundaries }) => assemble(boundaries));
      const valid = solids.filter(usable);
      if (valid.length !== solids.length) throw Error('MeshTinker could not merge these solids.');
      const groups = overlappingGroups(valid);
      if (groups.length === valid.length) throw Error('No solids share volume.');
      const joined = groups.map(group => group.length === 1 ? group[0] : own(module.Manifold.union(group)));
      if (joined.some(part => !usable(part))) throw Error('MeshTinker could not merge these solids.');
      // Keep the remaining groups independent, including zero-volume contacts.
      const result = assemble(joined);
      if (!usable(result)) throw Error('MeshTinker could not merge these solids.');
      const output = readMesh(result, input, sourceId);
      const diagnostics = inspect(output, result);
      if (diagnostics.solids !== groups.length) throw Error('MeshTinker could not merge these solids.');
      return { kind: 'mesh', mesh: output, diagnostics };
    }
    if (operation.kind === 'issues' || operation.kind === 'orient' || operation.kind === 'fill-opening' || operation.kind === 'solidify') {
      function report(topology: MeshData): IssueReport {
        const issues = inspectMeshIssues(topology);
        const shell = issues.length ? undefined : make(topology);
        const inward = !!shell && shell.status() === 'NoError' && shell.volume() < 0 && shell.decompose().map(own).length === 1;
        return { issues, inward };
      }
      if (operation.kind === 'solidify') {
        const { shell, otherFaces } = solidifyMeshSheet(input, mesh, operation.issue, operation.thickness, sourceFaces);
        const tested = make(shell);
        if (!usable(tested) || edgeIssues(shell).open) throw Error('Solidifying did not produce a closed shell. Try a smaller thickness.');
        const shellBounds = bounds(shell);
        const joining: ReturnType<typeof keepMeshFaces>[] = [shell];
        const untouched: number[] = [];
        for (const faces of otherFaces) {
          if (operation.join) {
            const candidate = faceSubset(mesh, faces);
            const other = shellBounds.intersectsBox(bounds(candidate)) ? make(candidate) : undefined;
            if (usable(other) && own(tested.intersect(other)).volume() > 1e-8) {
              joining.push(keepMeshFaces(input, mesh, faces, sourceFaces));
              continue;
            }
          }
          for (const face of faces) untouched.push(face);
        }
        let modified: ReturnType<typeof keepMeshFaces> = shell;
        if (joining.length > 1) {
          const joinId = module.Manifold.reserveIDs(1);
          let faceOffset = 0;
          const parts = [];
          for (const part of joining) {
            const count = part.indices.length / 3;
            const solid = make(part, joinId, Array.from({ length: count }, (_, face) => faceOffset + face));
            if (!usable(solid)) throw Error('The sheet could not be joined to the overlapping solid.');
            parts.push(solid);
            faceOffset += count;
          }
          const joined = own(module.Manifold.union(parts));
          if (!usable(joined)) throw Error('The sheet could not be joined to the overlapping solid.');
          const geometry = readMesh(joined, joining.reduce(combineMeshParts), joinId);
          if (!geometry.appearance) throw Error('The sheet could not be joined to the overlapping solid.');
          modified = { ...geometry, appearance: geometry.appearance };
        }
        const repaired = untouched.length ?
          combineMeshParts(keepMeshFaces(input, mesh, untouched, sourceFaces), modified) : modified;
        return { kind: 'mesh', mesh: repaired, diagnostics: inspect(repaired), report: report(repaired) };
      }
      const initial = report(mesh);
      if (operation.kind === 'issues') return { kind: 'issues', report: {
        ...initial, issues: [...initial.issues, ...intersectionIssues(mesh)], intersectionsChecked: true,
      } };
      if (operation.kind === 'fill-opening') {
        const { mesh: repaired, patchOverlapsSolid } = fillMeshOpening(input, mesh, operation.issue,
          part => usable(make(part)), sourceFaces);
        const diagnostics = inspect(repaired);
        const before = edgeIssues(mesh);
        const edgeCount = initial.issues[operation.issue].segments.length / 6;
        if (diagnostics.open !== before.open - edgeCount || diagnostics.branching !== before.branching)
          throw Error('This opening could not be triangulated safely.');
        return { kind: 'mesh', mesh: repaired, diagnostics, report: report(repaired), patchOverlapsSolid };
      }
      const repaired = orientMeshFaces(input, mesh, sourceFaces, initial.inward);
      return { kind: 'mesh', mesh: repaired, diagnostics: inspect(repaired), report: report(repaired) };
    }
    if (operation.kind === 'repair' || operation.kind === 'repair-intersections') {
      const checkCrossings = operation.kind === 'repair-intersections';
      const shell = operation.kind === 'repair' && operation.shell;
      const model = solid ?? make(mesh, sourceId, sourceFaces);
      const finish = (mesh: MeshData, diagnostics: Diagnostics, method: IntersectionRepair): Extract<Result, { kind: 'mesh' }> => ({
        kind: 'mesh', mesh, diagnostics,
        ...(checkCrossings ? { report: { issues: [], inward: false, intersectionsChecked: true }, intersectionRepair: method } : {}),
      });
      if (checkCrossings) {
        const regions = selfIntersectionRegions(mesh);
        if (!regions.length) throw Error('No self-intersections found.');
        if (usable(model)) {
          const parts = model.decompose().map(own);
          if (parts.filter(part => part.volume() > 0).length > 1) {
            // Reuse the attribute-preserving Boolean for separate closed shells.
            let merged: Result | undefined;
            try { merged = await operate(input, { kind: 'merge' }); }
            catch (issue) { if (!(issue instanceof Error)) throw issue; }
            if (merged?.kind === 'mesh' && !hasSelfIntersections(merged.mesh))
              return finish(merged.mesh, merged.diagnostics, 'merge');
          } else {
            const local = await simplifyCrossingRegions(mesh, regions, candidate => {
              const diagnostics = inspect(candidate);
              return diagnostics.solids === 1 && !diagnostics.open && !diagnostics.branching;
            });
            if (local) {
              const source = mesh === input ? input : keepMeshFaces(input, mesh,
                Array.from({ length: mesh.indices.length / 3 }, (_, face) => face), sourceFaces);
              const painted = transferLocalRepair(source, local.indices);
              return finish({ ...local.candidate, appearance: painted.appearance }, inspect(local.candidate), 'local');
            }
          }
        }
      }
      if (!shell && usable(model)) {
        const parts = model.decompose().map(own);
        // Joining intersecting closed shells can preserve their exact surfaces.
        if (parts.length > 1 && parts.every(part => part.volume() > 0)) {
          const union = own(module.Manifold.union(parts));
          if (usable(union)) {
            const joined = readMesh(union);
            const diagnostics = inspect(joined, union);
            if (diagnostics.solids === 1 && !hasSelfIntersections(joined))
              return finish(readMesh(union, input, sourceId), diagnostics, 'merge');
          }
        }
      }
      const painted = operation.kind === 'repair' && operation.materials && sourceFaces ?
        keepMeshFaces(input, mesh, sourceFaces.map((_, face) => face), sourceFaces) : mesh;
      const { mesh: rebuildSource, patches } = bakeRepairTextures(painted, operation.kind === 'repair' ? operation.materials : undefined);
      const rebuilt = await reconstruct(rebuildSource, operation.detail, shell);
      if (rebuilt) {
        const mesh = await paintReconstruction(patches.length ? rebuildSource : input, rebuilt.mesh,
          operation.kind === 'repair' ? operation.materials : undefined, patches);
        return { ...finish(mesh, inspect(mesh), 'rebuild'), repairTextures: patches.length ? patches : undefined };
      }
      if (checkCrossings) throw Error('Could not repair all self-intersections. Try a different repair detail.');
      if (shell) throw Error('Surface wrapping did not produce a closed, intersection-free mesh. Try a lower detail.');
      throw Error('Rebuilding did not produce a closed solid. Try a different detail setting or wrap open surfaces.');
    }
    if (operation.kind === 'simplify') {
      await MeshoptSimplifier.ready;
      const count = Math.max(12, Math.floor(mesh.indices.length * operation.percent / 300) * 3);
      const checking = (candidate: MeshData) => {
        prepareProgress(4, 'Checking the simplified mesh');
        const diagnostics = inspect(candidate);
        prepareProgress(4, 'Checking the simplified mesh', 1);
        return diagnostics;
      };
      const painting = (fraction: number) => prepareProgress(3, 'Transferring surface colours', fraction);
      if (count < mesh.indices.length) {
        const before = inspect(mesh, solid);
        if (before.solids && !before.open && !before.branching) {
          const clean = !hasSelfIntersections(mesh);
          const accepts = (candidate: MeshData) => {
            const after = inspect(candidate);
            return !after.open && !after.branching && after.solids === before.solids && (!clean || !hasSelfIntersections(candidate));
          };
          const parents: number[] = [];
          const packed = weld(mesh, parents);
          let source = sourceFaces ? keepMeshFaces(input, mesh, sourceFaces.map((_, face) => face), sourceFaces) : mesh;
          // Use the same topology an STL reader sees when it is also a valid
          // solid. Keep distinct indexed vertices when welding would tear it.
          if (packed.positions.length !== mesh.positions.length && accepts(packed))
            source = keepMeshFaces(source, packed, parents.map((_, face) => face), parents);
          const reduced = await simplifyWithLocks(source, count, operation.error, accepts,
            (label, pass, fraction) => prepareProgress(2, label, fraction, 0, pass));
          if (!reduced || reduced.indices.length >= mesh.indices.length)
            throw Error('No safe reduction was found at these settings.');
          prepareProgress(3, 'Transferring surface colours');
          const { appearance } = transferLocalRepair(source, reduced.indices, painting);
          return { kind: 'mesh', mesh: { ...reduced.candidate, appearance }, diagnostics: checking(reduced.candidate) };
        }
        prepareProgress(2, 'Reducing triangles');
        const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, count, operation.error, ['LockBorder', 'ErrorAbsolute']);
        const reduced = compact({ positions: mesh.positions, indices });
        if (before.solids && !usable(make(reduced))) throw Error('No safe reduction was found at these settings.');
        prepareProgress(3, 'Transferring surface colours');
        return { kind: 'mesh', mesh: transferAppearance(input, reduced, undefined, false, painting), diagnostics: checking(reduced) };
      }
      return { kind: 'mesh', mesh: solid ? mesh : transferAppearance(input, mesh, sourceFaces), diagnostics: checking(mesh) };
    }
    if (operation.kind === 'subdivide') {
      const settings = operation.settings ?? defaultSubdivision;
      const wasClosed = !!solid || usable(make(mesh));
      const { mesh: refined, smoothingLimited } = subdivide(mesh, settings, wasClosed);
      const diagnostics = inspect(refined);
      if (diagnostics.solids === null && wasClosed)
        throw Error('Subdivision would open the solid. Try a lower smoothing strength.');
      const appearance = input.appearance && subdivideAppearance(input.appearance, mesh.indices.length / 3, sourceFaces);
      return { kind: 'mesh', mesh: recalculateNormals({ ...refined, appearance }, settings.crease), diagnostics, smoothingLimited };
    }
    if (operation.kind !== 'cut')
      return { kind: 'mesh', mesh: solid ? mesh : transferAppearance(input, mesh, sourceFaces), diagnostics: inspect(mesh, solid) };

    const { settings } = operation;
    const { normal, across, up } = cutFrame(settings);
    const source = solid ?? make(mesh, sourceId, sourceFaces);
    if (!usable(source)) throw Error('Use Repair for printing in Prepare before cutting.');
    const [upper, lower] = source.splitByPlane(normal.toArray(), settings.offset).map(own);
    if (!usable(upper) || !usable(lower)) throw Error('Move the plane so it cuts through the model.');
    let a = upper, b = lower;
    if (settings.pin) {
      const point = across.multiplyScalar(settings.across).addScaledVector(up, settings.up).addScaledVector(normal, settings.offset);
      const radius = settings.diameter / 2;
      const floor = Math.max(0.6, settings.clearance);
      const pocketRadius = radius + settings.clearance;
      function cylinder(r: number, start: number, height: number) {
        const upright = own(module.Manifold.cylinder(height, r, r, 40));
        const rotation = new Matrix4().lookAt(normal, new Vector3(), up);
        rotation.setPosition(point.clone().addScaledVector(normal, start));
        return own(upright.transform(rotation.toArray() as Mat4));
      }
      function fits(part: Manifold, support: Manifold) {
        return own(part.intersect(support)).volume() >= support.volume() * .999;
      }
      const embed = Math.min(settings.depth, 2);
      const pin = cylinder(radius, -embed, embed + settings.depth);
      const socket = cylinder(pocketRadius, -0.02, settings.depth + settings.clearance + 0.02);
      const pinSupport = cylinder(radius + floor, -embed - floor, embed + floor);
      const socketSupport = cylinder(pocketRadius + floor, 0, settings.depth + settings.clearance + floor);
      if (!fits(lower, pinSupport) || !fits(upper, socketSupport)) {
        // Test the actual connector volumes separately from their required surrounding material.
        const pinHasMaterial = own(lower.intersect(pin)).volume() > 1e-6;
        const socketHasMaterial = own(upper.intersect(socket)).volume() > 1e-6;
        if (!pinHasMaterial && !socketHasMaterial)
          throw Error('There is no material here for either the pin or the socket. Move the connector onto the cut surface.');
        if (!pinHasMaterial)
          throw Error('The pin has no material to attach to. Move the connector onto the cut surface.');
        if (!socketHasMaterial)
          throw Error('There is no material to cut a socket here. Move the connector onto the cut surface.');
        throw Error('The connector would leave too little material around the pin or socket. Move it or reduce its diameter or depth.');
      }
      b = own(lower.add(pin));
      a = own(upper.subtract(socket));
      if (!usable(a) || !usable(b)) throw Error('The connector could not be added at this position.');
    }
    return { kind: 'cut', parts: [readMesh(a, input, sourceId), readMesh(b, input, sourceId)], normal: normal.toArray() };
  } finally {
    owned.reverse().forEach(model => model.delete());
  }
}
