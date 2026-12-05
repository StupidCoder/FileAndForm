import { IcosahedronGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { bounds, fromGeometry, weld } from './mesh';
import { operate } from './operations';
import { hasSelfIntersections } from './mesh-intersections';

describe('printable surface styles', () => {
  const geometry = new IcosahedronGeometry(20, 8);
  const model = weld(fromGeometry(geometry));
  geometry.dispose();

  it('uses fewer folded panels as panel size increases and shades each panel flat', async () => {
    const paper = async (size: number) => {
      const result = await operate(model, { kind: 'papercraft', settings: { size }, materials: [] });
      expect(result).toMatchObject({ kind: 'mesh', diagnostics: { open: 0, branching: 0, solids: 1 } });
      if (result.kind !== 'mesh') throw Error('Expected paper geometry');
      expect(hasSelfIntersections(result.mesh)).toBe(false);
      const normals = result.mesh.appearance!.attributes.normal.array;
      for (let i = 0; i < normals.length; i += 9) for (let axis = 0; axis < 3; axis++) {
        expect(normals[i + axis]).toBeCloseTo(normals[i + 3 + axis], 5);
        expect(normals[i + axis]).toBeCloseTo(normals[i + 6 + axis], 5);
      }
      return result.diagnostics.triangles;
    };
    expect(await paper(23)).toBeLessThan(await paper(10));
  });

  it('models raised stitches in the exported solid and responds to yarn thickness', async () => {
    const knit = async (thickness: number) => {
      const result = await operate(model, { kind: 'knit', settings: { size: 12, thickness }, materials: [] });
      expect(result).toMatchObject({ kind: 'mesh', diagnostics: { open: 0, branching: 0, solids: 1 } });
      if (result.kind !== 'mesh') throw Error('Expected knitted geometry');
      expect(hasSelfIntersections(result.mesh)).toBe(false);
      expect(result.repairTextures?.[0].finish).toBe('yarn');
      expect(result.mesh.appearance!.attributes.color.array.length).toBe(result.mesh.indices.length * 3);
      return bounds(result.mesh);
    };
    const fine = await knit(25), thick = await knit(43);
    expect(fine.max.y).toBeGreaterThan(bounds(model).max.y);
    expect(thick.max.x - thick.min.x).toBeGreaterThan(fine.max.x - fine.min.x);
  }, 60000);
});
