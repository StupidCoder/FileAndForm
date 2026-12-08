import {describe, expect, it} from 'vitest';
import {bounds, boolean, components, rect} from '../../cutcharm/src/geometry';
import {pageSvg} from './cutPages';
import {fitAllowances, fitTestSheet} from './fitTest';

import {compile, makePart, readProject} from './model';
import {projectStocks, withStockFit, stockAllowance} from './stockFits';

describe('Joint fit calibration', () => {
  it('migrates a scene fit, keeps inactive stocks, and switches slot width with the receiving sheet', () => {
    const base = makePart('Base', [rect(0, 0, 1, 1)], 25, 10, null);
    const wall = {...makePart('Wall', base.paths, 25, 10, base.id), stock: 'MDF' as const};
    const legacy = {version: 1, parts: [base, wall], allowance: -0.1};
    const project = readProject(JSON.stringify(legacy));
    expect(project.allowance).toBeUndefined();
    expect(project.stockFits).toHaveLength(2);
    const updated = withStockFit(project, wall, -0.05);
    const slot = (part = base) => bounds(compile({...updated, parts: [part, wall]}).pieces[0].slots[0]).h;
    expect(slot()).toBeCloseTo(2.90);
    expect(slot({...base, stock: 'MDF'})).toBeCloseTo(2.95);
    expect(slot({...base, stock: 'MDF', thickness: 3.02})).toBeCloseTo(3);
    const reopened = readProject(JSON.stringify({...updated, parts: [wall, base].map(p => ({...p, stock: 'Pine'}))}));
    expect(projectStocks(reopened).map(p => p.stock).sort()).toEqual(['Birch', 'MDF', 'Pine']);
    expect(stockAllowance(reopened, wall)).toBe(-0.05);
    expect(updated.parts).toEqual(project.parts);
  });
  it('rejects invalid and ambiguous stock settings even in empty projects', () => {
    const fit = {stock: 'MDF', thickness: 3, allowance: -0.1};
    for (const stockFits of [[fit, fit], [{...fit, thickness: 0}], [{...fit, allowance: -1}], [{...fit, stock: 'unlisted'}]]) {
      expect(() => readProject(JSON.stringify({version: 1, parts: [], stockFits}))).toThrow();
    }
  });
  it.each([0.5, 3.02, 20])('cuts one common tab and seven independently sized slots for %s mm stock', (stock) => {
    const values = fitAllowances(0, 0.05);
    expect(values).toEqual([0, -0.05, -0.1, -0.15, -0.2, -0.25, -0.3]);
    const sheet = fitTestSheet(stock, values);
    const [base, ...walls] = sheet.sheets[0].items;
    expect(bounds(base.paths).w).toBe(25);
    expect(bounds(base.paths).h).toBeCloseTo(10 + stock);
    expect(walls).toHaveLength(7);
    walls.forEach((wall, i) => {
      const [piece] = components(wall.paths);
      expect(piece).toHaveLength(2);
      expect(bounds([piece[1]]).h).toBeCloseTo(stock + values[i]);
      expect(bounds([piece[1]]).w).toBeCloseTo(25 / 3);
      expect(wall.scores[0].paths.length).toBeGreaterThan(1);
      expect(bounds(wall.scores[0].paths).y + bounds(wall.scores[0].paths).h).toBeLessThan(bounds([piece[1]]).y);
      expect(boolean(wall.paths, base.paths, 'intersection')).toEqual([]);
    });
    const svg = pageSvg(sheet, 0);
    expect(svg).toContain('inkscape:label="Score front"');
    expect(svg).toContain('inkscape:label="Cut"');
    expect(svg).toContain('4  -0.15');
    expect(svg).not.toContain('<text');
  });
});
