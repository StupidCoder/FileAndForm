import {expect, it} from 'vitest';
import {boolean, bounds, components, localOutline, rect, star} from '../../cutcharm/src/geometry';
import {shapeLayer} from '../../cutcharm/src/model';
import {editableShapes} from './panelDesign';
import {exportSvg} from './cutPages';
import {makeAssembly, makePart, compile, readProject, type Project} from './model';
import {createWalls, assemblyHeight, resizeAssemblyHeight} from './walls';
import {panelBends, bendRange, foldedPoint} from './bends';

for (const name of ['rectangle', 'heart', 'circle'] as const)
  it('builds walls and floor joints for ' + name, () => {
    const paths =
      name === 'rectangle'
        ? [rect(0, 0, 85, 65)]
        : localOutline({
            ...shapeLayer(name === 'circle' ? 'circle' : 'heart'),
            size: 100,
            ...(name === 'heart' ? {heartProfile: 'adjustable' as const} : {}),
          });
    const box = bounds(paths),
      base = makePart('Floor', paths, box.w, box.h, null);
    const project: Project = {version: 1, parts: [base], stockFits: []};
    const source = compile(project).pieces[0];
    const next = createWalls(project, source);
    const model = compile(readProject(JSON.stringify(next.project)));
    const walls = model.pieces.filter((p) => p.part.owner === next.group.id);
    expect(walls.length).toBe(name === 'heart' ? 2 : name === 'circle' ? 1 : 4);
    expect(components(model.byId.get(base.id)!.paths)[0]).toHaveLength(1);
    expect(model.byId.get(base.id)!.slots.length).toBeGreaterThanOrEqual(walls.length);
    for (const w of walls) {
      expect(w.tabs.length).toBeGreaterThanOrEqual(1);
      if (w.part.bend) {
        const bends = panelBends(w.part.bend).map((b) => bendRange(b, w.part.thickness));
        const curvedTabs = w.tabs.filter((tab) => {
          const {x, w: width, y} = bounds([tab]);
          return y >= 0 && bends.some(([lo, hi]) => x >= lo && x + width <= hi);
        });
        expect(curvedTabs.length).toBeGreaterThan(0);
        const pitch = w.part.bend.pitch;
        const rows = [...new Set(w.kerfs!.map((line) => line[0].X))].sort((a, b) => a - b);
        for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1]).toBeCloseTo(pitch, 2);

        for (const tab of curvedTabs) {
          const {x, w: width} = bounds([tab]);
          for (const row of rows)
            expect(Math.min(Math.abs(row - x), Math.abs(row - x - width))).toBeGreaterThan(pitch * 0.24);
          expect(
            w.kerfs!.some((line) => line[0].X > x && line[0].X < x + width && line.some((p) => p.Y > 0))
          ).toBe(true);
        }
      }
    }
    if (name === 'heart') expect(exportSvg(model)).toContain('Kerf bends');
    expect(model.issues.filter((i) => !i.clearance)).toEqual([]);
    const control = assemblyHeight(model, next.group.id)!;
    const after = compile(resizeAssemblyHeight(next.project, control.ids, 50));
    expect(assemblyHeight(after, next.group.id)!.height).toBe(50);
    expect(after.byId.get(base.id)!.slots).toEqual(model.byId.get(base.id)!.slots);
  });

it('follows the outer edge only and can split a straight wall mid-edge', () => {
  const base = makePart('Floor', [rect(0, 0, 100, 80), rect(35, 25, 30, 30).reverse()], 100, 80, null);
  const project: Project = {version: 1, parts: [base]};
  const floor = compile(project).pieces[0];
  const next = createWalls(project, floor, 0, [12.5]);
  const scene = compile(next.project);
  const walls = scene.pieces.filter((p) => p.part.owner === next.group.id);
  expect(walls).toHaveLength(5);
  expect(walls.every((w) => w.tabs.length > 0)).toBe(true);
  expect(components(scene.byId.get(base.id)!.paths)[0]).toHaveLength(2);
  expect(scene.issues).toEqual([]);
});

it('wraps a rounded five-point star through tangent fillets and an optional smooth seam', () => {
  const shape = boolean([star(60, 5, 0.55)]);
  const box = bounds(shape);
  const base = makePart('Star', shape, box.w, box.h, null);
  base.design = editableShapes(base, shape).map((s) => ({...s, cornerRadius: 20}));
  base.orderedDesign = true;
  const project: Project = {version: 1, parts: [base], stockFits: []};
  const floor = compile(project).pieces[0];
  for (const [seam, splits] of [
    [0, []],
    [2, [52]],
  ] as [number, number[]][]) {
    const next = createWalls(project, floor, seam, splits);
    expect(next.closed).toBe(true);
    const model = compile(readProject(JSON.stringify(next.project)));
    const walls = model.pieces.filter((w) => w.part.owner === next.group.id);
    expect(walls).toHaveLength(1 + splits.length);
    expect(walls.reduce((sum, w) => sum + w.part.width, 0)).toBeCloseTo(251, 0);
    for (const wall of walls) {
      expect(wall.tabs.length).toBeGreaterThan(0);
      const bends = panelBends(wall.part.bend);
      expect(bends.some((b) => b.angle < 0) && bends.some((b) => b.angle > 0)).toBe(true);
    }
    expect(model.issues).toEqual([]);
    expect(exportSvg(model)).toContain('Kerf bends');
  }
});

