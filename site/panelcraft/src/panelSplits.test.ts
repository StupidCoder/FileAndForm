import {describe, expect, it} from 'vitest';
import {area, boolean, bounds, clipLines, pathData, rect} from '../../cutcharm/src/geometry';
import {compile, cutSheets, example, exportSvg, readProject, splitPanel} from './model';
import {createPanelShape} from './panelDesign';
import {defaultSeam, fitsStock, fitSections, partition, validSeams} from './panelSplits';

describe('puzzle-cut panels', () => {
  it('uses the same curved seam on both pieces and retains every opening', () => {
    const paths = boolean([rect(0, 0, 180, 120)], [rect(30, 40, 12, 10)], 'difference');
    const root = partition(paths, [], []);
    const seam = defaultSeam(root.leaves[0]);
    for (const reversed of [true, false]) {
      const plan = partition(paths, [], [{...seam, reversed}]);
      expect(plan.error).toBeUndefined();
      const [a, b] = plan.leaves;
      expect(boolean(a.paths, b.paths, 'intersection')).toEqual([]);
      const joined = boolean(a.paths, b.paths);
      expect(boolean(joined, paths, 'difference')).toEqual([]);
      expect(boolean(paths, joined, 'difference')).toEqual([]);
      expect(plan.lines.get('')![0].length).toBeGreaterThan(30);
      const left = bounds(a.paths);
      expect(left.w).toBe(reversed ? 90 : 98);
    }
    const blocked = partition(paths, [], [{...seam, position: 0.2}]);
    expect(blocked.error).toBeTruthy();
  });

  it('fits a sloped cabinet profile in two axes with separate sheets and matched front/back scoring', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    base.paths = [
      [
        {X: 0, Y: 0},
        {X: 155, Y: 0},
        {X: 155, Y: 120},
        {X: 65, Y: 117},
        {X: 46, Y: 52},
        {X: 0, Y: 42},
      ],
    ];
    base.width = 155;
    base.height = 120;
    const mark = createPanelShape(
      'Score line',
      [
        [
          {X: -70, Y: -45},
          {X: 73, Y: -45},
        ],
      ],
      'score'
    );
    mark.open = true;
    base.design = [mark, {...mark, id: 'reverse', face: -1}];
    const whole = compile(p).pieces[0],
      untouched = pathData(whole.paths);
    const plan = splitPanel(whole),
      stock = {width: 85, height: 68, allowRotation: false};
    const cuts = fitSections(plan, [], stock);
    expect(cuts).toBeDefined();
    base.seams = cuts;
    p.workArea = stock;
    const scene = compile(readProject(JSON.stringify(p)));
    expect(scene.issues).toEqual([]);
    expect(pathData(scene.pieces[0].paths)).toBe(untouched);
    const parts = scene.splits.get(base.id)!.leaves;
    expect(parts.length).toBeGreaterThanOrEqual(4);
    expect(parts.every((q) => fitsStock(q, stock))).toBe(true);
    const total = (paths: typeof whole.paths) => Math.abs(paths.reduce((sum, r) => sum + area(r), 0));
    expect(parts.reduce((sum, q) => sum + total(q.paths), 0)).toBeCloseTo(total(whole.paths), 0);
    const items = cutSheets(scene).sheets.flatMap((s) => s.items);
    expect(items).toHaveLength(parts.length);
    for (const leaf of parts) {
      const only = {id: base.id, section: leaf.id},
        layout = cutSheets(scene, only);
      const svg = exportSvg(scene, 'front', only),
        back = exportSvg(scene, 'back', only);
      expect(layout.width).toBeLessThanOrEqual(stock.width + 0.001);
      expect(layout.height).toBeLessThanOrEqual(stock.height + 0.001);
      expect(svg).toContain(pathData(layout.sheets[0].items[0].paths));
      expect(back).not.toContain('inkscape:label="Cut"');
      const lines = clipLines(whole.scores[0].paths, leaf.paths);
      if (lines.length) {
        expect(back).toContain('inkscape:label="Score back"');
        expect(back).toContain('translate(' + layout.width + ' 0) scale(-1 1)');
      }
    }
  });

  it('keeps cloned walls and their generated joints independent and blocks a seam that cuts through a tab', () => {
    const project = example('Nested cabinet');
    const left = project.parts.find((p) => p.name === 'Left wall')!,
      right = project.parts.find((p) => p.name === 'Right wall')!;
    const scene = compile(project),
      wall = scene.byId.get(left.id)!;
    const root = splitPanel(wall);
    const invalid = {...defaultSeam(root.leaves[0], 'x'), position: 0.5};
    left.seams = [invalid];
    expect(() => exportSvg(compile(project))).toThrow('Move the seam');
    left.seams = fitSections(root, [], {width: 120, height: 110});
    expect(left.seams?.length).toBeGreaterThan(0);
    const divided = compile(project);
    expect(divided.issues).toEqual([]);
    expect(divided.splits.has(right.id)).toBe(false);
    expect(divided.byId.get(right.id)!.slots).toEqual(scene.byId.get(right.id)!.slots);
    expect(divided.byId.get(left.id)!.slots).toEqual(wall.slots);
  });

  it('rejects duplicate or orphaned seams and malformed stock dimensions on load', () => {
    const p = example('Empty base');
    const seam = defaultSeam(splitPanel(compile(p).pieces[0]).leaves[0]);
    expect(validSeams([seam, {...seam, section: 'B'}])).toBe(true);
    expect(validSeams([seam, seam])).toBe(false);
    p.parts[0].seams = [{...seam, section: 'AA'}];
    expect(() => readProject(JSON.stringify(p))).toThrow();
    p.parts[0].seams = [];
    p.workArea = {width: -1, height: 100};
    expect(() => readProject(JSON.stringify(p))).toThrow();
  });
});
