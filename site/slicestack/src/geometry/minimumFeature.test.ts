import { describe, expect, it } from 'vitest';
import { signedArea } from './contours';
import { filterMinimumFeature } from './minimumFeature';
import type { Point2, SlicePiece } from './types';

const piece = (id: string, outer: Point2[], holes: Point2[][] = []): SlicePiece => ({
  id, outer, holes, areaMm2: Math.abs(signedArea(outer)) - holes.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0),
});

describe('minimum cut feature', () => {
  it('removes a closed spike and a tiny loose piece while retaining the broad silhouette', () => {
    const pointed = piece('1.1', [[0, 0], [8, 0], [8, 3.9], [11, 4], [8, 4.1], [8, 8], [0, 8]]);
    const tiny = piece('1.2', [[12, 0], [12.2, 0], [12.2, .2], [12, .2]]);
    const input = [pointed, tiny];
    const filtered = filterMinimumFeature(input, .5, 1e-5, 0);
    expect(filtered.beforeWidthFilter).toBe(input);
    expect(filtered.pieces).toHaveLength(1);
    expect(Math.max(...filtered.pieces[0].outer.map(([x]) => x))).toBeLessThan(8.15);
    expect(filtered.pieces[0].areaMm2).toBeGreaterThan(63);
    expect(filterMinimumFeature(input, 0, 1e-5, 0).pieces).toBe(input);
  });

  it('splits a long narrow neck and preserves a real hole in a surviving piece', () => {
    const connected = piece('2.1', [
      [0, 0], [4, 0], [4, 1.9], [7, 1.9], [7, 0], [11, 0], [11, 4], [7, 4], [7, 2.1], [4, 2.1], [4, 4], [0, 4],
    ], [[[1, 1], [1, 3], [3, 3], [3, 1]]]);
    const filtered = filterMinimumFeature([connected], .5, 1e-5, 1);
    expect(filtered.pieces.map(part => part.id)).toEqual(['2.1', '2.2']);
    expect(filtered.pieces.reduce((total, part) => total + part.holes.length, 0)).toBe(1);
    expect(filtered.pieces.reduce((total, part) => total + part.areaMm2, 0)).toBeLessThan(connected.areaMm2);
  });
});
