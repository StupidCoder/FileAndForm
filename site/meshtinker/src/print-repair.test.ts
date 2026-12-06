import { BoxGeometry, ExtrudeGeometry, PlaneGeometry, Shape, Triangle, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { bounds, fromGeometry, weld, type MeshData } from './mesh';
import { followsVisibleSurface } from './repair-fidelity';
import { combineMeshParts, meshComponents } from './mesh-inspection';
import type { WorkProgress } from './mesh-progress';
import { operate } from './operations';
import { bakeRepairAtlas } from './repair-atlas';
import { bakeRepairTextures, type RepairMaterialSample } from './repair-textures';
import { faceAt, interpolatedAttribute, pixelAt } from './texture-sampling';
import { surfaceAppearance } from './surface-geometry';

describe('Repair for printing', () => {
  it('fills a local opening and leaves a separate closed part at its original size', async () => {
    const box = new BoxGeometry(20, 20, 20);
    const source = fromGeometry(box);
    const open = { ...source, indices: source.indices.slice(0, -6) };
    const separate = new BoxGeometry(4, 4, 4).translate(30, 0, 0);
    const combined = combineMeshParts(open, fromGeometry(separate));
    const work: WorkProgress[] = [];
    const output = await operate(combined, { kind: 'auto-repair', detail: 96 }, undefined, event => work.push(event));
    expect(new Set(work.map(event => event.phase))).toEqual(new Set([1, 2, 3, 4]));
    expect(work.some(event => event.phase === 3 && event.phaseFraction === .5)).toBe(true);
    expect(work.at(-1)?.fraction).toBe(1);
    expect(output).toMatchObject({ kind: 'mesh', printRepair: 'local', diagnostics: { triangles: 24, open: 0, branching: 0, solids: 2 } });
    if (output.kind !== 'mesh') throw Error('Expected the repaired solids');
    expect(bounds(output.mesh)).toEqual(bounds(combined));
    expect(await operate(output.mesh, { kind: 'issues' })).toMatchObject({ report: { issues: [], intersectionsChecked: true } });
    box.dispose();
    separate.dispose();
  });

  it('reconstructs a non-manifold component without rebuilding a detached solid', async () => {
    const box = new BoxGeometry(20, 20, 20);
    const source = weld(fromGeometry(box));
    const [a, b] = source.indices;
    const opposite = Array.from({ length: source.positions.length / 3 }, (_, i) => i)
      .find(i => source.positions[i * 3] !== source.positions[a * 3])!;
    const damaged = { ...source, indices: Uint32Array.of(...source.indices, a, b, opposite) };
    const separate = new BoxGeometry(4, 4, 4).translate(30, 0, 0);
    const output = await operate(combineMeshParts(damaged, fromGeometry(separate)), { kind: 'auto-repair', detail: 48 });
    expect(output).toMatchObject({ kind: 'mesh', printRepair: 'rebuild', diagnostics: { open: 0, branching: 0, solids: 2 } });
    if (output.kind !== 'mesh') throw Error('Expected the wrapped solids');
    expect(await operate(output.mesh, { kind: 'issues' })).toMatchObject({ report: { issues: [], intersectionsChecked: true } });
    const isolated = await operate(output.mesh, { kind: 'solids' });
    if (isolated.kind !== 'solids') throw Error('Expected separate solids');
    expect(bounds(isolated.solids[1].surfaces[0]).getSize(new Vector3()).toArray()).toEqual([4, 4, 4]);
    box.dispose();
    separate.dispose();
  });

  it('projects authored shading onto a reconstructed face', async () => {
    const box = new BoxGeometry(20, 20, 20);
    const source = weld(fromGeometry(box));
    const [a, b] = source.indices;
    const across = source.indices.find(v => source.positions[v * 3] !== source.positions[a * 3])!;
    source.indices = Uint32Array.of(...source.indices, a, b, across);
    const authored = new Vector3(.3, 1, .2).normalize();
    const normals = new Float32Array(source.indices.length * 3);
    for (let i = 0; i < source.indices.length; i++) authored.toArray(normals, i * 3);
    source.appearance = { materials: new Int32Array(source.indices.length / 3), attributes: { normal: { itemSize: 3, array: normals } } };
    const result = await operate(source, { kind: 'auto-repair', detail: 48 });
    if (result.kind !== 'mesh') throw Error('Expected reconstructed solid');
    expect(result.printRepair).toBe('rebuild');
    const { mesh } = result;
    const top = Array.from(mesh.indices.keys()).filter(i => mesh.positions[mesh.indices[i] * 3 + 1] > 9.5);
    expect(top.length).toBeGreaterThan(0);
    const shading = mesh.appearance!.attributes.normal.array;
    expect(top.some(i => new Vector3().fromArray(shading, i * 3).distanceTo(authored) < 1e-5)).toBe(true);
    box.dispose();
  });

  it('keeps the gap between the arms of a damaged U and a loose cube inside that gap', async () => {
    const outline = new Shape();
    outline.moveTo(0, 0);
    for (const [x, y] of [[30, 0], [30, 35], [24, 35], [24, 6], [6, 6], [6, 35], [0, 35]]) outline.lineTo(x, y);
    outline.closePath();
    const u = new ExtrudeGeometry(outline, { depth: 8, bevelEnabled: false });
    const body = weld(fromGeometry(u));
    const [a, b] = body.indices;
    // An extra interior facet makes the input non-manifold.
    const extra = Array.from({ length: body.positions.length / 3 }, (_, v) => v)
      .find(v => body.positions[3 * v + 2] !== body.positions[3 * a + 2])!;
    const damaged = { ...body, indices: Uint32Array.of(...body.indices, a, b, extra) };
    const cube = new BoxGeometry(4, 4, 4).translate(15, 20, 4);
    const original = combineMeshParts(body, fromGeometry(cube));
    const result = await operate(combineMeshParts(damaged, fromGeometry(cube)), { kind: 'auto-repair', detail: 24 });
    expect(result).toMatchObject({ kind: 'mesh', diagnostics: { open: 0, branching: 0, solids: 2 } });
    if (result.kind !== 'mesh') throw Error('Expected two repaired solids');
    expect(followsVisibleSurface(original, result.mesh, .8)).toBe(true);
    expect(meshComponents(result.mesh).components.some(faces => faces.length === 12)).toBe(true);

    const hull = new BoxGeometry(30, 35, 8).translate(15, 17.5, 4);
    expect(followsVisibleSurface(original, fromGeometry(hull), .8)).toBe(false);
    expect(followsVisibleSurface(original, body, .8)).toBe(false);
    u.dispose(); cube.dispose(); hull.dispose();
  });

  it('bakes a nearby alpha-textured sheet onto its host and keeps a detached sheet', () => {
    const plane = (width: number, z: number, material: number) => {
      const geometry = new PlaneGeometry(width, width).translate(0, 0, z);
      const mesh = fromGeometry(geometry), appearance = surfaceAppearance(geometry, mesh.indices);
      appearance.materials.fill(material);
      geometry.dispose();
      return { ...mesh, appearance };
    };
    const host = plane(10, 0, 0), decal = plane(4, .1, 1);
    const map = { pixels: Uint8ClampedArray.of(255, 255, 255, 255), width: 1, height: 1, channel: 0,
      matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], wrapS: 0, wrapT: 0, flipY: false, srgb: true };
    const samples: RepairMaterialSample[] = [
      { color: [1, 1, 1], vertexColors: false, transparent: false, opacity: 1, map },
      { color: [1, 1, 1], vertexColors: false, transparent: true, opacity: 1,
        map: { ...map, width: 2, pixels: Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 0, 0) } },
    ];
    const result = bakeRepairTextures(combineMeshParts(host, decal), samples);
    expect(result.mesh.indices).toHaveLength(host.indices.length);
    expect(result.patches).toHaveLength(1);
    expect(result.patches[0].pixels.some((value, i) => i % 4 === 1 && value === 0)).toBe(true);
    expect(result.patches[0].pixels.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);
    const unsupported = bakeRepairTextures(combineMeshParts(host, plane(4, 3, 1)), samples);
    expect(unsupported.patches).toHaveLength(0);
    expect(unsupported.mesh.indices).toHaveLength(host.indices.length + decal.indices.length);
  });

  it('keeps two decals distinct when the skin samples the same clamped texel everywhere', () => {
    function square(size: number, x: number, z: number, material: number) {
      const geometry = new PlaneGeometry(size, size).translate(x, 0, z);
      const mesh = fromGeometry(geometry), appearance = surfaceAppearance(geometry, mesh.indices);
      appearance.materials.fill(material);
      geometry.dispose();
      return { ...mesh, appearance };
    }
    const host = square(10, 0, 0, 0);
    host.appearance.attributes.uv.array.fill(1.25);
    const eyes = combineMeshParts(square(2, -2, .05, 1), square(2, 2, .05, 1));
    const map = { pixels: Uint8ClampedArray.of(255, 255, 255, 255), width: 1, height: 1, channel: 0,
      matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], wrapS: 1001, wrapT: 1001, flipY: false, srgb: true };
    const result = bakeRepairTextures(combineMeshParts(host, eyes), [
      { color: [1, 1, 1], transparent: false, unlit: true, vertexColors: false, opacity: 1, map },
      { color: [1, 1, 1], transparent: true, unlit: true, vertexColors: false, opacity: 1,
        map: { ...map, width: 3, pixels: Uint8ClampedArray.of(0,0,0,0, 0,0,0,255, 0,0,0,0) } },
    ]);
    expect(result.mesh.indices.length).toBe(host.indices.length);
    const patch = result.patches[0];
    expect(patch.atlas).toBe(true);
    function brightnessAt(x: number) {
      const triangle = new Triangle(), weights = new Vector3();
      for (let face = 0; face < 2; face++) {
        faceAt(result.mesh, face, triangle).getBarycoord(new Vector3(x, 0, 0), weights);
        if (Math.min(weights.x, weights.y, weights.z) < 0) continue;
        const uv = result.mesh.appearance!.attributes.uv;
        return patch.pixels[pixelAt(patch, interpolatedAttribute(uv, face, 0, weights), interpolatedAttribute(uv, face, 1, weights))];
      }
      throw Error('Point missed the face');
    }
    expect(brightnessAt(-2)).toBeLessThan(80);
    expect(brightnessAt(2)).toBeLessThan(80);
    expect(brightnessAt(0)).toBe(255);
    expect(host.appearance.attributes.uv.array.every(v => v === 1.25)).toBe(true);
  });

  it('keeps both colors inside a reconstructed triangle crossing a material seam', async () => {
    const source: MeshData = {
      positions: Float32Array.of(-1, -1, 0, 0, -1, 0, 0, 1, 0, -1, 1, 0, 1, -1, 0, 1, 1, 0),
      indices: Uint32Array.of(0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2),
      appearance: { attributes: {}, materials: Int32Array.of(0, 0, 1, 1) },
    };
    const output = { positions: Float32Array.of(-.8, -.8, .01, .8, -.8, .01, 0, .8, .01), indices: Uint32Array.of(0, 1, 2) };
    const atlas = (await bakeRepairAtlas(source, output, ([ [1, 0, 0], [0, 1, 0] ] as [number, number, number][]).map(color => ({
      color, vertexColors: false, transparent: false, opacity: 1, unlit: true,
    })), [], 2))!;
    expect(atlas.mesh.appearance.materials).toEqual(Int32Array.of(2));
    expect(atlas.texture.pixels.some((value, i) => i % 4 === 0 && value === 255)).toBe(true);
    expect(atlas.texture.pixels.some((value, i) => i % 4 === 1 && value === 255)).toBe(true);
  });
});
