import {expect, it} from 'vitest';
import {rect} from '../../cutcharm/src/geometry';
import {verifyAssembly} from './assemblyVerification';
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
