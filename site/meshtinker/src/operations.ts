import initManifold, { type Manifold, type Mat4, type Vec3 } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4, Vector3 } from 'three';
import { bounds, compact, cutFrame, edgeIssues, weld, type CutSettings, type MeshData } from './mesh';
import { transferAppearance, transferLocalRepair } from './transfer-appearance';
import { hasSelfIntersections, intersectionIssues, selfIntersectionRegions, simplifyCrossingRegions } from './mesh-intersections';
import { recalculateNormals } from './recalculate-normals';
import { combineMeshParts, faceSubset, fillMeshOpening, inspectMeshIssues, keepMeshFaces,
  orientMeshFaces, solidifyMeshSheet, type MeshIssue } from './mesh-inspection';
import { defaultSubdivision, subdivide, subdivideAppearance, type SubdivisionSettings } from './subdivision';
import { voxelField } from './voxel';
import { inflateSurface, type InflationSettings, type InflationStep } from './inflation';
import { brickify, type BrickLayout, type BrickMaterialSample, type BrickSettings } from './brickify';

export type Operation = { kind: 'inspect' } |
  { kind: 'solids' } |
  { kind: 'merge' } |
  { kind: 'issues' } |
  { kind: 'orient' } |
  { kind: 'fill-opening'; issue: number } |
  { kind: 'solidify'; issue: number; thickness: number; join: boolean } |
  { kind: 'repair'; detail: number; shell: boolean } |
  { kind: 'repair-intersections'; detail: number } |
  { kind: 'simplify'; percent: number; error: number } |
  { kind: 'subdivide'; settings?: SubdivisionSettings } |
  { kind: 'normals'; crease: number } |
  { kind: 'inflate'; settings: InflationSettings } |
  { kind: 'brickify'; settings: BrickSettings; materials: BrickMaterialSample[] } |
  { kind: 'cut'; settings: CutSettings } |
  { kind: 'restore'; prepared?: MeshData; cut?: CutSettings };

export type InflationProgress = InflationStep & { topology?: Pick<MeshData, 'indices' | 'appearance'> };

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
  { kind: 'mesh'; mesh: MeshData; diagnostics: Diagnostics; report?: IssueReport; patchOverlapsSolid?: boolean; smoothingLimited?: boolean; intersectionRepair?: IntersectionRepair; inflation?: { volume: number; limited: boolean } } |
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

function readMesh(model: Manifold, source?: MeshData, sourceId?: number): MeshData {
  const { vertProperties, triVerts, faceID, runIndex, runOriginalID } = model.getMesh();
  const mesh = { positions: vertProperties, indices: triVerts };
  if (!source?.appearance || sourceId === undefined) return mesh;
  const parents = new Int32Array(triVerts.length / 3).fill(-1);
  runOriginalID.forEach((id, run) => {
    if (id !== sourceId) return;
    const start = runIndex[run] / 3, end = runIndex[run + 1] / 3;
    parents.set(faceID.subarray(start, end), start);
  });
  return transferAppearance(source, mesh, parents);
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

export async function operate(input: MeshData, operation: Operation, onProgress?: (progress: InflationProgress) => void): Promise<Result> {
  if (operation.kind === 'restore') return restoreMaterials(input, operation);
  if (operation.kind === 'brickify') return { kind: 'brickify', layout: brickify(input, operation.settings, operation.materials) };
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
  try {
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
    if (operation.kind === 'inflate') {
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
      let topology: InflationProgress['topology'] = { indices: mesh.indices, appearance: restAppearance };
      const result = inflateSurface(mesh, settings, onProgress && (frame => {
        onProgress(topology ? { ...frame, topology } : frame);
        topology = undefined;
      }));
      const diagnostics = inspect(result.mesh);
      if (diagnostics.solids === null) throw Error('The inflation solver did not converge. Try a smaller volume change.');
      const textured = { ...result.mesh, appearance: restAppearance };
      return { kind: 'mesh', mesh: recalculateNormals(textured, 70), diagnostics,
        inflation: { volume: result.volume, limited: result.limited } };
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
      const finish = (mesh: MeshData, diagnostics: Diagnostics, method: IntersectionRepair): Result => ({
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
            if (diagnostics.solids === 1 && (!checkCrossings || !hasSelfIntersections(joined)))
              return finish(readMesh(union, input, sourceId), diagnostics, 'merge');
          }
        }
      }
      if (!shell) {
        await MeshoptSimplifier.ready;
        if (!MeshoptSimplifier.supported) throw Error('Mesh rebuilding is unavailable in this browser.');
        for (const flags of [['Solve'] as const, [] as const]) {
          const positions = MeshoptSimplifier.remesh(mesh.indices, mesh.positions, 3, operation.detail, [...flags]);
          if (!positions.length) continue;
          const rebuilt = weld({ positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) });
          const solid = make(rebuilt);
          if (usable(solid)) {
            const result = readMesh(solid);
            const diagnostics = inspect(result, solid);
            if (diagnostics.solids === 1 && (!checkCrossings || !hasSelfIntersections(result)))
              return finish(transferAppearance(input, result), diagnostics, 'rebuild');
          }
        }
      }
      const field = voxelField(mesh, operation.detail, shell);
      if (field) {
        const solid = own(module.Manifold.levelSet(field.sdf, field.bounds, field.unit * .85));
        if (usable(solid)) {
          mesh = readMesh(solid);
          if (!checkCrossings || !hasSelfIntersections(mesh))
            return finish(transferAppearance(input, mesh), inspect(mesh, solid), 'rebuild');
        }
      }
      if (checkCrossings) throw Error('Could not repair all self-intersections. Try a different repair detail.');
      throw Error('Rebuilding did not produce a closed solid. Try a different detail setting or wrap open surfaces.');
    }
    if (operation.kind === 'simplify') {
      await MeshoptSimplifier.ready;
      const count = Math.max(12, Math.floor(mesh.indices.length * operation.percent / 300) * 3);
      if (count < mesh.indices.length) {
        const wasClosed = !!solid || usable(make(mesh));
        const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, count, operation.error, ['LockBorder', 'ErrorAbsolute']);
        const reduced = compact({ positions: mesh.positions, indices });
        if (wasClosed && !usable(make(reduced))) throw Error('Simplification would open the solid. Increase the target triangle percentage.');
        return { kind: 'mesh', mesh: transferAppearance(input, reduced), diagnostics: inspect(reduced) };
      }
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
    if (!usable(source)) throw Error('Rebuild a closed solid in Prepare before cutting.');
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
