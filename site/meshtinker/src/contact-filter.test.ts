import { Triangle } from 'three';
import { expect, it } from 'vitest';
import { surfaceCrossings } from './surface-crossings';

it('keeps every crossing found by exhaustive triangle tests after a refit', () => {
  // Adjacent, duplicate, coplanar, nearly coplanar and transverse faces in
  // the same leaves. Move the second sheet through the first between sweeps.
  const positions: number[] = [], indices: number[] = [];
  for (let sheet = 0; sheet < 2; sheet++) {
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
      const v = positions.length / 3;
      positions.push(x + .17 * sheet, y + .09 * sheet, sheet * (x - 2) * 1e-5);
      if (x < 4 && y < 4) indices.push(v, v + 1, v + 5, v + 1, v + 6, v + 5);
    }
  }
  indices.push(...indices.slice(0, 3));
  const coords = Float64Array.from(positions);
  const search = surfaceCrossings(coords, Uint32Array.from(indices));
  const a = new Triangle(), b = new Triangle();
  try {
    expect(search.filter).toBeDefined();
    for (const slope of [0, .3, -.7]) {
      for (let v = 25; v < 50; v++) coords[v * 3 + 2] += slope * (v % 5 - 2);
      const actual = new Set<number>(), reference = new Set<number>();
      const faces = indices.length / 3;
      search.findCrossings((i, j) => { actual.add(i * faces + j); return false; });
      for (let i = 0; i < faces; i++) {
        search.readTriangle(i, a);
        for (let j = i + 1; j < faces; j++) {
          search.readTriangle(j, b);
          if (search.trianglesCross(a, b, i, j)) reference.add(i * faces + j);
        }
      }
      expect(reference.size).toBeGreaterThan(1);
      expect(actual).toEqual(reference);
    }
  } finally { search.dispose(); }
});