it('seats both ends of each curved strip independently when the star is split halfway', () => {
  const shape = boolean([star(60, 5, 0.55)]);
  const box = bounds(shape);
  const base = makePart('Star', shape, box.w, box.h, null);
  base.design = editableShapes(base, shape).map((s) => ({...s, cornerRadius: 10}));
  base.orderedDesign = true;
  const project: Project = {version: 1, parts: [base], stockFits: []};
  const next = createWalls(project, compile(project).pieces[0], 0, [50]);
  const model = compile(readProject(JSON.stringify(next.project)));
  const floor = model.byId.get(base.id)!;
  const walls = model.pieces.filter((w) => w.part.owner === next.group.id);
  expect(walls).toHaveLength(2);
  expect(model.issues).toEqual([]);
  const endSlots = new Set<number>();
  for (const wall of walls) {
    const {width, thickness, bend} = wall.part;
    const tabs = wall.tabs.map((tab) => bounds([tab])).sort((a, b) => a.x - b.x);
    for (const [tab, gap] of [
      [tabs[0], width / 2 + tabs[0].x],
      [tabs.at(-1)!, width / 2 - tabs.at(-1)!.x - tabs.at(-1)!.w],
    ] as const) {
      expect(gap).toBeGreaterThanOrEqual(thickness / 2 - 0.001);
      expect(gap).toBeLessThanOrEqual(thickness + 0.001);
      const p = foldedPoint(tab.x + tab.w / 2, 0, -thickness / 2, bend!, thickness)
        .applyMatrix4(wall.world)
        .applyMatrix4(floor.world.clone().invert());
      const slot = floor.slots.findIndex(
        (paths) => boolean([rect(p.x - 0.02, p.y - 0.02, 0.04, 0.04)], paths, 'intersection').length
      );
      expect(slot).toBeGreaterThanOrEqual(0);
      endSlots.add(slot);
    }
  }
  expect(endSlots.size).toBe(4);
  expect(() => createWalls(project, compile(project).pieces[0], 0, [2])).toThrow(
    'too short for its end tabs'
  );
  expect(exportSvg(model)).toContain('Kerf bends');
});

it('measures wall inset to the outside face and cuts enclosed floor slots', () => {
  const shape = [rect(0, 0, 85, 65), rect(35, 25, 10, 10).reverse()];
  const floor = makePart('Floor', shape, 85, 65, null);
  const project: Project = {version: 1, parts: [floor], stockFits: []};
  const source = compile(project).pieces[0];
  const next = createWalls(project, source, 0, [], 5);
  const model = compile(readProject(JSON.stringify(next.project)));
  expect(model.issues).toEqual([]);
  const support = model.byId.get(floor.id)!;
  const [outside, ...holes] = components(support.paths)[0];
  expect(bounds([outside])).toEqual(bounds(source.designPaths));
  expect(holes.length).toBe(1 + support.slots.length);
  const slotBox = bounds(support.slots.flat());
  const floorBox = bounds(source.designPaths);
  expect(slotBox.x - floorBox.x).toBeCloseTo(5, 2);
  expect(slotBox.y - floorBox.y).toBeCloseTo(5, 2);
  expect(floorBox.w - slotBox.w).toBeCloseTo(10, 2);
  expect(floorBox.h - slotBox.h).toBeCloseTo(10, 2);
  expect(model.resolvedJoints).toHaveLength(4);
  expect(() => createWalls(project, source, 0, [], 40)).toThrow('inset removes or splits');
});

it('preserves both corner joints on a heart with an inset of 5 mm', () => {
  const outline = localOutline({
    ...shapeLayer('heart'),
    size: 80,
    heartProfile: 'adjustable',
    heartTipAngle: 90,
    heartSideCurvature: 0,
  });
  const box = bounds(outline);
  const floor = makePart('Heart', outline, box.w, box.h, null);
  const project: Project = {version: 1, parts: [floor], stockFits: []};
  const next = createWalls(project, compile(project).pieces[0], 0, [], 5);
  const model = compile(next.project);
  expect(model.issues).toEqual([]);
  expect(model.resolvedJoints).toHaveLength(2);
  expect(model.pieces.filter((w) => w.part.bend)).toHaveLength(2);
  const support = model.byId.get(floor.id)!;
  expect(components(support.paths)[0]).toHaveLength(support.slots.length + 1);
  expect(exportSvg(model)).toContain('Kerf bends');
});

