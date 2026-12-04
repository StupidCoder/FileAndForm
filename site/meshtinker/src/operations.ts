import initManifold, { type Manifold, type Mat4 } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4, Vector3 } from 'three';
import { compact, cutFrame, edgeIssues, subdivide, weld, type CutSettings, type MeshData } from './mesh';
import { voxelField } from './voxel';

export type Operation = { kind: 'inspect' } |
  { kind: 'repair'; detail: number; shell: boolean } |
  { kind: 'simplify'; percent: number; error: number } |
  { kind: 'subdivide' } |
  { kind: 'cut'; settings: CutSettings };

export type Diagnostics = { triangles: number; open: number; branching: number; solids: number | null };
export type Result =
  { kind: 'inspect'; diagnostics: Diagnostics } |
  { kind: 'mesh'; mesh: MeshData; diagnostics: Diagnostics } |
  { kind: 'cut'; parts: [MeshData, MeshData]; normal: [number, number, number] };

let kernel: ReturnType<typeof initManifold> | undefined;
function loadKernel() {
  kernel ??= initManifold(import.meta.env.SSR ? undefined : { locateFile: () => wasmUrl }).then(module => {
    module.setup();
    return module;
  });
  return kernel;
}

function readMesh(model: Manifold): MeshData {
  const { vertProperties, triVerts } = model.getMesh();
  return { positions: vertProperties, indices: triVerts };
}

export async function operate(input: MeshData, operation: Operation): Promise<Result> {
  const module = await loadKernel();
  const owned: Manifold[] = [];
  const own = (model: Manifold) => { owned.push(model); return model; };
  function make({ positions, indices }: MeshData) {
    try {
      return own(new module.Manifold(new module.Mesh({ numProp: 3, vertProperties: positions, triVerts: indices })));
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
    let mesh = weld(input);
    if (!mesh.indices.length) throw Error('This model has no usable triangles.');
    if (operation.kind === 'inspect') return { kind: 'inspect', diagnostics: inspect(mesh) };
    if (operation.kind === 'repair') {
      const model = make(mesh);
      if (!operation.shell && usable(model)) {
        const parts = model.decompose().map(own);
        // Joining intersecting closed shells can preserve their exact surfaces.
        if (parts.length > 1 && parts.every(part => part.volume() > 0)) {
          const union = own(module.Manifold.union(parts));
          if (usable(union)) {
            const joined = readMesh(union);
            const diagnostics = inspect(joined, union);
            if (diagnostics.solids === 1) return { kind: 'mesh', mesh: joined, diagnostics };
          }
        }
      }
      if (!operation.shell) {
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
            if (diagnostics.solids === 1)
              return { kind: 'mesh', mesh: result, diagnostics };
          }
        }
      }
      const field = voxelField(mesh, operation.detail, operation.shell);
      if (field) {
        const solid = own(module.Manifold.levelSet(field.sdf, field.bounds, field.unit * .85));
        if (usable(solid)) {
          mesh = readMesh(solid);
          return { kind: 'mesh', mesh, diagnostics: inspect(mesh, solid) };
        }
      }
      throw Error('Rebuilding did not produce a closed solid. Try a different detail setting or wrap open surfaces.');
    }
    if (operation.kind === 'simplify') {
      await MeshoptSimplifier.ready;
      const count = Math.max(12, Math.floor(mesh.indices.length * operation.percent / 300) * 3);
      if (count < mesh.indices.length) {
        const wasClosed = usable(make(mesh));
        const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, count, operation.error, ['LockBorder', 'ErrorAbsolute']);
        const reduced = compact({ positions: mesh.positions, indices });
        if (wasClosed && !usable(make(reduced))) throw Error('Simplification would open the solid. Increase the target triangle percentage.');
        mesh = reduced;
      }
    }
    if (operation.kind === 'subdivide') mesh = subdivide(mesh);
    if (operation.kind !== 'cut') return { kind: 'mesh', mesh, diagnostics: inspect(mesh) };

    const { settings } = operation;
    const { normal, across, up } = cutFrame(settings);
    const source = make(mesh);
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
      const pinSupport = cylinder(radius + floor, -embed - floor, embed + floor);
      const socketSupport = cylinder(pocketRadius + floor, 0, settings.depth + settings.clearance + floor);
      if (!fits(lower, pinSupport) || !fits(upper, socketSupport))
        throw Error('The connector would break through a wall. Move it or reduce its diameter or depth.');
      b = own(lower.add(cylinder(radius, -embed, embed + settings.depth)));
      a = own(upper.subtract(cylinder(pocketRadius, -0.02, settings.depth + settings.clearance + 0.02)));
      if (!usable(a) || !usable(b)) throw Error('The connector could not be added at this position.');
    }
    return { kind: 'cut', parts: [readMesh(a), readMesh(b)], normal: normal.toArray() };
  } finally {
    owned.reverse().forEach(model => model.delete());
  }
}
