import {describe, expect, it} from 'vitest';
import {Vector3} from 'three';
import {area, boolean, bounds, rect} from '../../cutcharm/src/geometry';
import {compile, cutSheets, example, exportSvg, makePart, readProject} from './model';

describe('SlotScene assemblies', () => {
  it.each(['Village', 'Organizer', 'Empty base'] as const)('exports the complete %s example by stock', (kind) => {
    const project = readProject(JSON.stringify(example(kind))),
      scene = compile(project);
    expect(scene.issues).toEqual([]);
    const layout = cutSheets(scene);
    expect(layout.sheets.flatMap((s) => s.items)).toHaveLength(project.parts.length);
    expect(exportSvg(scene)).toContain('mm" viewBox=');
  });
  it('cuts a rotated slot to measured stock thickness with a tab flush to the far face', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    base.thickness = 5;
    p.allowance = 0.15;
    const wall = makePart('Wall', [rect(0, 0, 50, 60)], 50, 60, base.id);
    Object.assign(wall, {thickness: 2, angle: 90, u: 3, v: 4, tabWidth: 14});
    p.parts.push(wall);
    const scene = compile(p);
    expect(scene.issues).toEqual([]);
    const slot = scene.byId.get(base.id)!.slots[0];
    const b = bounds(slot);
    expect(b.w).toBeCloseTo(2.15);
    expect(b.h).toBeCloseTo(14);
    expect(b.x + b.w / 2).toBeCloseTo(3);
    expect(b.y + b.h / 2).toBeCloseTo(4);
    const child = scene.byId.get(wall.id)!;
    expect(bounds(child.paths).y + bounds(child.paths).h).toBe(5);
    expect(new Vector3(0, 5, -1).applyMatrix4(child.world).y).toBeCloseTo(0);
    expect(boolean(scene.byId.get(base.id)!.paths, slot, 'intersection')).toEqual([]);
  });
  it('places a shelf on the face of a wall and carries it when that wall moves', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    const wall = makePart('Wall', [rect(0, 0, 60, 40)], 60, 40, base.id);
    const shelf = {...makePart('Shelf', [rect(0, 0, 30, 20)], 30, 20, wall.id), v: -18};
    p.parts.push(wall, shelf);
    const first = compile(p);
    expect(first.issues).toEqual([]);
    const old = new Vector3(0, 0, -shelf.thickness / 2).applyMatrix4(first.byId.get(shelf.id)!.world);
    wall.u = 15;
    wall.v = -3;
    shelf.face = -1;
    const next = compile(p),
      updated = new Vector3(0, 0, -shelf.thickness / 2).applyMatrix4(next.byId.get(shelf.id)!.world);
    expect(next.issues).toEqual([]);
    expect(updated.x - old.x).toBeCloseTo(15);
    expect(updated.y).toBeCloseTo(old.y);
    expect(updated.z).not.toBeCloseTo(old.z);
  });
  it('rejects overlapping and off-stock slots and crossing silhouettes even when the slots are separate', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    const wall = makePart('Wall', [rect(0, 0, 70, 30)], 70, 30, base.id);
    p.parts.push(wall, {...wall, id: 'divider', angle: 90});
    expect(() => exportSvg(compile(p))).toThrow('slots overlap');
    p.parts[2].u = 25;
    expect(compile(p).issues.map((i) => i.message)).toEqual(['Intersects {other}. Move or rotate one part.']);
    p.parts[2].u = 300;
    expect(() => exportSvg(compile(p))).toThrow('inside the support');
  });
  it('preserves holes and rejects detached supports and cycles on import', () => {
    const p = example('Village'),
      valid = compile(p);
    expect(valid.pieces.find((q) => q.part.name === 'Cottage')!.paths.some((r) => area(r) < 0)).toBe(true);
    p.parts[1].parent = p.parts[2].id;
    p.parts[2].parent = p.parts[1].id;
    expect(() => readProject(JSON.stringify(p))).toThrow();
  });
});
