import {describe, expect, it} from 'vitest';
import {boolean, pathData, rect, transform} from '../../cutcharm/src/geometry';
import {compile, example, exportSvg, makePart, outline, readProject, type Part} from './model';
import {composePanel, createPanelShape} from './panelDesign';
import {copyPart, detachProfile, resolveProfile} from './profiles';
import {deletePart} from './sceneParts';

function cabinet() {
  const project = example('Empty base');
  const base = project.parts[0];
  const wall = makePart('Original', [rect(0, 0, 1, 1)], 60, 40, base.id);
  wall.tabWidth = 8;
  wall.u = -24;
  wall.angle = 90;
  project.parts.push(wall);
  const clone = copyPart(project, wall, 'Other wall', true);
  clone.u = 24;
  project.parts.push(clone);
  return {project, wall, clone, base};
}

const profile = (p: Part) => composePanel(outline(p), p.design, p.orderedDesign);

describe('linked panel profiles', () => {
  it('updates both cut profiles and scores while generating joints for the individual wall', () => {
    const {project, wall, clone} = cabinet();
    const before = exportSvg(compile(project));
    const bracket = makePart('Bracket', [rect(0, 0, 1, 1)], 12, 9, clone.id);
    Object.assign(bracket, {v: -12, tabWidth: 5});
    project.parts.push(bracket);
    const opening = createPanelShape('Vent', [rect(9, -22, 8, 4)], 'subtract');
    const score = createPanelShape('Mark', [rect(-16, -24, 6, 3)], 'score');
    wall.width += 5;
    wall.design = [opening, score];
    clone.tabWidth = 11;
    const scene = compile(readProject(JSON.stringify(project)));
    const a = scene.byId.get(wall.id)!,
      b = scene.byId.get(clone.id)!;
    expect(b.part.width).toBe(wall.width);
    for (const piece of [a, b]) {
      expect(boolean(piece.paths, [rect(11, -21, 2, 1)], 'intersection')).toEqual([]);
      expect(piece.scores[0].paths.length).toBeGreaterThan(0);
    }
    expect(a.scores).toEqual(b.scores);
    expect(a.slots).toHaveLength(0);
    expect(b.slots).toHaveLength(1);
    expect(boolean(b.slots[0], a.paths, 'difference')).toEqual([]);
    expect(b.part.tabWidth).toBe(11);
    expect(b.world.equals(a.world)).toBe(false);
    const cuts = exportSvg(scene);
    expect(cuts).not.toBe(before);
    expect(cuts).toContain('Other wall');
    const slots = pathData(b.slots[0]);
    bracket.v -= 7;
    expect(pathData(compile(project).byId.get(clone.id)!.slots[0])).not.toBe(slots);
    expect(compile(project).byId.get(wall.id)!.paths).toEqual(a.paths);
  });

  it('keeps links through a rename, flattens clone-of-clone links, and detaches the current design', () => {
    const {project, wall, clone, base} = cabinet();
    wall.name = 'New name';
    wall.width = 74;
    wall.design = [createPanelShape('Round', [rect(2, -11, 6, 4)], 'subtract')];
    const linked = copyPart(project, clone, 'Third', true),
      duplicate = copyPart(project, clone, 'Separate');
    expect(linked.profileSource).toBe(wall.id);
    expect(duplicate.profileSource).toBeUndefined();
    expect(duplicate.width).toBe(74);
    const snapshot = detachProfile(project, clone);
    expect(snapshot.parent).toBe(base.id);
    expect(snapshot.u).toBe(24);
    const after = deletePart({...project, parts: [...project.parts, linked]}, wall);
    const reopened = readProject(JSON.stringify(after));
    expect(reopened.parts.find((p) => p.id === clone.id)?.profileSource).toBeUndefined();
    for (const part of reopened.parts.filter((p) => p.parent)) {
      expect(profile(part)).toEqual(profile(snapshot));
    }
    wall.width += 10;
    expect(snapshot.width).toBe(74);
  });

  it('retains the relative position of authored openings when mounted flat on a different support', () => {
    const {project, wall, clone} = cabinet();
    wall.design = [createPanelShape('Opening', [rect(-6, -32, 4, 6)], 'subtract')];
    const resolved = resolveProfile(project, {...clone, flat: true, parent: wall.id, angle: -48});
    expect(resolved.angle).toBe(-48);
    expect(resolved.parent).toBe(wall.id);
    const flat = transform(profile(wall), {x: 0, y: wall.height / 2, rotation: 0});
    expect(profile(resolved)).toEqual(flat);
  });

  it('rejects broken, circular and non-panel design sources in a project file', () => {
    const {project, wall, clone} = cabinet();
    for (const id of ['missing', clone.id]) {
      clone.profileSource = id;
      expect(() => readProject(JSON.stringify(project))).toThrow('Invalid panel design link.');
    }
    clone.profileSource = wall.id;
    wall.profileSource = clone.id;
    expect(() => readProject(JSON.stringify(project))).toThrow('Invalid panel design link.');
    delete wall.profileSource;
    wall.kind = 'box';
    expect(() => readProject(JSON.stringify(project))).toThrow('Invalid panel design link.');
  });
});
