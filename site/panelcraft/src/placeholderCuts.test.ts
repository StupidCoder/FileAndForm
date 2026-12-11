import {expect, it} from 'vitest';
import {boolean, bounds, circle, components, rect} from '../../cutcharm/src/geometry';
import {compile, makePart, makePlaceholder, readProject, type Part, type Project} from './model';
import {faceDesign, panelFacePaths} from './panelInlays';
import {createPanelShape} from './panelDesign';
import {deletePart} from './sceneParts';

const pose = (z = 0, tiltY = 0) => ({z, tiltX: 0, tiltY});
const panel = (name: string, z: number) => ({
  ...makePart(name, [rect(0, 0, 1, 1)], 60, 40, null), pose: pose(z),
});
const scene = (parts: Part[]): Project => ({version: 1, joinery: 'overlap', stockFits: [], parts});

it('reuses unchanged cut outlines when a cutter moves and invalidates the paths it affects', () => {
  const cut = panel('Cut panel', 0);
  const untouched = {...panel('Other panel', 0), u: 100};
  const cutter = {...makePlaceholder('cylinder', null), width: 10, height: 8, pose: pose(0), cutPanels: true};
  const before = compile(scene([cut, untouched, cutter]));
  const after = compile(scene([cut, untouched, {...cutter, u: 4}]));
  const paths = (model: typeof before, part: Part) => model.byId.get(part.id)!.paths;
  expect(paths(after, untouched)).toBe(paths(before, untouched));
  expect(paths(after, cutter)).toBe(paths(before, cutter));
  expect(paths(after, cut)).not.toBe(paths(before, cut));
  const hole = (model: typeof before) => bounds(components(paths(model, cut))[0].slice(1));
  expect(hole(after).x - hole(before).x).toBeCloseTo(4);
  const edited = {...untouched, design: [createPanelShape('New hole', [circle(2)], 'subtract')]};
  const changed = compile(scene([cut, edited, {...cutter, u: 4}]));
  expect(components(paths(changed, edited))[0]).toHaveLength(2);
  expect(components(paths(before, untouched))[0]).toHaveLength(1);
});

it('cuts a hex head and thread only through the stock each reaches', () => {
  const sheets = [0, -3, -6, -9].map((z, i) => panel('Panel ' + i, z));
  const screw: Part = {...makePlaceholder('screw', sheets[3].id), thickness: 4, cutPanels: true,
    pose: pose(0, 180), screwHead: {shape: 'hex', diameter: 8, thickness: 3}};
  const project = readProject(JSON.stringify(scene([...sheets, screw])));
  const model = compile(project);
  const holes = sheets.map(sheet => components(model.byId.get(sheet.id)!.paths)[0].slice(1));
  expect(holes[0]).toHaveLength(0);
  expect(holes[1]).toHaveLength(1);
  expect(holes[2]).toHaveLength(1);
  expect(holes[3]).toHaveLength(1);
  expect(bounds(holes[1]).w).toBeCloseTo(4, 1);
  expect(bounds(holes[2]).w).toBeCloseTo(4, 1);
  expect(bounds(holes[3]).w).toBeCloseTo(8, 1);
  expect(holes[3][0]).toHaveLength(6);
  expect(model.issues).toEqual([]);
  const uncut = compile({...project, parts: [...sheets, {...screw, cutPanels: false}]});
  expect(components(uncut.byId.get(sheets[3].id)!.paths)[0]).toHaveLength(1);
  expect(uncut.issues.some(issue => issue.clearance)).toBe(true);
});

it('cuts both sheets reached by a partially inserted dowel and carries a tilted cutter across the slab', () => {
  const sheets = [panel('Bottom', 0), panel('Top', -3)];
  const dowel = {...makePlaceholder('dowel', null), pose: pose(0), thickness: 4, cutPanels: true};
  const straight = compile(scene([...sheets, dowel]));
  for (const sheet of sheets) expect(components(straight.byId.get(sheet.id)!.paths)[0]).toHaveLength(2);
  expect(straight.issues).toEqual([]);

  const tilted = compile(scene([sheets[0], {...dowel, pose: pose(2, 45), thickness: 10}]));
  const cut = tilted.byId.get(sheets[0].id)!.placeholderOpenings!;
  expect(bounds(cut).w).toBeGreaterThan(8);
  expect(bounds(cut).h).toBeCloseTo(4, 1);
  expect(tilted.issues).toEqual([]);
});

it('preserves gaps in a hollow, compound placeholder', () => {
  const sheet = panel('Panel', 0);
  const cutter: Part = {...makePlaceholder('cylinder', null), cutPanels: true, width: 12, height: 12, pose: pose(0),
    paths: [circle(6), circle(2).reverse()], primitives: [
      {kind: 'box', name: 'Offset block', width: 2, height: 2, thickness: 6, x: 10, y: 0, z: 0, angle: 0},
    ]};
  const model = compile(scene([sheet, cutter]));
  const cut = model.byId.get(sheet.id)!.placeholderOpenings!;
  expect(components(cut)).toHaveLength(2);
  expect(boolean(cut, [rect(-0.5, -0.5, 1, 1)], 'intersection')).toEqual([]);
  expect(model.issues.filter(issue => issue.clearance)).toEqual([]);
});

