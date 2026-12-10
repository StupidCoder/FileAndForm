import {expect, it} from 'vitest';
import {rect} from '../../cutcharm/src/geometry';
import {verificationGroupColors, verifyAssembly} from './assemblyVerification';
import {compile, makeAssembly, makePart, type Project} from './model';
import {createWalls} from './walls';

const rectangle = [rect(0, 0, 1, 1)];

it('checks a nested unit separately, then moves its members together into the next assembly', () => {
  const box = makeAssembly('Box', null);
  const cage = makeAssembly('Cage', box.id, box.id);
  const base = {...makePart('Base', rectangle, 60, 40, null), parent: cage.id, pose: {z: 0, tiltX: 0, tiltY: 0}};
  const wall = {...makePart('Wall', rectangle, 45, 28, cage.id), v: -20, pose: {z: -14, tiltX: 90, tiltY: 0}};
  const support = {...makePart('Carrier', rectangle, 60, 40, null), parent: box.id, pose: {z: 3, tiltX: 0, tiltY: 0}};
  const project: Project = {version: 1, joinery: 'overlap', stockFits: [], parts: [box, cage, base, wall, support]};
  const plan = verifyAssembly(compile(project));
  expect(plan.status).toBe('verified');
  expect(plan.steps.slice(0, 2).map(step => step.scope)).toEqual(['Cage', 'Cage']);
  expect(plan.steps[0].scopeParts).toEqual([base.id, wall.id]);
  expect(plan.steps[1].scopeParts).toBe(plan.steps[0].scopeParts);
  expect(plan.steps[2].scopeParts).toEqual([base.id, wall.id, support.id]);
  expect(plan.steps.find(step => step.label === 'Cage')?.moving).toEqual([base.id, wall.id]);
});

it('stops at a blocker even though the finished cut paths have no collisions', () => {
  const floor = {...makePart('Floor', rectangle, 65, 42.25, null), id: 'floor', pose: {z: 0, tiltX: 0, tiltY: 0}};
  const base: Project = {version: 1, joinery: 'overlap', stockFits: [], parts: [floor]};
  const {project} = createWalls(base, compile(base).pieces[0]);
  const plate = {...makePart('Oversized plate', rectangle, 91.32, 69.11, null), id: 'plate',
    pose: {z: -22.99, tiltX: 0, tiltY: 0}};
  const scene = compile({...project, parts: [...project.parts, plate]});
  expect(scene.issues).toEqual([]);
  const plan = verifyAssembly(scene);
  expect(plan.status).toBe('blocked');
  expect(plan.steps[0]?.blockers?.length).toBeGreaterThan(0);
  expect(plan.steps[0]?.stop).toBeGreaterThan(0);
  expect(plan.steps[0]?.stop).toBeLessThan(1);
});

it('colors jointed and glued pieces together and gives a loose part its own color', () => {
  const box = makeAssembly('Box', null);
  const base = {...makePart('Base', rectangle, 60, 40, box.id), pose: {z: 0, tiltX: 0, tiltY: 0}};
  const wall = {...makePart('Wall', rectangle, 45, 28, box.id), v: -20, pose: {z: -14, tiltX: 90, tiltY: 0}};
  const badge = {...makePart('Badge', rectangle, 10, 10, base.id), u: -12, pose: {z: -3, tiltX: 0, tiltY: 0}};
  const loose = {...makePart('Loose', rectangle, 10, 10, base.id), u: 12, pose: {z: -3, tiltX: 0, tiltY: 0}};
  const project: Project = {version: 1, joinery: 'overlap', stockFits: [], parts: [box, base, wall, badge, loose],
    faceGlues: [{source: badge.id, target: base.id, sourceFace: -1, targetFace: 1}]};
  const scene = compile(project);
  const colors = verificationGroupColors(scene);
  expect(colors.get(base.id)).toBeDefined();
  expect(colors.get(base.id)).toBe(colors.get(wall.id));
  expect(colors.get(base.id)).toBe(colors.get(badge.id));
  expect(colors.get(loose.id)).not.toBe(colors.get(base.id));
  const disabled = compile({...project, overlapOverrides: {[scene.overlaps[0].key]: {disabled: true}}});
  expect(verificationGroupColors(disabled).get(wall.id)).not.toBe(verificationGroupColors(disabled).get(base.id));
});

it('builds a cabinet and a glued lid separately before placing the lid as a unit', () => {
  const box = makeAssembly('Box', null);
  const lid = makeAssembly('Lid assembly', null);
  const base = {...makePart('Base', rectangle, 60, 40, box.id), pose: {z: 0, tiltX: 0, tiltY: 0}};
  const wall = {...makePart('Wall', rectangle, 45, 28, box.id), v: -20, pose: {z: -14, tiltX: 90, tiltY: 0}};
  const rear = {...wall, id: 'rear-wall', name: 'Rear wall', v: 20, angle: 180};
  const lower = {...makePart('Lower lid', rectangle, 30, 25, lid.id), pose: {z: -29, tiltX: 0, tiltY: 0}};
  const middle = {...makePart('Lid', rectangle, 40, 35, lid.id), pose: {z: -32, tiltX: 0, tiltY: 0}};
  const star = {...makePart('Star', rectangle, 10, 10, lid.id), pose: {z: -35, tiltX: 0, tiltY: 0}};
  const project: Project = {version: 1, joinery: 'overlap', stockFits: [],
    parts: [box, base, wall, rear, lid, middle, star, lower],
    faceGlues: [
      {source: star.id, target: middle.id, sourceFace: -1, targetFace: 1},
      {source: lower.id, target: middle.id, sourceFace: 1, targetFace: -1},
    ]};
  const plan = verifyAssembly(compile(project));
  expect(plan.status).toBe('verified');
  const boxSteps = plan.steps.slice(0, 3);
  expect(boxSteps.map(step => step.scope)).toEqual(['Box', 'Box', 'Box']);
  const lidSteps = plan.steps.slice(3, 6);
  expect(lidSteps.map(step => step.moving)).toEqual([[lower.id], [middle.id], [star.id]]);
  expect(lidSteps.map(step => step.placed)).toEqual([[], [lower.id], [lower.id, middle.id]]);
  expect(new Set(plan.steps.at(-1)?.moving)).toEqual(new Set([lower.id, middle.id, star.id]));
  expect(new Set(plan.steps.at(-1)?.placed)).toEqual(new Set([base.id, wall.id, rear.id]));
});
