import { describe, expect, it } from 'vitest';
import { BoxGeometry, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bounds, edgeIssues, fromGeometry } from './mesh';
import { operate } from './operations';

const cube = fromGeometry(new BoxGeometry(50, 40, 30));
const settings = { yaw: 25, tilt: 32, offset: 2, pin: true, diameter: 5, depth: 4, clearance: .2, across: 1, up: -1 };

describe('MeshTinker geometry', () => {
  it('welds the seams of a box and preserves its dimensions when subdividing', async () => {
    const result = await operate(cube, { kind: 'subdivide' });
    expect(result.kind).toBe('mesh');
    if (result.kind !== 'mesh') throw Error('Expected the subdivided mesh');
    expect(result.diagnostics).toEqual({ triangles: 48, open: 0, branching: 0, solids: 1 });
    expect(bounds(result.mesh)).toEqual(bounds(cube));
  });

  it('detects an open box and can wrap its remaining faces into a closed solid', async () => {
    const open = { ...cube, indices: cube.indices.slice(0, -6) };
    const inspection = await operate(open, { kind: 'inspect' });
    expect(inspection).toMatchObject({ diagnostics: { open: 4, solids: null } });
    const result = await operate(open, { kind: 'repair', detail: 48, shell: true });
    expect(result).toMatchObject({ kind: 'mesh', diagnostics: { open: 0, branching: 0, solids: 1 } });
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
    const result = await operate(sphere, { kind: 'simplify', percent: 45, error: .3 });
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

  it('rejects a socket with an insufficient wall and a plane outside the stock', async () => {
    await expect(operate(cube, { kind: 'cut', settings: { ...settings, depth: 50 } })).rejects.toThrow('break through a wall');
    await expect(operate(cube, { kind: 'cut', settings: { ...settings, offset: 500 } })).rejects.toThrow('Move the plane');
  });
});
