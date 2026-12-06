import type { WorkProgress } from './mesh-progress';
import { describe, expect, it } from 'vitest';
import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, MeshStandardMaterial, OctahedronGeometry, Shape, SphereGeometry, Triangle, Ray, Vector2, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bounds, edgeIssues, fromGeometry, weld, type MeshData } from './mesh';
import { operate, type InflationCache, type InflationProgress } from './operations';
import { defaultInflation } from './inflation';
import { meltSurface, softenForMelt } from './melt';
import { hasSelfIntersections } from './mesh-intersections';
import { inflationCollisions } from './inflation-collisions';
import { refineCrossingFaces } from './refine-crossings';
import { subdivide } from './subdivision';
import { animatedSurfaceGeometry, materialGeometry, surfaceAppearance } from './surface-geometry';
import { transferAppearance } from './transfer-appearance';

const cube = fromGeometry(new BoxGeometry(50, 40, 30));
const settings = { yaw: 25, tilt: 32, offset: 2, pin: true, diameter: 5, depth: 4, clearance: .2, across: 1, up: -1 };

function thinSlottedPlate(halfGap: number, thickness: number) {
  const outline = new Shape();
  outline.moveTo(-5, -5).lineTo(5, -5).lineTo(5, 5).lineTo(halfGap, 5).lineTo(halfGap, -3)
    .lineTo(-halfGap, -3).lineTo(-halfGap, 5).lineTo(-5, 5).closePath();
  return fromGeometry(new ExtrudeGeometry(outline, { depth: thickness, bevelEnabled: false }));
}

