import {describe, expect, it} from 'vitest';
import {Matrix4, Vector2, Vector3} from 'three';
import {rect} from '../../cutcharm/src/geometry';
import {compile, makeAssembly, makePart} from './model';
import {arrowDelta, placementSnaps, rotationStops, translationSnaps} from './assemblyPlacement';
import {createPanelShape} from './panelDesign';
import {relativePose} from './position';

const profile = [rect(0, 0, 1, 1)];

describe('Assembly placement', () => {
  it('snaps an oblique outside face to both side edges on the active axis', () => {
    const body = makeAssembly('Body', null);
    const lid = {...makePart('Top', profile, 120, 80, body.id), owner: body.id,
      pose: {z: 0, tiltX: -10, tiltY: 0}};
    const sides = [-58.5, 58.5].map((u, i) => ({
      ...makePart(i ? 'Right side' : 'Left side', profile, 80, 60, body.id), owner: body.id,
      u, angle: 90, pose: {z: 0, tiltX: 90, tiltY: 0},
    }));
    const project = {version: 1 as const, joinery: 'overlap' as const, stockFits: [], parts: [body, lid, ...sides]};
    const initial = compile(project);
    const top = initial.byId.get(lid.id)!;
    const thickness = lid.thickness;
    const walls = sides.map(side => {
      const piece = initial.byId.get(side.id)!;
      const relative = piece.world.clone().invert().multiply(top.world);
      const profile = [[[-40, -thickness - 0.02], [40, -thickness - 0.02], [40, 35], [-40, 35]]
        .map(([y, z]) => {
          const point = new Vector3(0, y, z).applyMatrix4(relative);
          return {X: point.x, Y: point.y};
        })];
      return {...side, orderedDesign: true, design: [createPanelShape(side.name, profile, 'add')]};
    });
    const model = compile({...project, parts: [body, lid, ...walls]});
    const origin = new Vector3().setFromMatrixPosition(top.world);
    const projectPoint = (p: Vector3) => new Vector2(p.z * 4, p.y * 4);
    const raw = origin.clone().add(new Vector3(0, 0.2, 0));
    const snap = translationSnaps(model, lid, new Set(), origin, 'Y', projectPoint)(raw);
    expect(snap?.flush?.edges).toHaveLength(4);
    const shift = snap!.position.clone().sub(origin);
    expect(shift.x).toBe(0);
    expect(shift.z).toBe(0);
    const inverse = top.world.clone().setPosition(snap!.position).invert();
    for (const point of snap!.flush!.edges) expect(point.clone().applyMatrix4(inverse).z).toBeCloseTo(-thickness, 3);
    expect(translationSnaps(model, lid, new Set([walls[0].id]), origin, 'Y', projectPoint)(raw)?.flush?.edges)
      .toHaveLength(2);
    expect(translationSnaps(model, lid, new Set(), origin, 'X', projectPoint)(raw)?.flush).toBeUndefined();
    expect(translationSnaps(model, lid, new Set(), origin, 'Y', projectPoint)(origin.clone().add(new Vector3(0, 5, 0)))?.flush)
      .toBeUndefined();
    expect(translationSnaps(model, lid, new Set(), origin, 'Y', projectPoint)(origin.clone().add(new Vector3(0, 0, 200)))?.flush)
      .toBeUndefined();
    const tangent = new Vector3(0, 1, 0).transformDirection(top.world);
    const normal = new Vector3(0, 0, 1).transformDirection(top.world);
    const moveInPlane = translationSnaps(model, lid, new Set(), origin, 'YZ', projectPoint);
    const offset = (along: number) => origin.clone().addScaledVector(tangent, along).addScaledVector(normal, 0.2);
    const corner = moveInPlane(offset(1.25))!;
    expect(corner.flush?.endAligned).toBe(true);
    expect(corner.position.x).toBe(origin.x);
    expect(corner.position.clone().sub(origin).dot(tangent)).toBeCloseTo(0, 3);
    expect(corner.position.clone().sub(origin).dot(normal)).toBeCloseTo(-0.02, 3);
    const faceOnly = moveInPlane(offset(5))!;
    expect(faceOnly.flush?.endAligned).toBe(false);
    expect(faceOnly.position.clone().sub(origin).dot(tangent)).toBeCloseTo(5, 3);

    // The short plate can meet either profile corner, but only one end
    // coincides with a perpendicular plate that it needs to join.
    const shorter = {...lid, height: 79.98};
    const mate = makePart('End plate', profile, 120, 30, body.id);
    const mateWorld = top.world.clone().multiply(
      new Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 39.99, 5),
    );
    const located = {...mate, ...relativePose({...top, world: mateWorld}, initial.byId.get(body.id))};
    const withMate = compile({...project, parts: [body, shorter, ...walls, located]});
    const seat = translationSnaps(withMate, shorter, new Set(), origin, 'YZ', projectPoint);
    for (const approach of [-1.25, 1.25]) {
      const snapped = seat(offset(approach))!;
      expect(snapped.flush?.endAligned).toBe(true);
      expect(snapped.position.clone().sub(origin).dot(tangent)).toBeCloseTo(0, 3);
    }

    // The mate's edge stops 0.018 mm before the side profile. Match its
    // actual edge so the shorter panel and mate have full-thickness overlap.
    const shortMateWorld = mateWorld.clone().setPosition(new Vector3(0, 39.99, 11.998).applyMatrix4(top.world));
    const shortMate = {...mate, ...relativePose({...top, world: shortMateWorld}, initial.byId.get(body.id))};
    const shortMateProject = {...project, parts: [body, shorter, ...walls, shortMate]};
    const shortMateScene = compile(shortMateProject);
    const toMate = translationSnaps(shortMateScene, shorter, new Set(), origin, 'YZ', projectPoint)(offset(1.25))!;
    expect(toMate.name).toBe(shortMate.name);
    expect(toMate.position.clone().sub(origin).dot(normal)).toBeCloseTo(-0.002, 3);
    expect(toMate.position.clone().sub(origin).dot(tangent)).toBeCloseTo(0, 3);
    const placed = {...shorter, ...relativePose({...top, world: top.world.clone().setPosition(toMate.position)}, initial.byId.get(body.id))};
    const joined = compile({...shortMateProject, parts: [body, placed, ...walls, shortMate]});
    expect(joined.overlaps.some(({a, b}) =>
      [a.part.id, b.part.id].includes(shortMate.id) && [a.part.id, b.part.id].includes(placed.id))).toBe(true);
  });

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
