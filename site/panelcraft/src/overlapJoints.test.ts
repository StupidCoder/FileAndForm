import {describe, expect, it} from 'vitest';
import {Vector2, Vector3} from 'three';
import {translationSnaps} from './assemblyPlacement';
import {bounds, boolean, components, localOutline, offset, rect} from '../../cutcharm/src/geometry';
import {shapeLayer} from '../../cutcharm/src/model';
import {compile, makeAssembly, makePart, readProject, type Part, type Project} from './model';
import {createWalls} from './walls';
import {exportSvg} from './cutPages';
import {faceDesign, panelFacePaths} from './panelInlays';
import {createPanelShape} from './panelDesign';
import {relativePose} from './position';
import {deletePart} from './sceneParts';
import type {Face} from './scoring';

const rectangle = [rect(0, 0, 1, 1)];
const pose = (z = 0, tiltX = 0, tiltY = 0) => ({z, tiltX, tiltY});
const scene = (parts: Part[]): Project => ({version: 1, stockFits: [], joinery: 'overlap', parts});

describe('overlap construction', () => {
  it.each([1, -1] as const)('scores a face glue joint on receiving face %s only while touching', (targetFace: Face) => {
    const target = {...makePart('Backer', rectangle, 60, 40, null), pose: pose()};
    const sourceFace = targetFace === 1 ? -1 : 1;
    const source = {...makePart('Emblem', rectangle, 12, 8, null), pose: pose(targetFace === 1 ? -3 : 3)};
    const project = readProject(JSON.stringify({...scene([target, source]),
      faceGlues: [{source: source.id, target: target.id, sourceFace, targetFace}]}));
    const first = compile(project);
    expect(first.overlaps).toHaveLength(0);
    expect(first.issues).toEqual([]);
    const score = first.byId.get(target.id)!.scores[0];
    expect(score).toMatchObject({source: source.id, face: targetFace});
    expect(bounds(score.paths)).toEqual({x: -6, y: -4, w: 12, h: 8});
    const pass = targetFace === 1 ? 'front' : 'back';
    expect(exportSvg(first, pass)).toContain('inkscape:label="Score ' + pass + '"');
    expect(exportSvg(first, pass === 'front' ? 'back' : 'front')).not.toContain('inkscape:label="Score ');
    const slid = compile({...project, parts: [target, {...source, u: 10}]});
    expect(bounds(slid.byId.get(target.id)!.scores[0].paths).x).toBe(4);
    const separated = compile({...project, parts: [target, {...source, pose: pose(targetFace === 1 ? -4 : 4)}]});
    expect(separated.byId.get(target.id)!.scores).toEqual([]);
    expect(separated.issues).toMatchObject([{id: source.id, clearance: true}]);
    expect(deletePart(project, source).faceGlues).toEqual([]);
  });

  it('creates a joint only for overlap and exposes the interior and exterior differently', () => {
    const floor = {...makePart('Floor', rectangle, 60, 40, null), pose: pose()};
    const wall = {...makePart('Wall', rectangle, 60, 30, null), v: -20, pose: pose(-15, 90)};
    const joined = compile(scene([floor, wall]));
    const floorPiece = joined.byId.get(floor.id)!;
    const wallPiece = joined.byId.get(wall.id)!;
    expect(joined.overlaps).toHaveLength(1);
    expect(joined.issues).toEqual([]);
    expect(bounds(panelFacePaths(wallPiece, 'front')).h).toBe(27);
    expect(bounds(panelFacePaths(wallPiece, 'back')).h).toBe(30);
    expect(bounds(panelFacePaths(floorPiece, 'front')).h).toBe(37);
    expect(bounds(panelFacePaths(floorPiece, 'back')).h).toBe(40);
    expect(boolean(wallPiece.paths, wallPiece.designPaths, 'difference')).toEqual([]);
    expect(boolean(floorPiece.paths, floorPiece.designPaths, 'difference')).toEqual([]);
    const contact = compile(scene([floor, {...wall, pose: pose(-18, 90)}]));
    expect(contact.overlaps).toHaveLength(0);
    expect(contact.issues).toEqual([]);
  });

  it('cuts oblique finger notches through a flush edge while preserving inset slots', () => {
    const top = {...makePart('Top', rectangle, 120, 80, null), id: 'b', pose: pose(0, -10)};
    const side = {...makePart('Side', rectangle, 80, 60, null), id: 'a', u: -57, angle: 90, pose: pose(0, 90)};
    const initial = compile(scene([top, side]));
    const relative = initial.byId.get(side.id)!.world.clone().invert().multiply(initial.byId.get(top.id)!.world);
    const cutSide = (lip: number, overhang = 0) => {
      const end = 40 + overhang;
      const outline = [[-40, -3 - lip - 0.0005], [end, -3 - lip + 0.0008], [end, 35], [-40, 35]]
        .map(([y, z]) => {
          const point = new Vector3(0, y, z).applyMatrix4(relative);
          return {X: point.x, Y: point.y};
        });
      return compile(scene([top, {...side, orderedDesign: true, design: [createPanelShape('Side', [outline], 'add')]}]));
    };
    const flush = cutSide(0);
    expect(flush.overlaps[0]?.type).toBe('finger joint');
    expect(flush.byId.get(side.id)!.paths).toHaveLength(1);
    expect(flush.byId.get(side.id)!.paths[0].length).toBeGreaterThan(4);
    const inset = cutSide(0.1);
    expect(inset.overlaps[0]?.type).toBe('tabs and slots');
    expect(inset.byId.get(side.id)!.paths.length).toBeGreaterThan(1);

    const pastEnd = (overhang: number) => {
      const paths = cutSide(0, overhang).byId.get(side.id)!.paths.map(ring => ring.map(({X, Y}) => {
        const point = new Vector3(X, Y, 0).applyMatrix4(relative.clone().invert());
        return {X: point.y, Y: point.z};
      }));
      return boolean(paths, [rect(40.003, -2.8, 0.012, 2.6)], 'intersection');
    };
    expect(pastEnd(0.018)).toEqual([]);
    expect(pastEnd(0.1)).not.toEqual([]);
  });

  it('sends the uncovered front rim of a stacked panel to InlayFit', () => {
    const backer = {...makePart('Backer', rectangle, 60, 40, null), pose: pose()};
    const emblem = {...makePart('Emblem', rectangle, 24, 24, backer.id), pose: pose(-3)};
    const cap = {...makePart('Cap', rectangle, 18, 18, emblem.id), pose: pose(-3)};
    const piece = compile(scene([backer, emblem, cap])).byId.get(emblem.id)!;

    expect(panelFacePaths(piece, 'back')).toEqual([]);
    const [rim] = components(faceDesign(piece, 'front').panelOutline!);
    expect(rim).toHaveLength(2);
    expect(bounds([rim[0]])).toEqual({x: 0, y: 0, w: 24, h: 24});
    expect(bounds([rim[1]])).toEqual({x: 3, y: 3, w: 18, h: 18});
  });

  it('keeps parenting independent of joints and retains a collision for an oblique overlap', () => {
    const floor = {...makePart('Floor', rectangle, 60, 40, null), pose: pose()};
    const wall = {...makePart('Wall', rectangle, 30, 30, floor.id), pose: pose(-12, 45)};
    const previous = compile(scene([floor, wall]));
    const moved = compile(scene([{...floor, u: 10}, wall]));
    const worldPosition = (model: typeof previous) => new Vector3().setFromMatrixPosition(model.byId.get(wall.id)!.world);
    expect(worldPosition(moved).x - worldPosition(previous).x).toBeCloseTo(10);
    expect(previous.overlaps).toHaveLength(0);
    expect(previous.issues.some(issue => issue.other === wall.id || issue.other === floor.id)).toBe(true);
  });

  it('reparents a rotated panel in place, then moves its descendants with its new parent', () => {
    const parent = {...makePart('Parent', rectangle, 30, 20, null), u: 50, v: 10, angle: -33, pose: pose(-8, 24, 16)};
    const child = {...makePart('Child', rectangle, 20, 15, null), u: 12, v: -16, angle: 61, pose: pose(-22, 40, -26)};
    const leaf = {...makePart('Leaf', rectangle, 10, 10, child.id), u: 8, pose: pose(-15, 10, 4)};
    const original = compile(scene([parent, child, leaf]));
    const movedChild = {...child, ...relativePose(original.byId.get(child.id)!, original.byId.get(parent.id)),
      parent: parent.id};
    const reparented = compile(scene([parent, movedChild, leaf]));
    for (const id of [child.id, leaf.id]) {
      const expected = original.byId.get(id)!.world.elements;
      reparented.byId.get(id)!.world.elements.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 5));
    }
    const changed = compile(scene([{...parent, angle: 40, pose: pose(6, -30, 78)}, movedChild, leaf]));
    const local = (model: typeof original) => model.byId.get(parent.id)!.world.clone().invert()
      .multiply(model.byId.get(leaf.id)!.world).elements;
    expect(changed.byId.get(leaf.id)!.world.elements).not.toEqual(reparented.byId.get(leaf.id)!.world.elements);
    local(changed).forEach((value, i) => expect(value).toBeCloseTo(local(reparented)[i], 5));
  });

  it('snaps a move arrow from a partial overlap to a full-thickness joint', () => {
    const floor = {...makePart('Floor', rectangle, 65, 42.25, null), u: 5.6, pose: pose(-0.09649104)};
    const wall = {...makePart('Wall', rectangle, 65, 42.25, floor.id), u: -31.58177038,
      pose: pose(-13.52932853, 0, 90)};
    const model = compile(scene([floor, wall]));
    expect(model.issues).toHaveLength(1);
    expect(model.overlaps).toHaveLength(0);
    const origin = new Vector3().setFromMatrixPosition(model.byId.get(wall.id)!.world);
    const snap = translationSnaps(model, wall, new Set(), origin, 'X', p => new Vector2(p.x * 4, p.y * 4));
    const result = snap(origin.clone().add(new Vector3(1.8, 0, 0)));
    expect(result?.name).toBe('Floor');
    expect(result!.position.x - floor.u).toBeCloseTo(-29.5);
    expect(result!.position.y).toBeCloseTo(origin.y);
    const aligned = compile(scene([floor, {...wall, u: result!.position.x - floor.u}]));
    expect(aligned.overlaps).toHaveLength(1);
    expect(aligned.issues).toEqual([]);
  });

  it('snaps panels with the same parent and different assembly membership', () => {
    const group = makeAssembly('Corpus', null);
    const floor = {...makePart('Floor', rectangle, 60, 40, group.id), pose: pose()};
    const front = {...makePart('Front', rectangle, 60, 30, group.id),
      owner: group.id, v: -22, pose: pose(-15, 90)};
    const model = compile(scene([group, floor, front]));
    const origin = new Vector3().setFromMatrixPosition(model.byId.get(front.id)!.world);
    const projectPoint = (p: Vector3) => new Vector2(p.z * 4, p.y * 4);
    const aim = origin.clone().setZ(-23.7);
    const snap = translationSnaps(model, front, new Set(), origin, 'Z', projectPoint);
    expect(snap(aim)?.name).toBe('Floor');
    expect(snap(aim)!.position.z).toBeCloseTo(-23);
    const hidden = translationSnaps(model, front, new Set([floor.id]), origin, 'Z', projectPoint);
    expect(hidden(aim)).toBeUndefined();
  });

  it('generates a reversible cross-lap and exposes disabled overlaps as collisions', () => {
    const a = {...makePart('Divider A', rectangle, 60, 30, null), id: 'a', v: -1.5, pose: pose(-15, 90)};
    const b = {...makePart('Divider B', rectangle, 60, 30, null), id: 'b', u: 1.5, angle: 90, pose: pose(-15, 90)};
    const project = scene([a, b]);
    const original = compile(project);
    expect(original.overlaps[0]?.type).toBe('cross-lap');
    expect(original.issues).toEqual([]);
    const key = original.overlaps[0].key;
    const flipped = compile({...project, overlapOverrides: {[key]: {flip: true}}});
    expect(flipped.byId.get(a.id)!.paths).not.toEqual(original.byId.get(a.id)!.paths);
    expect(flipped.issues).toEqual([]);
    const disabled = compile({...project, overlapOverrides: {[key]: {disabled: true}}});
    expect(disabled.overlaps).toEqual([]);
    expect(disabled.overlapCandidates).toMatchObject([{key, type: 'cross-lap', pitch: original.overlaps[0].pitch}]);
    expect(disabled.issues).toHaveLength(1);
  });

  it.each([0, 5])('joins both bent wall seams on a heart with %s mm inset', inset => {
    const outline = localOutline({...shapeLayer('heart'), size: 120, heartProfile: 'adjustable',
      heartTipAngle: 90, heartSideCurvature: 0});
    const box = bounds(outline);
    const floor = {...makePart('Heart', outline, box.w, box.h, null), pose: pose()};
    const project = scene([floor]);
    const walls = createWalls(project, compile(project).pieces[0], 0, [], inset);
    const model = compile(readProject(JSON.stringify(walls.project)));
    const seams = model.overlaps.filter(joint => joint.a.part.bend && joint.b.part.bend);
    expect(seams.map(joint => joint.type)).toEqual(['finger joint', 'finger joint']);
    expect(model.issues).toEqual([]);
    expect(seams.every(joint => joint.cuts.every(paths => paths.length > 0))).toBe(true);
    for (const wall of model.pieces.filter(piece => piece.part.bend)) {
      expect(components(wall.paths)).toHaveLength(1);
      expect(wall.kerfs?.length ?? 0).toBeGreaterThan(0);
    }
    const disabled = compile({...walls.project, overlapOverrides: {[seams[0].key]: {disabled: true}}});
    expect(disabled.overlaps).toHaveLength(2);
    expect(disabled.issues).toHaveLength(1);
  });

  it('joins a fitted heart rim to the straight and bent sections despite a small alignment error', () => {
    const outline = localOutline({...shapeLayer('heart'), size: 120, heartProfile: 'adjustable',
      heartTipAngle: 90, heartSideCurvature: 0});
    const box = bounds(outline);
    const floor = {...makePart('Heart', outline, box.w, box.h, null), pose: pose()};
    const project = scene([floor]);
    const walls = createWalls(project, compile(project).pieces[0]);
    const lid = {...makePart('Lid', outline, box.w, box.h, null), pose: pose(-35), u: 0.0215};
    const hole = offset(outline, -8).map(ring => ring.map(({X, Y}) => ({
      X: X - box.x - box.w / 2, Y: Y - box.y - box.h / 2,
    })));
    lid.design = [createPanelShape('Opening', hole, 'subtract')];
    const aligned = compile({...project, parts: [...walls.project.parts, lid]});
    const lidJoints = aligned.overlaps.filter(joint => joint.b.part.id === lid.id);
    expect(lidJoints).toHaveLength(2);
    expect(lidJoints.map(joint => joint.cuts[0].length)).toEqual([7, 7]);
    expect(aligned.issues).toEqual([]);

    const shifted = compile({...project, parts: [...walls.project.parts, {...lid, u: 0.5}]});
    expect(shifted.issues.some(issue => issue.id === lid.id || issue.other === lid.id)).toBe(true);
  });

  it('generates box joints and follows an inset lid after save and reopen', () => {
    const base = {...makePart('Floor', rectangle, 65, 42.25, null), pose: pose()};
    const initial = scene([base]);
    const walls = createWalls(initial, compile(initial).pieces[0]);
    const lid = {...makePart('Lid', rectangle, 65, 42.25, base.id), pose: pose(-31)};
    const project = {...walls.project, parts: [...walls.project.parts, lid]};
    function at(z: number) {
      return compile(readProject(JSON.stringify({...project, parts: project.parts.map(p => p === lid
        ? {...p, pose: pose(z)} : p)})));
    }
    const saved = at(-31);
    expect(saved.overlaps).toHaveLength(12);
    expect(saved.issues).toEqual([]);
    expect(saved.overlaps.filter(j => [j.a.part.id, j.b.part.id].includes(lid.id)).map(j => j.type))
      .toEqual(Array(4).fill('tabs and slots'));
    expect(exportSvg(at(-26))).not.toBe(exportSvg(saved));
    const lifted = at(-48);
    expect(lifted.overlaps).toHaveLength(8);
    expect(lifted.issues).toEqual([]);
    expect(exportSvg(at(-31))).toBe(exportSvg(saved));
  });
});
