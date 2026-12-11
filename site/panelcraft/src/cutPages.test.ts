import {describe, expect, it} from 'vitest';
import {area, bounds, pathData, rect} from '../../cutcharm/src/geometry';
import {compile, example, makePart, readProject} from './model';
import {cutSheets, pageSvg} from './cutPages';
import {createPanelShape} from './panelDesign';
import {fitsStock} from './panelSplits';

describe('stock pages', () => {
  it('exports filled back scores with their holes and adjustable crosshatches as lines', () => {
    const project = example('Empty base');
    const hole = createPanelShape('Cutout', [rect(-2, -2, 4, 4)], 'subtract');
    const logo = createPanelShape('Logo', [rect(-10, -8, 20, 16)], 'score', -1);
    const panel = project.parts[0];
    panel.design = [hole, {...logo, scoreMode: 'filled'}];
    const restored = readProject(JSON.stringify(project));
    const scene = compile(restored);
    const [mark] = scene.byId.get(panel.id)!.scores;
    expect(mark.filled).toBe(true);
    expect(mark.paths.map(area).sort((a, b) => a - b)).toEqual([-16, 320]);
    const layout = cutSheets(scene);
    const [fill] = layout.sheets[0].items[0].scores;
    const back = pageSvg(layout, 0, 'back');
    expect(back).toContain(`d="${pathData(fill.paths)}" fill="#0000ff" fill-rule="evenodd" stroke="none"`);
    expect(pageSvg(layout, 0)).not.toContain('fill="#0000ff"');

    const hatches = (spacing: number) => {
      panel.design = [hole, {...logo, scoreMode: 'crosshatch', scoreSpacing: spacing}];
      return compile(project).byId.get(panel.id)!.scores[0];
    };
    const coarse = hatches(2), fine = hatches(0.5);
    expect(fine.filled).toBeUndefined();
    expect(fine.paths.length).toBeGreaterThan(coarse.paths.length);
    expect(fine.paths.every(line => line.length === 2)).toBe(true);
  });

  it('fills rows and columns, opens more pages, and separates materials and thicknesses', () => {
    const project = example('Empty base');
    project.workArea = {width: 100, height: 100};
    project.parts = Array.from({length: 7}, (_, i) =>
      makePart('Panel ' + i, [rect(0, 0, 1, 1)], 49, 49, null)
    );
    project.parts[5].stock = 'Walnut';
    project.parts[6].thickness += 1;
    const scene = compile(project);
    const layout = cutSheets(scene);
    expect(layout.oversized).toEqual([]);
    expect(layout.sheets.map((sheet) => sheet.items.length)).toEqual([4, 1, 1, 1]);
    expect(new Set(layout.sheets.flatMap((s) => s.items.map((item) => item.id))).size).toBe(7);
    const origins = layout.sheets[0].items.map((item) => bounds(item.paths)).map((b) => [b.x, b.y]);
    expect(origins.sort()).toEqual([
      [0, 0],
      [0, 51],
      [51, 0],
      [51, 51],
    ]);
    for (const [index, sheet] of layout.sheets.entries()) {
      const file = pageSvg(layout, index);
      expect(file).toContain('width="100mm" height="100mm"');
      for (const item of sheet.items) expect(file).toContain('<title>' + item.name + '</title>');
      expect(file.match(/<path /g)).toHaveLength(sheet.items.length);
    }
    expect(cutSheets(scene)).toEqual(layout);
  });
  it('turns a tall part and its scores together and mirrors the back around its own page', () => {
    const project = example('Empty base');
    const panel = project.parts[0];
    panel.width = 31;
    panel.height = 80;
    panel.marks = [{id: 'one', kind: 'arrow', text: '', x: 3, y: 9, angle: 0, size: 8, face: -1}];
    project.workArea = {width: 80, height: 31};
    const scene = compile(project),
      layout = cutSheets(scene),
      item = layout.sheets[0].items[0];
    expect(bounds(item.paths)).toEqual({x: 0, y: 0, w: 80, h: 31});
    const original = scene.byId.get(panel.id)!;
    expect(fitsStock({id: '', paths: original.paths, guards: []}, project.workArea)).toBe(true);
    const b = bounds(original.paths);
    const expected = original.scores[0].paths.map((path) =>
      path.map((p) => ({X: b.y + b.h - p.Y, Y: p.X - b.x}))
    );
    const back = pageSvg(layout, 0, 'back');
    expect(back).toContain(pathData(expected, false));
    expect(back).toContain('translate(80 0) scale(-1 1)');
    expect(back).not.toContain('inkscape:label="Cut"');
    project.workArea.allowRotation = false;
    const locked = cutSheets(compile(project));
    expect(locked.sheets).toEqual([]);
    expect(locked.oversized).toEqual([{id: panel.id, section: '', width: 31, height: 80}]);
  });
  it('reports the finished wall size including its tab and still places the pieces that fit', () => {
    const project = example('Cabinet shelves');
    project.workArea = {width: 140, height: 180};
    const layout = cutSheets(compile(project));
    const wall = project.parts.find((part) => part.name === 'Left wall')!;
    expect(layout.oversized).toContainEqual({id: wall.id, section: '', width: 140, height: 183});
    expect(layout.sheets.flatMap((s) => s.items).some((item) => item.id === wall.id)).toBe(false);
    project.workArea = {width: 140, height: 183};
    expect(cutSheets(compile(project)).oversized.some((item) => item.id === wall.id)).toBe(false);
  });
});
