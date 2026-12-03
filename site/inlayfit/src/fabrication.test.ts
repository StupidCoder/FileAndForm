import { describe, expect, it } from 'vitest';
import { bounds, components } from '../../cutcharm/src/geometry';
import { shapeLayer } from '../../cutcharm/src/model';
import { arrange, compile, couponClearances, exportJob, jobSheets, makeCoupon, toStock } from './fabrication';
import { newProject } from './model';
import { stockProjection } from './photo';

function job() {
  const project = newProject();
  project.base.kerf = .2;
  project.stocks[0].kerf = .3;
  project.clearance = .1;
  project.regions.push({
    shape: { ...shapeLayer('rectangle'), x: 45, y: 40, size: 20, aspect: 1 },
    stockId: project.stocks[0].id, grain: 0, stockX: 60, stockY: 43,
  });
  return project;
}

describe('inlay fabrication', () => {
  it('keeps finished clearance separate from the kerf used on each stock', () => {
    const project = job();
    const geometry = compile(project);
    expect(geometry.issues).toEqual([]);
    expect(bounds(geometry.openings).w).toBeCloseTo(20);
    expect(bounds(geometry.baseCut).w).toBeCloseTo(19.8);
    expect(bounds(geometry.parts[0].finished).w).toBeCloseTo(19.8);
    expect(bounds(geometry.parts[0].cut).w).toBeCloseTo(20.1);
    expect(jobSheets(project, geometry)[1].contents).toContain('viewBox="0 0 180 115"');
    expect(exportJob(project, geometry).slice(0, 4)).toEqual(Uint8Array.from([80, 75, 3, 4]));
    project.mode = 'cnc';
    const cnc = compile(project);
    expect(bounds(cnc.baseCut).w).toBeCloseTo(20);
    expect(jobSheets(project, cnc)[0].name).toBe('base-pockets.svg');
  });

  it('uses the same physical datum and inverse grain rotation for stock placement', () => {
    const project = job();
    const region = { ...project.regions[0], grain: 90 };
    const [path] = toStock([[{ X: region.shape.x + 5, Y: region.shape.y }]], region);
    expect(path[0].X).toBeCloseTo(region.stockX);
    expect(path[0].Y).toBeCloseTo(region.stockY - 5);
    project.regions[0].stockX = 0;
    expect(compile(project).issues.some(issue => issue.message.includes('extends past'))).toBe(true);
    expect(compile(arrange(project)).issues).toEqual([]);
  });

  it('keeps an island as a hole in the upper outline and a separately cut region', () => {
    const project = job();
    project.regions.push({
      shape: { ...shapeLayer('circle'), x: 45, y: 40, size: 8 },
      stockId: project.stocks[1].id, grain: 0, stockX: 18, stockY: 21,
    });
    const geometry = compile(project);
    expect(geometry.parts).toHaveLength(2);
    expect(components(geometry.parts[0].finished)[0]).toHaveLength(2);
    expect(components(geometry.openings)).toHaveLength(1);
    expect(components(geometry.openings)[0]).toHaveLength(1);
  });

  it('builds one compensated opening and six inserts with increasing clearance', () => {
    const project = job();
    const coupon = makeCoupon(project, project.stocks[0], couponClearances(-.05, .05));
    expect(coupon.base).toHaveLength(1);
    expect(coupon.inserts).toHaveLength(6);
    expect(bounds(coupon.base).w).toBeCloseTo(15.8);
    expect(bounds([coupon.inserts[0]]).w).toBeCloseTo(16.4);
    expect(bounds([coupon.inserts.at(-1)!]).w).toBeCloseTo(15.9);
  });
});

it('rectifies a skewed stock photo with a projective corner mapping', () => {
  const corners = [{ x: .12, y: .18 }, { x: .87, y: .08 }, { x: .95, y: .89 }, { x: .04, y: .76 }];
  const transform = stockProjection(corners);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([x, y], i) => {
    expect(transform(x, y).x).toBeCloseTo(corners[i].x);
    expect(transform(x, y).y).toBeCloseTo(corners[i].y);
  });
  expect(() => stockProjection([corners[0], corners[2], corners[1], corners[3]])).toThrow('four corners');
});
