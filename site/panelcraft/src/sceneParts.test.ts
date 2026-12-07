import {describe, expect, it} from 'vitest';
import {compile, example, makeAssembly, readProject} from './model';
import {orderedLayers} from './layers';
import {deletePart, deletionBlock, includeMembers, moveScenePart} from './sceneParts';

describe('Scene tree actions', () => {
  it('hides owned descendants without hiding separate assemblies mounted on the same wall', () => {
    const {parts} = example('Nested cabinet');
    const id = (name: string) => parts.find((p) => p.name === name)!.id;
    const wall = id('Left wall');
    expect(includeMembers(parts, [wall])).toEqual(new Set([wall]));
    const cabinet = includeMembers(parts, [id('Electronics module')]);
    expect(cabinet.has(id('HDD cage'))).toBe(true);
    expect(cabinet.has(id('Hard drive'))).toBe(true);
    expect(cabinet.has(id('Speaker module'))).toBe(false);
  });

  it('removes a nested assembly as a unit and keeps referenced supports', () => {
    const project = example('Nested cabinet');
    const wall = project.parts.find((p) => p.name === 'Left wall')!;
    expect(deletePart(project, wall)).toBe(project);
    const cage = project.parts.find((p) => p.name === 'HDD cage')!;
    const after = deletePart(project, cage);
    expect(after.parts.some((p) => ['Hard drive', 'HDD cage'].includes(p.name))).toBe(false);
    expect(after.parts.some((p) => p.name === 'Electronics module')).toBe(true);
    const saved = JSON.stringify(after);
    expect(JSON.stringify(readProject(saved))).toBe(saved);
  });

  it('reconnects the layers on either side of a removed spacer', () => {
    const project = example('Screen panel');
    const stack = project.parts.find((p) => p.stack)!;
    const [back, spacer, next] = orderedLayers(project, stack.id);
    expect(deletionBlock(project, back)).toBeTruthy();
    const after = deletePart(project, spacer);
    expect(readProject(JSON.stringify(after)).parts.find((p) => p.id === next.id)!.parent).toBe(back.id);
  });

  it('reorders siblings without changing mounts and rejects dropping a group into its descendant', () => {
    const project = example('Nested cabinet');
    const [base, left, right] = project.parts;
    const reordered = moveScenePart(project, right.id, {owner: null, before: left.id});
    expect(reordered.parts.slice(0, 3)).toEqual([base, right, left]);
    expect(moveScenePart(reordered, right.id, {owner: null, before: left.id})).toBe(reordered);
    const group = project.parts.find((p) => p.name === 'Electronics module')!;
    const cage = project.parts.find((p) => p.name === 'HDD cage')!;
    expect(moveScenePart(project, group.id, {owner: cage.id, before: null})).toBe(project);
    expect(moveScenePart(project, base.id, {owner: group.id, before: null})).toBe(project);
  });

  it('preserves cabinet positions, screw holes and slots when reorganizing a mounted module', () => {
    const project = example('Nested cabinet');
    const original = compile(project);
    const cage = project.parts.find((p) => p.name === 'HDD cage')!;
    const speaker = project.parts.find((p) => p.name === 'Speaker module')!;
    for (const [source, owner] of [
      [cage.id, speaker.id],
      [cage.id, null],
      [speaker.id, cage.id],
    ] as const) {
      const moved = readProject(JSON.stringify(moveScenePart(project, source, {owner, before: null})));
      expect(moved.parts.find((p) => p.id === source)!.owner).toBe(owner);
      const scene = compile(moved);
      for (const before of original.byId.values()) {
        const after = scene.byId.get(before.part.id)!;
        after.world.elements.forEach((v, i) => expect(v).toBeCloseTo(before.world.elements[i], 8));
        expect(after.slots).toEqual(before.slots);
        expect(after.screwHoles).toEqual(before.screwHoles);
      }
    }
  });

  it('keeps cuts aligned when grouping on a rotated support and when releasing the part again', () => {
    const project = example('Nested cabinet');
    const source = project.parts.find((p) => p.name === 'Cage left wall')!;
    const group = makeAssembly('Wall group', source.owner);
    project.parts.push(group);
    const into = moveScenePart(project, source.id, {owner: group.id, before: null});
    expect(into.parts.find((p) => p.id === group.id)!.parent).toBe(source.parent);
    expect(into.parts.find((p) => p.id === source.id)!.parent).toBe(group.id);
    const mounted = {
      ...into,
      parts: into.parts.map((p) =>
        p.id === group.id ? {...p, angle: 35, u: 15, v: -8, face: -1 as const} : p
      ),
    };
    const before = compile(mounted);
    const out = moveScenePart(mounted, source.id, {owner: null, before: null});
    const after = compile(readProject(JSON.stringify(out)));
    expect(after.byId.get(source.id)!.part.owner).toBeNull();
    after.byId
      .get(source.id)!
      .world.elements.forEach((v, i) =>
        expect(v).toBeCloseTo(before.byId.get(source.id)!.world.elements[i], 8)
      );
    expect(after.supportFor(after.byId.get(source.id)!.part)?.part.id).toBe(
      before.supportFor(source)?.part.id
    );
  });

  it('keeps a free assembly on its original plane when nested under a mounted assembly', () => {
    const project = example('Nested cabinet');
    const free = makeAssembly('Free module', null);
    free.u = 33;
    project.parts.push(free);
    const owner = project.parts.find((p) => p.name === 'HDD cage')!.id;
    const moved = readProject(JSON.stringify(moveScenePart(project, free.id, {owner, before: null})));
    expect(compile(moved).byId.get(free.id)!.world.elements).toEqual(
      compile(project).byId.get(free.id)!.world.elements
    );
  });
});