it('cuts a six-sided opening for an embedded nut without leaving a center island', () => {
  const sheet = panel('Panel', 0);
  const nut = {...makePlaceholder('nut', sheet.id), pose: pose(-1), cutPanels: true};
  const model = compile(readProject(JSON.stringify(scene([sheet, nut]))));
  const result = components(model.byId.get(sheet.id)!.paths);
  expect(result).toHaveLength(1);
  expect(result[0]).toHaveLength(2);
  expect(result[0][1]).toHaveLength(6);
  expect(model.issues).toEqual([]);
});

it('applies each placeholder clearance per side without increasing its reach', () => {
  const sheet = panel('Panel', 0);
  const untouched = panel('Next sheet', -3);
  const screw = {...makePlaceholder('dowel', null), u: -20, thickness: 3, pose: pose(),
    cutPanels: true, cutClearance: 0.2};
  const plug = {...makePlaceholder('box', null), width: 4, height: 4, u: 10, thickness: 3, pose: pose(),
    cutPanels: true, cutClearance: 10};
  const model = compile(readProject(JSON.stringify(scene([sheet, untouched, screw, plug]))));
  const holes = components(model.byId.get(sheet.id)!.placeholderOpenings!);
  expect(holes).toHaveLength(2);
  expect(bounds(holes[0]).w).toBeCloseTo(24.02);
  expect(bounds(holes[1]).w).toBeCloseTo(4.42);
  expect(model.byId.get(untouched.id)!.placeholderOpenings).toBeUndefined();
  expect(bounds(model.byId.get(plug.id)!.paths).w).toBe(4);
  expect(model.issues).toEqual([]);
});

it('covers only the chosen veneer face and flags hardware through that face without changing the stock cuts', () => {
  const sheet = panel('Panel', 0);
  const screw: Part = {...makePlaceholder('screw', sheet.id), cutPanels: true, thickness: 4, pose: pose(-2),
    screwHead: {shape: 'hex', diameter: 7, thickness: 1}};
  const project = scene([sheet, screw]);
  const unmasked = compile(project).byId.get(sheet.id)!;
  const cover = {panel: sheet.id, source: screw.id, opening: 0, side: 'back'} as const;
  const saved = readProject(JSON.stringify({...project, veneerCovers: [cover]}));
  const model = compile(saved);
  const piece = model.byId.get(sheet.id)!;
  expect(piece.paths).toEqual(unmasked.paths);
  expect(faceDesign(piece, 'back').panelOutline).toHaveLength(1);
  expect(faceDesign(piece, 'front').panelOutline).toHaveLength(2);
  expect(piece.veneerOpenings?.[0].faces.back).toMatchObject({covered: true, protrudes: false});
  expect(model.issues).toEqual([]);

  const protruding = compile({...saved, parts: [sheet, {...screw, pose: pose(-0.5)}]});
  expect(protruding.byId.get(sheet.id)!.veneerOpenings?.[0].faces.back)
    .toMatchObject({covered: true, protrudes: true});
  expect(protruding.issues).toContainEqual({id: sheet.id, other: screw.id, clearance: true, veneerFace: 'back',
    message: '{other} protrudes through this veneer face.'});
  expect(deletePart(saved, screw).veneerCovers).toEqual([]);
});

it('keeps intentional design holes and the other openings of a moving compound placeholder', () => {
  const sheet = {...panel('Panel', 0),
    design: [createPanelShape('Existing hole', [circle(1, -8, 0)], 'subtract')]};
  const compound: Part = {...makePlaceholder('cylinder', null), u: -8, width: 6, height: 6,
    thickness: 3, cutPanels: true, pose: pose(), primitives: [
      {kind: 'box', name: 'Plug', width: 3, height: 3, thickness: 3, x: 16, y: 0, z: 0, angle: 0},
    ]};
  const veneerCovers = [{panel: sheet.id, source: compound.id, opening: 0, side: 'front'}] as const;
  for (const shift of [0, 0.5]) {
    const model = compile({...scene([sheet, {...compound, u: compound.u + shift}]), veneerCovers: [...veneerCovers]});
    const piece = model.byId.get(sheet.id)!;
    expect(piece.veneerOpenings?.map(opening => opening.faces.front?.covered)).toEqual([true, false]);
    const front = panelFacePaths(piece, 'front');
    expect(boolean(front, [rect(-8.2, -0.2, 0.4, 0.4)], 'intersection')).toEqual([]);
    expect(boolean(front, [rect(7.8 + shift, -0.2, 0.4, 0.4)], 'intersection')).toEqual([]);
    expect(components(front)[0]).toHaveLength(3);
  }
});