describe('MeshTinker geometry', () => {
  it('retains authored smooth shading through print repair and inflation', async () => {
    const geometry = new OctahedronGeometry(1);
    geometry.setAttribute('normal', geometry.getAttribute('position').clone());
    const source = fromGeometry(geometry);
    source.appearance = surfaceAppearance(geometry, source.indices);
    const repaired = await operate(source, { kind: 'auto-repair', detail: 96 });
    if (repaired.kind !== 'mesh') throw Error('Expected repaired solid');
    expect(repaired.mesh.appearance!.attributes.normal.array).toEqual(source.appearance.attributes.normal.array);
    for (const volume of [100, 200]) {
      const result = await operate(repaired.mesh, { kind: 'inflate', settings: { ...defaultInflation, volume, adaptive: false } });
      if (result.kind !== 'mesh') throw Error('Expected inflated solid');
      const normals = result.mesh.appearance!.attributes.normal.array;
      const byVertex = new Map<number, Vector3>();
      result.mesh.indices.forEach((v, corner) => {
        const n = new Vector3().fromArray(normals, corner * 3);
        if (byVertex.has(v)) expect(n.distanceTo(byVertex.get(v)!)).toBeLessThan(1e-5);
        byVertex.set(v, n);
        expect(n.length()).toBeCloseTo(1);
      });
    }
  });

  it('keeps hard edges and matches live shading to the applied surface after adaptive inflation', async () => {
    const geometry = new BoxGeometry(10, 10, 10);
    const source = fromGeometry(geometry);
    source.appearance = surfaceAppearance(geometry, source.indices);
    let rest: MeshData | undefined;
    const result = await operate(source, { kind: 'inflate', settings: { ...defaultInflation, volume: 400, adaptive: true } },
      frame => { if (frame.topology) rest = frame.topology; });
    if (!rest || result.kind !== 'mesh') throw Error('Expected refined inflation preview');
    expect(rest.indices.length).toBeGreaterThan(source.indices.length);
    const shared = result.mesh.indices[0];
    const normals = result.mesh.appearance!.attributes.normal.array;
    const first = new Vector3().fromArray(normals);
    expect(result.mesh.indices.some((v, i) => v === shared && new Vector3().fromArray(normals, i * 3).dot(first) < .9)).toBe(true);
    const material = new MeshStandardMaterial();
    const materials = geometry.groups.map(() => material);
    const live = animatedSurfaceGeometry(rest, materials, material);
    live.update(result.mesh.positions);
    const applied = materialGeometry(result.mesh, materials, material);
    expect(live.geometry.getAttribute('normal').array).toEqual(applied.geometry.getAttribute('normal').array);
    applied.geometry.dispose();
    live.geometry.dispose();
    geometry.dispose();
    material.dispose();
  });

  it('recalculates shading across shallow enough edges without changing the mesh or its UVs', async () => {
    const uv = { itemSize: 2, array: new Float32Array(18) };
    const source = {
      positions: Float32Array.of(
        0, 0, 0, 1, 0, 0, 0, 1, 0,
        1, 0, 0, 0, 0, 0, 0, 0, 1,
        0, 0, 0, 0, -1, 0, 0, 0, -1,
      ),
      indices: Uint32Array.of(0, 1, 2, 3, 4, 5, 6, 7, 8),
      appearance: { materials: Int32Array.of(0, 0, 0), attributes: { uv } },
    };
    const hard = await operate(source, { kind: 'normals', crease: 60 });
    const smooth = await operate(source, { kind: 'normals', crease: 120 });
    if (hard.kind !== 'mesh' || smooth.kind !== 'mesh') throw Error('Expected recalculated normals');
    const hardNormals = hard.mesh.appearance!.attributes.normal.array;
    expect(Array.from(hardNormals.slice(0, 3))).toEqual([0, 0, 1]);
    expect(Array.from(hardNormals.slice(12, 15))).toEqual([0, 1, 0]);

    const normals = smooth.mesh.appearance!.attributes.normal.array;
    expect(normals[1]).toBeCloseTo(Math.SQRT1_2);
    expect(normals[2]).toBeCloseTo(Math.SQRT1_2);
    expect(normals.slice(0, 3)).toEqual(normals.slice(12, 15));
    // The third triangle only touches at a point and retains its own normal.
    expect(Array.from(normals.slice(18, 21))).toEqual([1, 0, 0]);
    expect(smooth.mesh.positions).toBe(source.positions);
    expect(smooth.mesh.indices).toBe(source.indices);
    expect(smooth.mesh.appearance!.attributes.uv).toBe(uv);
  });

  it('melts a textured low-poly box into a closed, grounded pool and retains its UV seams', async () => {
    const geometry = new BoxGeometry(50, 40, 30);
    const input = fromGeometry(geometry);
    input.appearance = surfaceAppearance(geometry, input.indices);
    const original = bounds(input);
    for (const spread of [0, 100]) {
      const result = await operate(input, { kind: 'melt', settings: { amount: 100, spread, fusePuddle: false } });
      if (result.kind !== 'mesh') throw Error('Expected melted geometry');
      expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
      const box = bounds(result.mesh);
      expect(box.min.y).toBe(original.min.y);
      expect(box.max.y - box.min.y).toBeLessThan(12);
      if (spread) expect(box.max.x - box.min.x).toBeGreaterThan(90);
      else expect(box.max.x - box.min.x).toBeCloseTo(50);
      expect(result.diagnostics.triangles).toBeGreaterThan(12);
      const appearance = result.mesh.appearance!;
      expect(new Set(appearance.materials)).toEqual(new Set(input.appearance.materials));
      expect(appearance.attributes.uv.array.length).toBe(result.mesh.indices.length * 2);
      for (let face = 0; face < 6; face++) {
        const coords = appearance.attributes.uv.array.slice(face * appearance.attributes.uv.array.length / 6,
          (face + 1) * appearance.attributes.uv.array.length / 6);
        expect(Math.min(...coords)).toBe(0);
        expect(Math.max(...coords)).toBe(1);
      }
    }
    expect(bounds(input)).toEqual(original);
  });

  it('pools around each foot and lowers a raised foot rigidly until it touches the plate', () => {
    const feet = [-16, 16].map(x => new CylinderGeometry(2, 2, 20, 32).translate(x, 10, 0));
    const lifted = new CylinderGeometry(2, 2, 10, 32).translate(0, 14, 14);
    const rest = weld(fromGeometry(mergeGeometries([...feet, lifted])));
    const melt = (amount: number) => meltSurface(rest, { amount, spread: 60 }).positions;
    const early = melt(34), later = melt(65);
    const source = new Vector3(), result = new Vector3();
    const radii: number[] = [];
    let touched = false;
    for (let i = 0; i < rest.positions.length; i += 3) {
      source.fromArray(rest.positions, i);
      result.fromArray(early, i);
      if (source.y >= 9) {
        expect(result.x).toBe(source.x);
        expect(result.z).toBe(source.z);
        expect(result.y).toBeCloseTo(source.y - .92 * .34 * 20, 4);
      }
      if (source.y === 0) {
        const center = source.x < 0 ? -16 : 16;
        if (Math.hypot(source.x - center, source.z) > 1)
          radii.push(Math.hypot(result.x - center, result.z));
        expect(result.y).toBe(0);
      }
      if (source.y === 9 && later[i + 1] < .01) touched = true;
    }
    expect(Math.min(...radii)).toBeGreaterThan(2.5);
    expect(Math.max(...radii) / Math.min(...radii)).toBeLessThan(1.15);
    expect(touched).toBe(true);
  });

  it('bends an airborne overhang before it reaches the puddle', async () => {
    const profile = new Shape();
    profile.moveTo(-2, 0).lineTo(2, 0).lineTo(2, 12).lineTo(14, 12).lineTo(14, 15).lineTo(-2, 15).closePath();
    const geometry = new ExtrudeGeometry(profile, { depth: 4, bevelEnabled: false });
    const input = weld(fromGeometry(geometry));
    const settings = { mode: 'overhangs', amount: 25, spread: 60 } as const;
    expect(softenForMelt(input, { ...settings, mode: 'plate' })).toBe(input);
    const sagged = softenForMelt(input, settings);
    let tip = Infinity, root = Infinity;
    for (let i = 0; i < sagged.positions.length; i += 3) {
      const [x, y] = sagged.positions.subarray(i, i + 2);
      if (x === 14) tip = Math.min(tip, y);
      if (x === 2 && y > 9) root = Math.min(root, Math.abs(12 - y));
    }
    expect(tip).toBeGreaterThan(4);
    expect(12 - tip).toBeGreaterThan(.8);
    expect(12 - tip).toBeGreaterThan(root + .5);
    expect(bounds(sagged).min.y).toBe(0);
    for (const fusePuddle of [true, false]) {
      const result = await operate(input, { kind: 'melt', settings: { ...settings, amount: 50, fusePuddle } });
      if (result.kind !== 'mesh') throw Error('Expected the melted overhang');
      expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
      expect(hasSelfIntersections(result.mesh)).toBe(false);
    }
    geometry.dispose();
  });

  it('fuses submerged pieces into a level, watertight puddle and preserves a raised part', async () => {
    const feet = [-3, 3].map((x, i) => new CylinderGeometry(2, 2, 4 + 4 * i, 32).translate(x, 2 + 2 * i, 0));
    const raised = new BoxGeometry(2, 2, 2).translate(20, 19, 0);
    const geometry = mergeGeometries([...feet, raised]);
    const input = fromGeometry(geometry);
    input.appearance = surfaceAppearance(geometry, input.indices);
    const result = await operate(input, { kind: 'melt', settings: { amount: 65, spread: 100 },
      materials: [{ color: [.5, .2, .1], vertexColors: false }] });
    if (result.kind !== 'mesh') throw Error('Expected molten geometry');
    expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 2 });
    expect(hasSelfIntersections(result.mesh)).toBe(false);
    expect(bounds(result.mesh).max.y).toBeCloseTo(7);
    expect(result.repairTextures?.[0].wax).toBe(true);
    expect(new Set(result.mesh.appearance!.materials)).toEqual(new Set([0, 1]));
    const hit = new Vector3(), triangle = new Triangle();
    for (const x of [-3, 0, 3]) {
      const ray = new Ray(new Vector3(x, 20, .123), new Vector3(0, -1, 0));
      const heights: number[] = [];
      for (let i = 0; i < result.mesh.indices.length; i += 3) {
        const { indices, positions } = result.mesh;
        triangle.a.fromArray(positions, indices[i] * 3);
        triangle.b.fromArray(positions, indices[i + 1] * 3);
        triangle.c.fromArray(positions, indices[i + 2] * 3);
        if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) heights.push(hit.y);
      }
      // A single solid interval, including in the former air gap.
      expect(heights).toHaveLength(2);
      expect(Math.min(...heights)).toBeCloseTo(0, 4);
      expect(Math.max(...heights)).toBeCloseTo(.7, 2);
    }
  });

  it('rolls the puddle rim, flares the surviving body and fades its colour through the join', async () => {
    const cylinder = new CylinderGeometry(10, 10, 40, 48, 16).translate(0, 20, 0);
    const input = fromGeometry(cylinder);
    input.appearance = surfaceAppearance(cylinder, input.indices);
    input.appearance.materials.forEach((_, face, materials) => {
      const corners = input.indices.subarray(face * 3, face * 3 + 3);
      materials[face] = corners.every(id => input.positions[3 * id + 1] >= 20) ? 1 : 0;
    });
    const work: WorkProgress[] = [];
    const result = await operate(input, { kind: 'melt', settings: { amount: 50, spread: 75 },
      materials: [{ color: [0, 0, 1], vertexColors: false }, { color: [1, 0, 0], vertexColors: false }] }, undefined, event => work.push(event));
    expect(new Set(work.map(event => event.phase))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    expect(work.some(event => event.phase === 2 && event.fraction! > 0 && event.fraction! < 1)).toBe(true);
    if (result.kind !== 'mesh') throw Error('Expected molten geometry');
    expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
    const { indices, positions, appearance } = result.mesh;
    const edge = bounds(result.mesh).max.x;
    const triangle = new Triangle(), hit = new Vector3();
    function topAt(x: number) {
      const ray = new Ray(new Vector3(x, 30, .11), new Vector3(0, -1, 0));
      let highest = -Infinity;
      for (let k = 0; k < indices.length; k += 3) {
        triangle.a.fromArray(positions, indices[k] * 3);
        triangle.b.fromArray(positions, indices[k + 1] * 3);
        triangle.c.fromArray(positions, indices[k + 2] * 3);
        if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) highest = Math.max(highest, hit.y);
      }
      return highest;
    }
    const heights = [10.25, 12, 14, edge - 1.5, edge - .2].map(topAt);
    expect(heights.every(Number.isFinite)).toBe(true);
    for (let i = 1; i < heights.length; i++) expect(heights[i - 1] - heights[i]).toBeGreaterThan(.1);
    const colors = appearance!.attributes.color.array;
    expect(indices.some((_, k) => appearance!.materials[Math.floor(k / 3)] === 2 &&
      colors[3 * k] > .2 && colors[3 * k + 1] < .01 && colors[3 * k + 2] > .2)).toBe(true);
    expect(appearance!.materials).toContain(1);
  });

  it('keeps a narrow gap open when the two melted surfaces have different triangulations', async () => {
    const left = new BoxGeometry(10, 30, 30).translate(-5.02, 0, 0);
    const right = new BoxGeometry(10, 35, 30, 1, 7, 3).translate(5.02, 2.5, 0);
    const geometry = mergeGeometries([left, right], true);
    const input = fromGeometry(geometry);
    input.appearance = surfaceAppearance(geometry, input.indices);
    const result = await operate(input, { kind: 'melt', settings: { amount: 78, spread: 100, fusePuddle: false } });
    if (result.kind !== 'mesh') throw Error('Expected melted geometry');
    expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 2 });
    expect(hasSelfIntersections(result.mesh)).toBe(false);
    expect(new Set(result.mesh.appearance!.materials)).toEqual(new Set([0, 1]));
    expect(result.mesh.appearance!.attributes.uv.array.length).toBe(result.mesh.indices.length * 2);
    expect(bounds(result.mesh).max.y).toBeLessThan(3);
  });

  it('inflates and deflates a closed mesh while retaining its topology and UVs', async () => {
    const geometry = new SphereGeometry(20, 20, 12);
    const source = fromGeometry(geometry);
    const appearance = surfaceAppearance(geometry, source.indices);
    const input = { ...source, appearance };
    const original = bounds(input);
    for (const volume of [500, 25]) {
      const result = await operate(input, { kind: 'inflate', settings: { ...defaultInflation, volume } });
      if (result.kind !== 'mesh') throw Error('Expected the deformed mesh');
      expect(result.inflation?.limited).toBe(false);
      expect(result.inflation?.volume).toBeCloseTo(volume, 0);
      expect(result.diagnostics).toEqual({ triangles: source.indices.length / 3, open: 0, branching: 0, solids: 1 });
      expect(result.mesh.appearance?.attributes.uv).toEqual(appearance.attributes.uv);
      expect(Math.sign(bounds(result.mesh).max.y - original.max.y)).toBe(Math.sign(volume - 100));
    }
  });

  it('distributes pressure evenly across opposite panels with different triangle densities', async () => {
    let source = weld(fromGeometry(new BoxGeometry(20, 20, 20, 6, 6, 6)));
    for (let pass = 0; pass < 3; pass++) {
      const bottom = [];
      for (let i = 0; i < source.indices.length; i += 3) {
        if (source.indices.subarray(i, i + 3).every(v => source.positions[v * 3 + 1] === -10)) bottom.push(i / 3);
      }
      source = refineCrossingFaces(source, bottom);
    }
    const result = await operate(source, { kind: 'inflate', settings: { ...defaultInflation, volume: 110 } });
    if (result.kind !== 'mesh') throw Error('Expected the inflated mesh');
    const resultMesh = result.mesh;
    function averageDisplacement(y: number) {
      let area = 0, displacement = 0;
      for (let i = 0; i < source.indices.length; i += 3) {
        const vertices = source.indices.subarray(i, i + 3);
        if (!vertices.every(v => source.positions[v * 3 + 1] === y)) continue;
        const [a, b, c] = Array.from(vertices, v => new Vector3().fromArray(source.positions, v * 3));
        const weight = b.sub(a).cross(c.sub(a)).length() / 2;
        area += weight;
        displacement += weight * vertices.reduce((sum, v) => sum + resultMesh.positions[v * 3 + 1] - y, 0) / 3;
      }
      return Math.abs(displacement / area);
    }
    const ratio = averageDisplacement(10) / averageDisplacement(-10);
    expect(ratio).toBeGreaterThan(.85);
    expect(ratio).toBeLessThan(1.15);
  });

  it.each([[150, 300], [80, 55]])('continues from %i%% to %i%% with the original rest surface', async (first, target) => {
    const source = fromGeometry(new SphereGeometry(16, 12, 8));
    const cache: InflationCache = {};
    const settings = { ...defaultInflation, adaptive: true, ground: true };
    try {
      await operate(source, { kind: 'inflate', settings: { ...settings, volume: first } }, undefined, undefined, cache);
      const frames: InflationProgress[] = [], work: WorkProgress[] = [];
      const result = await operate(source, { kind: 'inflate', settings: { ...settings, volume: target } },
        frame => frames.push(frame), event => work.push(event), cache);
      if (result.kind !== 'mesh') throw Error('Expected the continued preview');
      const direction = Math.sign(target - first);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames.every(frame => direction * (frame.volume - first) > 0)).toBe(true);
      expect(work.some(event => /Preparing pressure|starting surface/.test(event.label))).toBe(false);
      expect(result.inflation?.volume).toBeCloseTo(target, 0);
      expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
    } finally { cache.solver?.dispose(); }
  });

  it('lets the slower-growing lobe catch up as the first lobe stiffens', async () => {
    const profile = Array.from({ length: 21 }, (_, i) => {
      const progress = (i - 10) / 10;
      const angle = Math.PI / 2 * (progress < 0 ? progress : progress ** 3);
      const y = Math.sin(angle);
      const radius = Math.cos(angle) * (5 + (y < 0 ? 10 : 7) * Math.sin(Math.PI * y) ** 2);
      return new Vector2(radius, 25 * y);
    });
    const source = weld(fromGeometry(new LatheGeometry(profile, 24)));
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    function lobeAreas(mesh: MeshData) {
      const areas = [0, 0];
      for (let i = 0; i < source.indices.length; i += 3) {
        const [first, second, third] = source.indices.subarray(i, i + 3);
        const height = (source.positions[first * 3 + 1] + source.positions[second * 3 + 1] + source.positions[third * 3 + 1]) / 3;
        if (Math.abs(height) < 6) continue;
        a.fromArray(mesh.positions, first * 3);
        b.fromArray(mesh.positions, second * 3);
        c.fromArray(mesh.positions, third * 3);
        areas[height < 0 ? 0 : 1] += b.sub(a).cross(c.sub(a)).length() / 2;
      }
      return areas;
    }

    const original = lobeAreas(source);
    const expansion = async (stiffening: number) => {
      const result = await operate(source, { kind: 'inflate', settings: { ...defaultInflation, volume: 500, stiffening } });
      if (result.kind !== 'mesh') throw Error('Expected the deformed mesh');
      expect(result.inflation?.limited).toBe(false);
      expect(result.inflation?.volume).toBeCloseTo(500, 0);
      return lobeAreas(result.mesh).map((area, i) => area / original[i]);
    };
    const withoutStiffening = await expansion(0);
    const stiffened = await expansion(defaultInflation.stiffening);
    expect(stiffened[1]).toBeGreaterThan(withoutStiffening[1] + .2);
    expect(Math.abs(stiffened[0] - stiffened[1])).toBeLessThan(Math.abs(withoutStiffening[0] - withoutStiffening[1]) / 2);
  });

  it('streams accepted deformation and measured volume with topology in the first step', async () => {
    const geometry = new SphereGeometry(20, 12, 8);
    const input = fromGeometry(geometry);
    const appearance = surfaceAppearance(geometry, input.indices);
    const frames: InflationProgress[] = [];
    const work: WorkProgress[] = [];
    const result = await operate({ ...input, appearance }, { kind: 'inflate', settings: { ...defaultInflation, volume: 125 } },
      frame => frames.push(frame), event => work.push(event));
    expect(work.filter(event => event.fraction === 1)).toHaveLength(5);
    expect(work.some(event => event.label === 'Solving pressure step' && event.fraction! > 0 && event.fraction! < 1)).toBe(true);
    if (result.kind !== 'mesh') throw Error('Expected the deformed mesh');
    expect(frames).toHaveLength(5);
    expect(frames[0].volume).toBeCloseTo(105, 0);
    expect(frames[0].topology?.indices).toEqual(result.mesh.indices);
    expect(frames[0].topology?.appearance?.attributes.uv).toEqual(appearance.attributes.uv);
    expect(frames.slice(1).every(frame => frame.topology === undefined)).toBe(true);
    expect(frames[0].positions).not.toEqual(frames[1].positions);
    expect(frames.at(-1)?.positions).toEqual(result.mesh.positions);
    expect(frames.at(-1)?.volume).toBe(result.inflation?.volume);
  });

  it('refines growing faces during inflation while preserving the floor, topology and UV seams', async () => {
    const geometry = new SphereGeometry(16, 12, 8).translate(3, 5, 2);
    const input = fromGeometry(geometry);
    input.appearance = surfaceAppearance(geometry, input.indices);
    const floor = bounds(input).min.y;
    let indices = input.indices, updates = 0;
    const result = await operate(input, { kind: 'inflate', settings: { ...defaultInflation, volume: 400, adaptive: true, ground: true } },
      frame => {
        if (frame.topology) {
          indices = frame.topology.indices;
          updates++;
          expect(frame.topology.appearance?.attributes.uv.array.length).toBe(indices.length * 2);
        }
        expect(Math.max(...indices)).toBeLessThan(frame.positions.length / 3);
        expect(bounds({ indices, positions: frame.positions }).min.y).toBeGreaterThanOrEqual(floor - .00001);
      });
    if (result.kind !== 'mesh') throw Error('Expected the inflated mesh');
    expect(updates).toBeGreaterThan(1);
    expect(result.mesh.indices.length).toBeGreaterThan(input.indices.length);
    expect(result.inflation?.volume).toBeCloseTo(400, 0);
    expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
    expect(hasSelfIntersections(result.mesh)).toBe(false);
    const uv = result.mesh.appearance!.attributes.uv.array;
    for (let i = 0; i < uv.length; i += 6)
      expect(Math.max(uv[i], uv[i + 2], uv[i + 4]) - Math.min(uv[i], uv[i + 2], uv[i + 4])).toBeLessThan(.1);
    geometry.dispose();
  });

  it('stops inflation before two separate solids pass through each other', async () => {
    const source = fromGeometry(mergeGeometries([
      new SphereGeometry(10, 16, 10).translate(-10.5, 0, 0),
      new SphereGeometry(10, 16, 10).translate(10.5, 0, 0),
    ]));
    const result = await operate(source, { kind: 'inflate', settings: { ...defaultInflation, volume: 300 } });
    if (result.kind !== 'mesh') throw Error('Expected the deformed mesh');
    expect(result.inflation?.volume).toBeGreaterThan(100);
    expect(result.diagnostics.solids).toBe(2);
    await expect(operate(result.mesh, { kind: 'merge' })).rejects.toThrow('No solids share volume.');
  });

  it('separates crossing triangle edges without undoing tangential motion', () => {
    const previous = Float64Array.of(
      -2, -2, 0, 2, -2, 0, 0, 2, 0,
      -3, 0, 1, 3, 0, 1, 0, 0, 3,
    );
    const positions = previous.slice();
    for (const vertex of [3, 4, 5]) {
      positions[vertex * 3] += .4;
      positions[vertex * 3 + 2] -= 1.05;
    }
    const indices = Uint32Array.of(0, 1, 2, 3, 4, 5);
    const adjacent = [new Set([0, 1, 2]), new Set([3, 4, 5])];
    const collision = inflationCollisions(positions, indices, Array.from({ length: 6 }, (_, index) => adjacent[Math.floor(index / 3)]));
    const mass = new Float64Array(6).fill(1);
    try {
      expect(collision.intersects()).toBe(true);
      collision.separate(previous, mass, .14);
      expect(collision.intersects()).toBe(true);
      expect(collision.resolveCrossings(previous, mass)).toBe(true);
      expect(collision.intersects()).toBe(false);
      expect(positions[9]).toBeCloseTo(previous[9] + .4);
      expect(positions[12]).toBeCloseTo(previous[12] + .4);
    } finally {
      collision.dispose();
    }
  });

  it('resolves a crossing while preserving a common triangle corner', () => {
    const previous = Float64Array.of(-2, -2, 0, 2, -2, 0, 0, 2, 0, -2, -1, 1, 2, -1, 1);
    const positions = previous.slice();
    positions[11] = -.1;
    positions[14] = .3;
    const indices = Uint32Array.of(0, 1, 2, 2, 3, 4);
    const collision = inflationCollisions(positions, indices, []);
    try {
      expect(collision.intersects()).toBe(true);
      expect(collision.resolveCrossings(previous, new Float64Array(5).fill(1))).toBe(true);
      expect(collision.intersects()).toBe(false);
      expect(positions.slice(6, 9)).toEqual(previous.slice(6, 9));
    } finally {
      collision.dispose();
    }
  });

  it('continues inflating a subdivided thin seam after repeated contact', async () => {
    const first = await operate(thinSlottedPlate(.025, .15), { kind: 'subdivide' });
    if (first.kind !== 'mesh') throw Error('Expected the first subdivision');
    const second = await operate(first.mesh, { kind: 'subdivide' });
    if (second.kind !== 'mesh') throw Error('Expected the second subdivision');
    const result = await operate(second.mesh, { kind: 'inflate', settings: { ...defaultInflation, volume: 230 } });
    if (result.kind !== 'mesh' || !result.inflation) throw Error('Expected the deformed mesh');
    expect(result.inflation.volume).toBeGreaterThan(220);
    expect(result.inflation.volume).toBeLessThan(231);
    expect(result.diagnostics.solids).toBe(1);
    expect(result.mesh.indices).toEqual(second.mesh.indices);
  });

  it('highlights intersections between closed solids and repairs them with an exact union', async () => {
    const source = fromGeometry(mergeGeometries([
      new BoxGeometry(10, 10, 10),
      new BoxGeometry(8, 8, 8).translate(5, 1, 2),
    ]));
    expect(await operate(source, { kind: 'inspect' })).toMatchObject({ diagnostics: { solids: 2, open: 0 } });
    const checked = await operate(source, { kind: 'issues' });
    if (checked.kind !== 'issues') throw Error('Expected the intersection report');
    expect(checked.report.intersectionsChecked).toBe(true);
    expect(checked.report.issues).toHaveLength(1);
    expect(checked.report.issues[0]).toMatchObject({ kind: 'intersection', loop: false });
    expect(checked.report.issues[0].pairs).toBeGreaterThan(0);
    expect(checked.report.issues[0].segments.length).toBeGreaterThan(0);

    const repair = await operate(source, { kind: 'repair-intersections', detail: 96 });
    expect(repair).toMatchObject({ kind: 'mesh', intersectionRepair: 'merge', diagnostics: { solids: 1, open: 0 },
      report: { intersectionsChecked: true, issues: [] } });
    if (repair.kind !== 'mesh') throw Error('Expected the repaired mesh');
    await expect(operate(repair.mesh, { kind: 'issues' })).resolves.toMatchObject({ report: { issues: [] } });
    await expect(operate(repair.mesh, { kind: 'repair-intersections', detail: 96 })).rejects.toThrow('No self-intersections found.');
  });

  it('can rebuild the simulation mesh while retaining projected materials', async () => {
    const geometry = new BoxGeometry(50, 40, 30);
    const source = fromGeometry(geometry);
    const input = { ...source, appearance: surfaceAppearance(geometry, source.indices) };
    const result = await operate(input, { kind: 'inflate', settings: { ...defaultInflation, volume: 140, rebuild: true } });
    if (result.kind !== 'mesh') throw Error('Expected the deformed mesh');
    expect(result.diagnostics.solids).toBe(1);
    expect(result.diagnostics.triangles).toBeGreaterThan(source.indices.length / 3);
    expect(result.inflation?.volume).toBeCloseTo(140, 0);
    expect(result.mesh.appearance?.attributes.uv.array).toHaveLength(result.mesh.indices.length * 2);
    expect(result.mesh.appearance?.materials).toContain(0);
  });

  it('requires a closed mesh for inflation', async () => {
    const open = { ...cube, indices: cube.indices.slice(0, -6) };
    await expect(operate(open, { kind: 'inflate', settings: { ...defaultInflation, volume: 140 } })).rejects.toThrow('Prepare a closed mesh');
  });

  it('welds the seams of a box and preserves its dimensions when subdividing', async () => {
    const result = await operate(cube, { kind: 'subdivide' });
    expect(result.kind).toBe('mesh');
    if (result.kind !== 'mesh') throw Error('Expected the subdivided mesh');
    expect(result.diagnostics).toEqual({ triangles: 48, open: 0, branching: 0, solids: 1 });
    expect(bounds(result.mesh)).toEqual(bounds(cube));
  });

  it('rounds a closed mesh at an adjustable strength and preserves its topology', async () => {
    const operation = { kind: 'subdivide', settings: { strength: 100, crease: 120, preserveBoundaries: true } } as const;
    const full = await operate(cube, operation);
    const half = await operate(cube, { ...operation, settings: { ...operation.settings, strength: 50 } });
    if (full.kind !== 'mesh' || half.kind !== 'mesh') throw Error('Expected subdivided meshes');
    expect(full.diagnostics).toEqual({ triangles: 48, open: 0, branching: 0, solids: 1 });
    expect(full.mesh.indices).toEqual(half.mesh.indices);
    const original = cube.positions[0];
    const rounded = full.mesh.positions[0];
    expect(rounded).not.toBeCloseTo(original);
    expect(half.mesh.positions[0]).toBeCloseTo((original + rounded) / 2);
  });

  it('preserves local clearance on a closed mesh without removing smoothing elsewhere', async () => {
    const input = thinSlottedPlate(.1, .15);
    const settings = { strength: 100, crease: 60, preserveBoundaries: true };
    const unsafe = subdivide(weld(input), settings, false).mesh;
    const inflation = { kind: 'inflate', settings: { ...defaultInflation, volume: 115 } } as const;
    await expect(operate(unsafe, inflation)).rejects.toThrow('The starting mesh intersects itself.');

    const refined = await operate(input, { kind: 'subdivide', settings });
    if (refined.kind !== 'mesh') throw Error('Expected the subdivided mesh');
    expect(refined.smoothingLimited).toBe(true);
    expect(refined.mesh.indices).toEqual(unsafe.indices);
    expect(refined.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
    const adjusted = refined.mesh.positions.filter((value, i) => value !== unsafe.positions[i]);
    expect(adjusted.length).toBeGreaterThan(0);
    expect(adjusted.length).toBeLessThan(unsafe.positions.length / 2);
    await expect(operate(refined.mesh, inflation)).resolves.toMatchObject({ kind: 'mesh', diagnostics: { solids: 1 } });
  });

  it('can round open boundaries while preserving parametric UVs', async () => {
    const input = {
      positions: Float32Array.of(0, 0, 0, 4, 0, 0, 0, 4, 0),
      indices: Uint32Array.of(0, 1, 2),
      appearance: {
        materials: Int32Array.of(1),
        attributes: { uv: { itemSize: 2, array: Float32Array.of(0, 0, 1, 0, 0, 1) } },
      },
    };
    const operation = { kind: 'subdivide', settings: { strength: 100, crease: 60, preserveBoundaries: false } } as const;
    const rounded = await operate(input, operation);
    const fixed = await operate(input, { ...operation, settings: { ...operation.settings, preserveBoundaries: true } });
    if (rounded.kind !== 'mesh' || fixed.kind !== 'mesh') throw Error('Expected subdivided meshes');
    expect(rounded.mesh.positions.slice(0, 3)).toEqual(Float32Array.of(.5, .5, 0));
    expect(fixed.mesh.positions.slice(0, 9)).toEqual(input.positions);
    expect(rounded.mesh.appearance?.materials).toEqual(Int32Array.of(1, 1, 1, 1));
    expect(rounded.mesh.appearance?.attributes.uv.array.slice(0, 6)).toEqual(Float32Array.of(0, 0, .5, 0, 0, .5));
    expect(rounded.mesh.appearance?.attributes.uv).toEqual(fixed.mesh.appearance?.attributes.uv);
  });

  it('detects an open box and can wrap its remaining faces into a closed solid', async () => {
    const open = { ...cube, indices: cube.indices.slice(0, -6) };
    const inspection = await operate(open, { kind: 'inspect' });
    expect(inspection).toMatchObject({ diagnostics: { open: 4, solids: null } });
    const result = await operate(open, { kind: 'repair', detail: 48, shell: true });
    expect(result).toMatchObject({ kind: 'mesh', diagnostics: { open: 0, branching: 0, solids: 1 } });
  });

  it('localizes a closed opening and fills it without changing the existing UVs or materials', async () => {
    const geometry = new BoxGeometry(50, 40, 30);
    const indices = cube.indices.slice(0, -6);
    const appearance = surfaceAppearance(geometry, indices);
    const uvs = appearance.attributes.uv.array;
    for (let corner = 0; corner < indices.length; corner++) {
      const material = appearance.materials[Math.floor(corner / 3)];
      uvs[corner * 2] = .2 * material + .1 * uvs[corner * 2];
    }
    const source = { ...cube, indices, appearance };
    const inspection = await operate(source, { kind: 'issues' });
    if (inspection.kind !== 'issues') throw Error('Expected mesh problems');
    expect(inspection.report.issues).toMatchObject([{ kind: 'open', loop: true }]);
    expect(inspection.report.issues[0].segments).toHaveLength(24);

    const result = await operate(source, { kind: 'fill-opening', issue: 0 });
    if (result.kind !== 'mesh') throw Error('Expected the patched mesh');
    expect(result.diagnostics).toEqual({ triangles: 12, open: 0, branching: 0, solids: 1 });
    expect(result.report?.issues).toEqual([]);
    expect(bounds(result.mesh)).toEqual(bounds(source));
    const { materials, attributes } = result.mesh.appearance!;
    expect(materials.slice(0, -2)).toEqual(appearance.materials);
    expect(attributes.uv.array.slice(0, indices.length * 2)).toEqual(appearance.attributes.uv.array);
    for (let face = materials.length - 2; face < materials.length; face++) {
      const material = materials[face];
      expect(material).toBeGreaterThanOrEqual(0);
      expect(material).toBeLessThan(4);
      for (let corner = 0; corner < 3; corner++) {
        const u = attributes.uv.array[face * 6 + corner * 2];
        expect(u).toBeGreaterThanOrEqual(.2 * material - 1e-6);
        expect(u).toBeLessThanOrEqual(.2 * material + .1 + 1e-6);
      }
    }
    geometry.dispose();
  });

  it('refuses to patch an opening through a separate open shell', async () => {
    const source = {
      positions: Float32Array.of(...cube.positions, -4, -4, -18, 5, -4, -18, 0, 7, -13),
      indices: Uint32Array.of(...cube.indices.slice(0, -6), 24, 25, 26),
    };
    await expect(operate(source, { kind: 'fill-opening', issue: 0 })).rejects.toThrow('intersect');
  });

  it('closes a wrist-like opening across a detached solid while keeping both shells', async () => {
    const insert = fromGeometry(new BoxGeometry(8, 10, 12).translate(3, -2, -15));
    const input = {
      positions: Float32Array.of(...cube.positions, ...insert.positions),
      indices: Uint32Array.of(...cube.indices.slice(0, -6), ...insert.indices.map(id => id + cube.positions.length / 3)),
    };
    const result = await operate(input, { kind: 'fill-opening', issue: 0 });
    if (result.kind !== 'mesh') throw Error('Expected the patched mesh');
    expect(result.diagnostics).toEqual({ triangles: 24, open: 0, branching: 0, solids: 2 });
    expect(result.patchOverlapsSolid).toBe(true);
    expect(result.mesh.indices.slice(0, -6)).toEqual(weld(input).indices);
    expect(result.mesh.positions).toEqual(weld(input).positions);
  });

  it('refuses a closure that crosses the same shell', async () => {
    // Replace the face opposite the opening with a fold that passes through it.
    const tip = cube.positions.length / 3;
    const input = {
      positions: Float32Array.of(...cube.positions, 2, 1, -22),
      indices: Uint32Array.of(...cube.indices.slice(0, -12), 16, 18, tip, 18, 19, tip, 19, 17, tip, 17, 16, tip),
    };
    await expect(operate(input, { kind: 'fill-opening', issue: 0 })).rejects.toThrow('intersect');
  });

  it('solidifies a curved sheet and preserves the original surface and its texture on both sides', async () => {
    const source = {
      positions: Float32Array.of(0, 0, 0, 4, 0, 0, 4, 3, 0, 0, 3, 1),
      indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
      appearance: {
        materials: Int32Array.of(1, 2),
        attributes: { uv: { itemSize: 2, array: Float32Array.of(0, 0, 1, 0, 1, 1, .2, .2, .8, .8, 0, 1) } },
      },
    };
    expect(await operate(source, { kind: 'issues' })).toMatchObject({ report: { issues: [{ sheet: true }] } });
    const result = await operate(source, { kind: 'solidify', issue: 0, thickness: .25, join: false });
    if (result.kind !== 'mesh') throw Error('Expected the solidified mesh');
    expect(result.diagnostics).toEqual({ triangles: 12, open: 0, branching: 0, solids: 1 });
    expect(result.mesh.positions.slice(0, source.positions.length)).toEqual(source.positions);
    expect(result.mesh.positions[14]).toBeLessThan(0);
    const { materials, attributes } = result.mesh.appearance!;
    expect(materials).toEqual(Int32Array.of(1, 2, 1, 2, 1, 1, 1, 1, 2, 2, 2, 2));
    expect(attributes.uv.array.slice(0, 18))
      .toEqual(Float32Array.of(...source.appearance.attributes.uv.array, 0, 0, 1, 1, 1, 0));
    // Both layers of each rim triangle use the corresponding UV endpoint on
    // the original face, including the discontinuity at the shared corner.
    expect(attributes.uv.array.slice(24)).toEqual(Float32Array.of(
      1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0,
      1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1,
      0, 1, .8, .8, .8, .8, 0, 1, .8, .8, 0, 1,
      .2, .2, 0, 1, 0, 1, .2, .2, 0, 1, .2, .2,
    ));
    const rimNormal = attributes.normal.array.slice(36, 39);
    expect(rimNormal[1]).toBeLessThan(-.9);
    expect(Math.hypot(...rimNormal)).toBeCloseTo(1);
  });

  it('joins a thickened sheet to an overlapping solid while preserving their material and texture coordinates', async () => {
    const block = fromGeometry(new BoxGeometry(4, 6, 4).translate(-1, 2, 0));
    const nearby = fromGeometry(new BoxGeometry(2, 2, 2).translate(10, 0, 0));
    const attributes = { uv: { itemSize: 2, array: new Float32Array((6 + block.indices.length + nearby.indices.length) * 2) } };
    attributes.uv.array.fill(.25, 0, 12);
    attributes.uv.array.fill(.75, 12, 12 + block.indices.length * 2);
    attributes.uv.array.fill(.9, 12 + block.indices.length * 2);
    const input = {
      positions: Float32Array.of(0, 0, 1, 8, 0, 1, 8, 4, 1, 0, 4, 1, ...block.positions, ...nearby.positions),
      indices: Uint32Array.of(0, 1, 2, 0, 2, 3, ...block.indices.map(v => v + 4),
        ...nearby.indices.map(v => v + 4 + block.positions.length / 3)),
      appearance: {
        materials: Int32Array.of(1, 1, ...new Int32Array(12).fill(2), ...new Int32Array(12).fill(3)),
        attributes,
      },
    };
    const separate = await operate(input, { kind: 'solidify', issue: 0, thickness: .25, join: false });
    expect(separate).toMatchObject({ diagnostics: { solids: 3 } });
    const joined = await operate(input, { kind: 'solidify', issue: 0, thickness: .25, join: true });
    if (joined.kind !== 'mesh') throw Error('Expected the joined mesh');
    expect(joined.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 2 });
    const { materials, attributes: joinedAttributes } = joined.mesh.appearance!;
    expect(new Set(materials)).toEqual(new Set([1, 2, 3]));
    expect(materials.filter(material => material === 3)).toHaveLength(12);
    materials.forEach((material, face) => {
      const expected = material === 1 ? .25 : material === 2 ? .75 : .9;
      for (const uv of joinedAttributes.uv.array.subarray(face * 6, face * 6 + 6)) expect(uv).toBeCloseTo(expected);
    });
  });

  it('keeps a hole in a volumetric shell eligible for filling and rejects thickening the shell', async () => {
    const source = { ...cube, indices: cube.indices.slice(0, -6) };
    const inspection = await operate(source, { kind: 'issues' });
    if (inspection.kind !== 'issues') throw Error('Expected mesh problems');
    expect(inspection.report.issues[0].sheet).toBeUndefined();
    await expect(operate(source, { kind: 'solidify', issue: 0, thickness: .25, join: true })).rejects.toThrow('open sheet');
  });

  it('localizes and repairs a face direction conflict without changing the underlying surface', async () => {
    const geometry = new BoxGeometry(50, 40, 30);
    const indices = cube.indices.slice();
    [indices[1], indices[2]] = [indices[2], indices[1]];
    const appearance = surfaceAppearance(geometry, indices);
    const source = { ...cube, indices, appearance };
    const inspection = await operate(source, { kind: 'issues' });
    if (inspection.kind !== 'issues') throw Error('Expected mesh problems');
    expect(inspection.report.issues).toMatchObject([{ kind: 'winding', loop: false }]);
    expect(inspection.report.issues[0].segments).toHaveLength(18);
    const result = await operate(source, { kind: 'orient' });
    if (result.kind !== 'mesh') throw Error('Expected the reoriented mesh');
    expect(result.diagnostics).toEqual({ triangles: 12, open: 0, branching: 0, solids: 1 });
    expect(bounds(result.mesh)).toEqual(bounds(source));
    const restored = surfaceAppearance(geometry, cube.indices);
    expect(result.mesh.appearance?.materials).toEqual(restored.materials);
    expect(result.mesh.appearance?.attributes.uv.array).toEqual(restored.attributes.uv.array);
    geometry.dispose();
  });

  it('reports the precise branching edge when three faces meet', async () => {
    const source = {
      positions: Float32Array.of(0, 0, 0, 4, 0, 0, 0, 4, 0, 0, 0, 4, 0, -4, 0),
      indices: Uint32Array.of(0, 1, 2, 1, 0, 3, 0, 1, 4),
    };
    const inspection = await operate(source, { kind: 'issues' });
    if (inspection.kind !== 'issues') throw Error('Expected mesh problems');
    const branch = inspection.report.issues.find(issue => issue.kind === 'branching');
    expect(branch).toEqual({ kind: 'branching', loop: false, segments: Float32Array.of(0, 0, 0, 4, 0, 0) });
  });

  it('can turn an entirely inward-facing closed shell outward', async () => {
    const indices = cube.indices.slice();
    for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    const source = { ...cube, indices };
    const inspection = await operate(source, { kind: 'issues' });
    expect(inspection).toMatchObject({ kind: 'issues', report: { inward: true, issues: [] } });
    const result = await operate(source, { kind: 'orient' });
    expect(result).toMatchObject({ kind: 'mesh', diagnostics: { solids: 1 }, report: { inward: false, issues: [] } });
  });

  it('merges a chain of overlapping solids and keeps a face-touching part and its texture separate', async () => {
    const boxes = [0, 6, 12].map(x => new BoxGeometry(8, 8, 8).translate(x, 0, 0));
    boxes.push(new BoxGeometry(8, 8, 8).translate(20, 1, 1));
    const geometry = mergeGeometries(boxes, true);
    const input = fromGeometry(geometry);
    const appearance = surfaceAppearance(geometry, input.indices);
    appearance.materials.forEach((material, face) => appearance.attributes.uv.array.fill((material + 1) / 5, face * 6, face * 6 + 6));
    geometry.dispose();
    boxes.forEach(box => box.dispose());

    const result = await operate({ ...input, appearance }, { kind: 'merge' });
    if (result.kind !== 'mesh') throw Error('Expected the merged mesh');
    expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 2 });
    expect(bounds(result.mesh)).toEqual(bounds(input));
    const { materials, attributes } = result.mesh.appearance!;
    expect(new Set(materials)).toEqual(new Set([0, 1, 2, 3]));
    expect(materials.filter(material => material === 3)).toHaveLength(12);
    materials.forEach((material, face) => {
      for (const uv of attributes.uv.array.subarray(face * 6, face * 6 + 6)) expect(uv).toBeCloseTo((material + 1) / 5);
    });
  });

  it('retains the cavity of a fused solid and leaves a part inside the void separate', async () => {
    const pieces = [
      new BoxGeometry(20, 20, 20),
      new BoxGeometry(10, 10, 10).scale(-1, 1, 1),
      new BoxGeometry(6, 6, 6).translate(11, 0, 0),
      new BoxGeometry(2, 2, 2),
    ];
    const geometry = mergeGeometries(pieces);
    const input = fromGeometry(geometry);
    geometry.dispose();
    pieces.forEach(piece => piece.dispose());
    const result = await operate(input, { kind: 'merge' });
    if (result.kind !== 'mesh') throw Error('Expected the merged mesh');
    const parts = await operate(result.mesh, { kind: 'solids' });
    if (parts.kind !== 'solids') throw Error('Expected the remaining solids');
    expect(parts.solids).toHaveLength(2);
    expect(parts.solids[0].surfaces).toHaveLength(2);
    expect(parts.solids[0].volume).toBeCloseTo(7144);
    expect(parts.solids[1].volume).toBeCloseTo(8);
  });

  it('joins overlapping shells without changing their overall bounds', async () => {
    const boxGeometry = mergeGeometries([
      new BoxGeometry(20, 20, 20),
      new BoxGeometry(20, 18, 19).translate(10, 0, 0),
    ]);
    const shell = fromGeometry(boxGeometry);
    const result = await operate(shell, { kind: 'repair', detail: 48, shell: false });
    expect(result.kind).toBe('mesh');
    if (result.kind !== 'mesh') throw Error('Expected the joined mesh');
    expect(result.diagnostics).toMatchObject({ open: 0, branching: 0, solids: 1 });
    expect(bounds(result.mesh)).toEqual(bounds(shell));
  });

  it('reduces a sphere without creating open edges', async () => {
    const sphere = fromGeometry(new SphereGeometry(20, 32, 24));
    const work: WorkProgress[] = [];
    const result = await operate(sphere, { kind: 'simplify', percent: 45, error: .3 }, undefined, event => work.push(event));
    expect(new Set(work.map(event => event.phase))).toEqual(new Set([1, 2, 3, 4]));
    expect(work.at(-1)?.fraction).toBe(1);
    expect(result.kind).toBe('mesh');
    if (result.kind !== 'mesh') throw Error('Expected the simplified mesh');
    expect(result.diagnostics.triangles).toBeLessThan(sphere.indices.length / 3);
    expect(result.diagnostics.solids).toBe(1);
    expect(result.diagnostics.open).toBe(0);
  });

  it('caps an angled cut and gives both connected parts closed topology', async () => {
    const result = await operate(cube, { kind: 'cut', settings });
    expect(result.kind).toBe('cut');
    if (result.kind !== 'cut') throw Error('Expected both cut parts');
    for (const part of result.parts) {
      expect(edgeIssues(part)).toEqual({ open: 0, branching: 0 });
      expect(await operate(part, { kind: 'inspect' })).toMatchObject({ diagnostics: { solids: 1 } });
    }
  });

  it('interpolates exact UVs across an angled split and keeps new connector faces separate', async () => {
    const geometry = new BoxGeometry(50, 40, 30);
    const input = fromGeometry(geometry);
    const appearance = surfaceAppearance(geometry, input.indices);
    geometry.dispose();
    const uv = appearance.attributes.uv.array;
    for (let corner = 0; corner < input.indices.length; corner++) {
      const material = appearance.materials[Math.floor(corner / 3)];
      const vertex = input.indices[corner] * 3;
      uv[corner * 2] = material + input.positions[vertex] / 50;
      uv[corner * 2 + 1] = input.positions[vertex + 1] / 40;
    }
    const result = await operate({ ...input, appearance }, { kind: 'cut', settings });
    if (result.kind !== 'cut') throw Error('Expected cut parts');
    for (const part of result.parts) {
      expect(edgeIssues(part)).toEqual({ open: 0, branching: 0 });
      const { materials, attributes } = part.appearance!;
      expect(materials).toContain(-1);
      expect(new Set(materials).size).toBeGreaterThan(2);
      for (let face = 0; face < materials.length; face++) {
        const material = materials[face];
        if (material === -1) continue;
        for (let corner = face * 3; corner < face * 3 + 3; corner++) {
          const vertex = part.indices[corner] * 3;
          expect(attributes.uv.array[corner * 2]).toBeCloseTo(material + part.positions[vertex] / 50, 5);
          expect(attributes.uv.array[corner * 2 + 1]).toBeCloseTo(part.positions[vertex + 1] / 40, 5);
        }
      }
    }
  });

  it('retains the parent material across subdivision and transfers it to remeshed surfaces', async () => {
    const geometry = new BoxGeometry(30, 30, 30);
    const mesh = fromGeometry(geometry);
    const appearance = surfaceAppearance(geometry, mesh.indices);
    const input = { ...mesh, appearance };
    geometry.dispose();
    const subdivision = await operate(input, { kind: 'subdivide' });
    if (subdivision.kind !== 'mesh') throw Error('Expected subdivision');
    expect(subdivision.mesh.appearance?.materials).toEqual(Int32Array.from(
      { length: appearance.materials.length * 4 }, (_, face) => appearance.materials[Math.floor(face / 4)],
    ));
    const remesh = await operate(input, { kind: 'repair', detail: 24, shell: false });
    if (remesh.kind !== 'mesh') throw Error('Expected remesh');
    expect(remesh.diagnostics.solids).toBe(1);
    expect(new Set(remesh.mesh.appearance?.materials)).toEqual(new Set(appearance.materials));
  });

  it('projects one texture island per new triangle at an atlas seam', () => {
    const source = {
      positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
      indices: Uint32Array.of(0, 1, 2, 3, 4, 5),
      appearance: {
        materials: Int32Array.of(0, 0),
        attributes: { uv: { itemSize: 2, array: Float32Array.of(0, 0, .4, 0, 0, .4, .6, .6, 1, 1, .6, 1) } },
      },
    };
    const output = { positions: Float32Array.of(.1, .1, 0, .8, .1, 0, .7, .7, 0), indices: Uint32Array.of(0, 1, 2) };
    const projected = transferAppearance(source, output);
    expect(projected.appearance?.materials).toEqual(Int32Array.of(0));
    expect(Math.max(...projected.appearance!.attributes.uv.array)).toBeLessThan(.41);
  });

  it('preserves distinct indexed edges that share coordinates when inspecting and cutting', async () => {
    const box = weld(fromGeometry(new BoxGeometry(10, 10, 10)));
    const copy = box.positions.map((value, i) => value + (i % 3 < 2 ? 10 : 0));
    const input = {
      positions: Float32Array.of(...box.positions, ...copy),
      indices: Uint32Array.of(...box.indices, ...box.indices.map(index => index + box.positions.length / 3)),
    };
    expect(edgeIssues(weld(input)).branching).toBeGreaterThan(0);
    expect(await operate(input, { kind: 'inspect' })).toMatchObject({
      diagnostics: { solids: 2, open: 0, branching: 0 },
    });
    const result = await operate(input, { kind: 'cut', settings: { ...settings, yaw: 0, tilt: 90, offset: 0, pin: false } });
    if (result.kind !== 'cut') throw Error('Expected cut parts');
    for (const part of result.parts) expect(edgeIssues(part)).toEqual({ open: 0, branching: 0 });
  });

  it('lists separate solids by material volume and keeps enclosed cavities with their solid', async () => {
    const geometry = mergeGeometries([
      new BoxGeometry(20, 20, 20),
      new BoxGeometry(10, 10, 10).scale(-1, 1, 1),
      new BoxGeometry(5, 5, 5).translate(24, 0, 0),
    ]);
    const mesh = fromGeometry(geometry);
    geometry.dispose();
    const result = await operate(mesh, { kind: 'solids' });
    if (result.kind !== 'solids') throw Error('Expected separate solids');
    expect(result.solids).toHaveLength(2);
    expect(result.solids[0].volume).toBeCloseTo(7000);
    expect(result.solids[0].surfaces).toHaveLength(2);
    expect(result.solids[1].volume).toBeCloseTo(125);
    expect(result.solids[1].surfaces).toHaveLength(1);
  });

  it.each([
    [0, 'There is no material here for either the pin or the socket'],
    [-5.5, 'The pin has no material to attach to'],
    [5.5, 'There is no material to cut a socket here'],
  ])('reports missing connector material at a cavity centered at %d mm', async (center, message) => {
    const outer = new BoxGeometry(50, 40, 30);
    const cavity = new BoxGeometry(26, 12, 22).scale(-1, 1, 1).translate(0, center, 0);
    const shell = mergeGeometries([outer, cavity]);
    const mesh = fromGeometry(shell);
    outer.dispose();
    cavity.dispose();
    shell.dispose();
    const settingsAtCenter = { ...settings, yaw: 0, tilt: 0, offset: 0, across: 0, up: 0 };
    await expect(operate(mesh, { kind: 'cut', settings: settingsAtCenter })).rejects.toThrow(message);
  });

  it('rejects a socket with an insufficient wall and a plane outside the stock', async () => {
    await expect(operate(cube, { kind: 'cut', settings: { ...settings, depth: 50 } })).rejects.toThrow('too little material around the pin or socket');
    await expect(operate(cube, { kind: 'cut', settings: { ...settings, offset: 500 } })).rejects.toThrow('Move the plane');
  });
});