it('moves the closing seam on a smooth perimeter', () => {
  const base = makePart('Floor', localOutline({...shapeLayer('circle'), size: 65}), 65, 65, null);
  const project: Project = {version: 1, parts: [base]};
  const floor = compile(project).pieces[0];
  const first = createWalls(project, floor),
    second = createWalls(project, floor, 25);
  expect(first.closed && second.closed).toBe(true);
  expect(first.project.parts.at(-1)!.angle).not.toEqual(second.project.parts.at(-1)!.angle);
  expect(compile(second.project).pieces.at(-1)!.tabs.length).toBeGreaterThan(0);
});

it('changes nested wall heights proportionally while keeping the foot joints and stock thickness', () => {
  const base = makePart('floor', [rect(0, 0, 90, 90)], 90, 90, null);
  const group = makeAssembly('Divider set', null, base.id);
  const nested = makeAssembly('Short dividers', group.id, group.id);
  const wall = makePart('Tall divider', [rect(0, 0, 25, 30)], 25, 30, group.id);
  wall.owner = group.id;
  wall.u = -22;
  const divider = {
    ...makePart('Short divider', [rect(0, 0, 25, 15)], 25, 15, nested.id),
    owner: nested.id,
    u: 22,
  };
  const source: Project = {version: 1, parts: [base, group, nested, wall, divider], stockFits: []};
  const scene = compile(source);
  const grip = assemblyHeight(scene, group.id)!;
  const resized = compile(resizeAssemblyHeight(source, grip.ids, 40));
  expect(resized.byId.get(wall.id)!.part.height).toBe(40);
  expect(resized.byId.get(divider.id)!.part.height).toBe(20);
  expect(resized.byId.get(divider.id)!.part.thickness).toBe(divider.thickness);
  expect(resized.byId.get(base.id)!.slots).toEqual(scene.byId.get(base.id)!.slots);
});

for (const [size, thickness, allowance] of [
  [65, 3, 0],
  [100, 3, -0.15],
  [120, 4, 0],
  [150, 3, 0.1],
]) {
  it(
    'cuts both heart seams and seats each lobe independently at ' + [size, thickness, allowance].join('/'),
    () => {
      const shape = localOutline({
        ...shapeLayer('heart'),
        size,
        heartProfile: 'adjustable',
        heartTipAngle: 90,
        heartSideCurvature: 0,
      });
      const box = bounds(shape),
        base = makePart('Heart', shape, box.w, box.h, null);
      base.thickness = thickness;
      const project: Project = {
        version: 1,
        parts: [base],
        stockFits: [{stock: base.stock, thickness, allowance}],
      };
      const created = createWalls(project, compile(project).pieces[0]);
      const result = readProject(JSON.stringify(created.project));
      const check = (project: Project) => {
        const scene = compile(project),
          floor = scene.byId.get(base.id)!;
        expect(scene.issues.filter((i) => !i.clearance)).toEqual([]);
        expect(scene.resolvedJoints).toHaveLength(2);
        for (const {joint, contact} of scene.resolvedJoints) {
          expect(contact).toBeDefined();
          const a = scene.byId.get(joint.a)!,
            b = scene.byId.get(joint.b)!;
          const baseline = compile({...project, joints: project.joints?.filter((j) => j !== joint)});
          const extended = boolean(a.paths, baseline.byId.get(joint.a)!.paths, 'difference');
          const pockets = boolean(baseline.byId.get(joint.b)!.paths, b.paths, 'difference');
          expect(extended.length).toBeGreaterThanOrEqual(2);
          expect(pockets).toHaveLength(extended.length);
          expect(bounds(extended).x).toBeCloseTo(a.part.width / 2, 2);
          expect(bounds(pockets).x).toBeCloseTo(-b.part.width / 2, 2);
          expect(bounds(extended).w).toBeGreaterThan(thickness - 0.1);
          expect(bounds(extended).w).toBeLessThan(thickness * 1.25);
          const bands = panelBends(a.part.bend).map((v) => bendRange(v, thickness));
          const lobeTabs = a.tabs.filter((tab) => {
            const {x, y, w, h} = bounds([tab]);
            return y >= 0 && h >= thickness - 0.01 && bands.some(([lo, hi]) => x >= lo && x + w <= hi);
          });
          expect(lobeTabs.length).toBeGreaterThanOrEqual(1);
          for (const tab of lobeTabs) {
            const {x, w} = bounds([tab]);
            const p = foldedPoint(x + w / 2, 0, -thickness / 2, a.part.bend!, thickness)
              .applyMatrix4(a.world)
              .applyMatrix4(floor.world.clone().invert());
            // The pocket has intermediate stations on its curved edges.
            expect(
              floor.slots.some(
                (slot) =>
                  slot[0].length > 4 &&
                  boolean([rect(p.x - 0.02, p.y - 0.02, 0.04, 0.04)], slot, 'intersection').length
              )
            ).toBe(true);
          }
        }
        expect(exportSvg(scene)).toContain('Kerf bends');
      };
      check(result);
      check(resizeAssemblyHeight(result, assemblyHeight(compile(result), created.group.id)!.ids, 44));
    }
  );
}
