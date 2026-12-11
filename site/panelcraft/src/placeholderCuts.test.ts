import {expect, it} from 'vitest';
import {boolean, bounds, circle, components, rect} from '../../cutcharm/src/geometry';
import {compile, makePart, makePlaceholder, readProject, type Part, type Project} from './model';

const pose = (z = 0, tiltY = 0) => ({z, tiltX: 0, tiltY});
const panel = (name: string, z: number) => ({
  ...makePart(name, [rect(0, 0, 1, 1)], 60, 40, null), pose: pose(z),
});
const scene = (parts: Part[]): Project => ({version: 1, joinery: 'overlap', stockFits: [], parts});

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
