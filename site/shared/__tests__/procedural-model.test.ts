import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { snapshotForSlicing } from '../../slicestack/src/geometry/snapshot';
import { sliceMesh } from '../../slicestack/src/geometry/sliceMesh';
import { DEFAULT_SLICE_SETUP } from '../../slicestack/src/geometry/types';
import { defaultPrimitiveParameters, makePrimitive, type Primitive } from '../procedural-model';
import { defaultPose, defaultSmoothing, validModelRecipe } from '../model-recipe';

const solids = ['rosette', 'twisted-loft', 'terrain-tile', 'spiral-shell', 'gyroid'] as const satisfies readonly Primitive[];

describe('procedural solids', () => {
  it.each(solids)('%s produces a closed, consistently oriented mesh and usable cross-sections', id => {
    const parameters = defaultPrimitiveParameters(id);
    expect(validModelRecipe({ source: { kind: 'procedural', id, parameters }, pose: defaultPose,
      smoothing: defaultSmoothing, orientation: [0, 0, 0, 1] })).toBe(true);
    const geometry = makePrimitive(id, parameters);
    const position = geometry.getAttribute('position');
    expect(position.array.every(Number.isFinite)).toBe(true);
    const indices = geometry.getIndex()!.array;
    const edges = new Map<number, { count: number; direction: number }>();
    let volume = 0;
    const u = new Vector3(), v = new Vector3(), w = new Vector3();
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      for (const [from, to] of [[a, b], [b, c], [c, a]]) {
        const key = Math.min(from, to) * position.count + Math.max(from, to);
        const edge = edges.get(key) ?? { count: 0, direction: 0 };
        edge.count++;
        edge.direction += from < to ? 1 : -1;
        edges.set(key, edge);
      }
      u.fromBufferAttribute(position, a);
      v.fromBufferAttribute(position, b);
      w.fromBufferAttribute(position, c);
      volume += u.dot(v.cross(w)) / 6;
    }
    expect([...edges.values()].every(edge => edge.count === 2 && edge.direction === 0)).toBe(true);
    expect(volume).toBeGreaterThan(0);
    const slices = sliceMesh(snapshotForSlicing(geometry, DEFAULT_SLICE_SETUP));
    expect(slices.layers.filter(layer => !layer.valid).map(layer => layer.index + 1)).toEqual([]);
    expect(slices.pieceCount).toBeGreaterThan(0);
    if (id === 'twisted-loft') expect(slices.layers.every(layer => layer.pieces.length === 1 && layer.pieces[0].holes.length === 1)).toBe(true);
    geometry.dispose();
  });

  it('uses the terrain seed consistently and varies the surface across seeds', () => {
    const defaults = defaultPrimitiveParameters('terrain-tile');
    const sample = (terrainSeed: number) => {
      const mesh = makePrimitive('terrain-tile', { ...defaults, terrainSeed });
      const positions = mesh.getAttribute('position').array;
      mesh.dispose();
      return positions;
    };
    const first = sample(7);
    expect(sample(7).every((value, i) => value === first[i])).toBe(true);
    expect(sample(8).some((value, i) => value !== first[i])).toBe(true);
  });
});
