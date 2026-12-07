import {describe, expect, it} from 'vitest';
import {Vector2} from 'three';
import {rect} from '../../cutcharm/src/geometry';
import {compile, makeAssembly, makePart} from './model';
import {arrowDelta, placementSnaps, rotationStops} from './assemblyPlacement';

const profile = [rect(0, 0, 1, 1)];

describe('Assembly placement', () => {
  it('snaps an L corner in the coordinates of a rotated assembly mounted on a wall', () => {
    const base = makePart('Base', profile, 160, 120, null);
    const wall = makePart('Wall', profile, 100, 100, base.id);
    const group = {...makeAssembly('Cage', null, wall.id), angle: 27, face: -1 as const, v: -40};
    const side = {...makePart('Side', profile, 60, 25, group.id), owner: group.id};
    const end = {...makePart('End', profile, 30, 25, group.id), owner: group.id, angle: 90, u: 35, v: 22};
    const model = compile({version: 1, parts: [base, wall, group, side, end], allowance: 0});
    const result = placementSnaps(model, end, new Set())(-6.1, -5.1, 1);
    expect(result?.name).toBe('Side');
    expect(result?.u).toBeCloseTo(28.5, 8);
    expect(result?.v).toBeCloseTo(16.5, 8);
    expect(placementSnaps(model, end, new Set([side.id]))(-6.1, -5.1, 1)).toBeUndefined();
    expect(placementSnaps(model, group, new Set())(5, 5, 1)?.name).not.toBe('End');
  });

  it('aligns rotation to oblique neighboring walls and releases outside the snap tolerance', () => {
    const base = makePart('Base', profile, 160, 120, null);
    const side = {...makePart('Side', profile, 60, 25, base.id), angle: 32};
    const end = makePart('End', profile, 30, 25, base.id);
    const model = compile({version: 1, parts: [base, side, end], allowance: 0});
    const angle = rotationStops(model, end, new Set());
    expect(angle(122.3)).toBeCloseTo(122, 8);
    expect(angle(44)).toBe(45);
    expect(angle(51)).toBe(51);
    expect(rotationStops(model, end, new Set([side.id]))(122.3)).toBe(120);
  });

  it('follows screen direction with mounting axes swapped or reversed', () => {
    const u = new Vector2(0, -2),
      v = new Vector2(-2, 0);
    expect(arrowDelta('ArrowUp', u, v, 5)).toEqual({u: 5, v: 0});
    expect(arrowDelta('ArrowRight', u, v, 1)).toEqual({u: 0, v: -1});
  });
});
