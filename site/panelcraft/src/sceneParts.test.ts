import {describe, expect, it} from 'vitest';
import {rect} from '../../cutcharm/src/geometry';
import {compile, example, makeAssembly, makePart, makePlaceholder, readProject, type Project} from './model';
import {assemblyCopyPosition} from './assemblyPlacement';
import {pairKey} from './joinery';
import {orderedLayers} from './layers';
import {copyAssembly, deletePart, deletionBlock, includeMembers, moveScenePart, syncLinkedAssemblies} from './sceneParts';

describe('Scene tree actions', () => {
  it('keeps linked assembly contents and joint settings in sync with their source', () => {
    const pose = {z: 0, tiltX: 0, tiltY: 0};
    const group = {...makeAssembly('Group', null), pose, angle: 30};
    const nested = {...makeAssembly('Nested', group.id, group.id), pose, u: 12};
    const panel = {...makePart('Panel', [rect(0, 0, 10, 10)], 20, 20, nested.id), owner: nested.id, pose};
    const lid = {...panel, id: 'lid', name: 'Lid', pose: {...pose, z: 3}, profileSource: panel.id};
    const screw = {...makePlaceholder('screw', panel.id), owner: nested.id, pose, cutPanels: true};
    const outside = makePart('Outside', [rect(0, 0, 10, 10)], 20, 20, null);
    const project: Project = {
      version: 1, joinery: 'overlap', stockFits: [],
      parts: [group, nested, panel, lid, screw, outside],
      faceGlues: [{source: lid.id, sourceFace: -1, target: panel.id, targetFace: 1}],
      veneerCovers: [{panel: panel.id, source: screw.id, opening: 0, side: 'back'}],
      overlapOverrides: {[pairKey(panel.id, lid.id)]: {flip: true, pitch: 8},
        [pairKey(panel.id, outside.id)]: {disabled: true}},
    };
    const compiled = compile(project);
    const position = assemblyCopyPosition(compiled, group);
    for (const linked of [false, true]) {
      const {project: copied, root} = copyAssembly(project, group, includeMembers(project.parts, [group.id]),
        linked ? 'Group clone' : 'Group copy', linked, position);
      const validated = readProject(JSON.stringify(copied));
      const [copyRoot, copyNested, copyPanel, copyLid, copyScrew] = validated.parts.slice(project.parts.length);
      expect(copyRoot.id).toBe(root);
      expect(Math.hypot(copyRoot.u - group.u, copyRoot.v - group.v)).toBeGreaterThan(20);
      expect(copyNested.parent).toBe(root);
      expect(copyPanel.parent).toBe(copyNested.id);
      expect(copyScrew.parent).toBe(copyPanel.id);
      expect(copyPanel.profileSource).toBeUndefined();
      expect(copyLid.profileSource).toBe(copyPanel.id);
      expect(copyScrew.profileSource).toBeUndefined();
      expect(validated.faceGlues?.[1]).toMatchObject({source: copyLid.id, target: copyPanel.id});
      expect(validated.veneerCovers?.[1]).toMatchObject({source: copyScrew.id, panel: copyPanel.id});
      expect(validated.overlapOverrides?.[pairKey(copyPanel.id, copyLid.id)]).toEqual({flip: true, pitch: 8});
      expect(validated.overlapOverrides?.[pairKey(copyPanel.id, outside.id)]).toBeUndefined();
      if (linked) {
        const attachment = {source: copyLid.id, sourceFace: 1, target: outside.id, targetFace: -1} as const;
        const attached = readProject(JSON.stringify({
          ...validated, faceGlues: [...validated.faceGlues!, attachment],
        }));
        expect(attached.faceGlues?.filter(glue => glue.source === copyLid.id).map(glue => glue.target).sort())
          .toEqual([copyPanel.id, outside.id].sort());
        const removedOriginal = syncLinkedAssemblies({
          ...attached, faceGlues: attached.faceGlues!.filter(glue => glue.source !== lid.id),
        });
        expect(removedOriginal?.faceGlues).toEqual([attachment]);
      }
      const newMember = {...makePart('New panel', panel.paths, 20, 20, nested.id), owner: nested.id, pose, u: 40};
      const movedRoot = {...copyRoot, u: copyRoot.u + 30};
      const modified = {
        ...validated,
        parts: [...validated.parts.map(p => p.id === panel.id
          ? {...p, width: 24, u: 7, angle: 22, thickness: 4} : p.id === root ? movedRoot : p), newMember],
        overlapOverrides: {...validated.overlapOverrides, [pairKey(panel.id, lid.id)]: {flip: true, pitch: 10}},
        faceGlues: validated.faceGlues?.filter(glue => glue.source !== lid.id),
      };
      const updated = syncLinkedAssemblies(modified)!;
      const reopened = readProject(JSON.stringify(updated));
      expect(reopened.parts.find(p => p.id === root)?.u).toBe(movedRoot.u);
      expect(reopened.parts.some(p => p.name === newMember.name && p.owner === copyNested.id)).toBe(linked);
      expect(reopened.parts.find(p => p.id === copyPanel.id)).toMatchObject({
        u: linked ? 7 : panel.u, angle: linked ? 22 : panel.angle, thickness: linked ? 4 : panel.thickness,
      });
      expect(reopened.overlapOverrides?.[pairKey(copyPanel.id, copyLid.id)]?.pitch).toBe(linked ? 10 : 8);
      expect(reopened.faceGlues?.some(glue => glue.source === copyLid.id)).toBe(!linked);
      const scene = compile(reopened);
      expect(scene.byId.get(copyPanel.id)?.part.width).toBe(linked ? 24 : 20);
      expect(scene.byId.get(copyLid.id)?.part.width).toBe(linked ? 24 : 20);
      const originalWorld = scene.byId.get(panel.id)!.world.elements;
      const copiedWorld = scene.byId.get(copyPanel.id)!.world.elements;
      if (linked) {
        expect(copiedWorld[12] - originalWorld[12]).toBeCloseTo(movedRoot.u - group.u);
        expect(copiedWorld[14] - originalWorld[14]).toBeCloseTo(movedRoot.v - group.v);
        expect(copiedWorld.slice(0, 12)).toEqual(originalWorld.slice(0, 12));
        const deleted = syncLinkedAssemblies(deletePart(reopened, lid))!;
        expect(deleted.parts.some(p => p.id === copyLid.id)).toBe(false);
      }
    }
  });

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
