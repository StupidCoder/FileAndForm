import {describe, expect, it} from 'vitest';
import {rect} from '../../cutcharm/src/geometry';
import {compile, makePart} from './model';
import {gripPoint, resizedPanel, resizeFrame, resizeGrips, resizeTargets} from './assemblyResize';

const paths = [rect(0, 0, 1, 1)];
const base = makePart('Base', paths, 120, 120, null);
const wall = makePart('Wall', paths, 60, 25, base.id);

describe('Assembly resize', () => {
  it('finds the base end across the wall mid-plane, including when its corners are distant', () => {
    const scene = compile({version: 1, parts: [base, wall], allowance: 0});
    const piece = scene.byId.get(wall.id)!;
    const frame = resizeFrame(piece)!;
    const right = resizeGrips[4];
    const targets = resizeTargets(scene, piece, new Set());
    const snapped = resizedPanel(wall, frame, right, 29.4, -10, targets, 1, 1)!;
    expect(snapped).toMatchObject({fields: {width: 90, height: 25, u: 15, v: 0}, snapName: 'Base'});
    const hidden = resizeTargets(scene, piece, new Set([base.id]));
    expect(resizedPanel(wall, frame, right, 29.4, -10, hidden, 1, 1)?.fields.width).toBe(89.4);
  });

  it('snaps a shelf end to the face of a side panel even when the perimeter is far away', () => {
    const shelf = {...makePart('Shelf', paths, 124, 30, null), pose: {z: 0, tiltX: 0, tiltY: 0}};
    const side = {...makePart('Side', paths, 140, 180, null), u: 60.00031,
      pose: {z: 0, tiltX: 0, tiltY: 90}};
    const project = {version: 1 as const, joinery: 'overlap' as const, stockFits: [], parts: [shelf, side]};
    const scene = compile(project);
    const piece = scene.byId.get(shelf.id)!;
    const frame = resizeFrame(piece)!;
    const targets = resizeTargets(scene, piece, new Set());
    const right = resizeGrips[4];
    const snapped = resizedPanel(shelf, frame, right, -2.4, 0, targets, 1, 1)!;
    expect(snapped).toMatchObject({fields: {width: 122.00031}, snapName: 'Side'});
    const resized = compile({...project, parts: [{...shelf, ...snapped.fields}, side]});
    expect(resized.overlaps).toHaveLength(1);
    expect(resized.issues).toEqual([]);
    const hidden = resizeTargets(scene, piece, new Set([side.id]));
    expect(resizedPanel(shelf, frame, right, -2.4, 0, hidden, 1, 1)?.snapName).toBe('');
  });

  it('keeps the opposite world corner fixed for all eight handles on a rotated reverse face', () => {
    const panel = {...wall, u: 8, v: -13, angle: -31, face: -1 as const, flat: true};
    const scene = (p: typeof panel) => compile({version: 1, parts: [base, p], allowance: 0}).byId.get(p.id)!;
    const before = scene(panel);
    const frame = resizeFrame(before)!;
    for (const grip of resizeGrips) {
      const opposite = resizeGrips.find((g) => g.x === -grip.x && g.y === -grip.y)!;
      const anchor = gripPoint(frame, opposite, 0).applyMatrix4(before.world);
      const {fields} = resizedPanel(panel, frame, grip, 6, -3, [], 0, 0)!;
      expect(fields.width).toBe(panel.width + grip.x * 6);
      expect(fields.height).toBe(panel.height - grip.y * 3);
      const after = scene({...panel, ...fields});
      expect(
        gripPoint(resizeFrame(after)!, opposite, 0).applyMatrix4(after.world).distanceTo(anchor)
      ).toBeLessThan(1e-7);
    }
  });
});
