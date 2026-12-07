import {describe, expect, it} from 'vitest';
import {roundCorners} from '../round-corners';
import {compile, layerOutline, pathData, rect, svgExport} from '../../cutcharm/src/geometry';
import {initial, parseProject, scoreLayer, shapeLayer} from '../../cutcharm/src/model';
import {compile as inlay, jobSheets} from '../../inlayfit/src/fabrication';
import {newProject} from '../../inlayfit/src/model';
import {composePanel, editableShapes} from '../../panelcraft/src/panelDesign';

describe('Corner radius in millimetres', () => {
  const box = [rect(0, 0, 30, 12)];
  it('joins straight edges tangentially and leaves an unset radius alone', () => {
    expect(roundCorners(box)).toBe(box);
    const [curve] = roundCorners(box, 3);
    const quarter = curve.slice(
      0,
      curve.findIndex((p) => p.X > 3.001)
    );
    expect(quarter[0].Y).toBeCloseTo(3);
    expect(quarter.at(-1)!.X).toBeCloseTo(3);
    for (const p of quarter) expect(Math.hypot(p.X - 3, p.Y - 3)).toBeCloseTo(3, 8);
    expect(quarter.length).toBeGreaterThan(3);
  });
  it('fits competing fillets on short edges even with redundant vertices', () => {
    const [curve] = roundCorners([[box[0][0], {X: 0.1, Y: 0}, ...box[0].slice(1)]], 100);
    expect(curve[0].Y).toBeCloseTo(6);
    expect(curve.some((p) => Math.abs(p.X - 6) < 1e-8 && p.Y === 0)).toBe(true);
    expect(curve.every((p) => p.X >= -1e-8 && p.X <= 30.000001 && p.Y >= -1e-8 && p.Y <= 12.000001)).toBe(
      true
    );
  });
  it('respects open endpoints, re-entrant turns and explicit closure', () => {
    const points = [
      {X: 0, Y: 0},
      {X: 10, Y: 0},
      {X: 10, Y: 10},
      {X: 20, Y: 10},
    ];
    const [curve] = roundCorners([points], 2, false);
    expect(curve[0]).toEqual(points[0]);
    expect(curve.at(-1)).toEqual(points[3]);
    expect(curve).toContainEqual({X: 12, Y: 10});
    const reversed = box[0].slice().reverse();
    const [loop] = roundCorners([[...reversed, reversed[0], reversed[0]]], 3, false);
    expect(loop[0]).toEqual(loop.at(-1));
    expect(loop.length).toBe(roundCorners(box, 3)[0].length + 1);
  });
  it('applies the same radius to cut, insert and panel outlines before manufacturing operations', () => {
    const shape = {...shapeLayer('rectangle'), size: 30, aspect: 0.4, cornerRadius: 3};
    const charm = {...initial([shape]), hanger: false};
    const material = compile(parseProject(JSON.stringify(charm))).material;
    expect(material[0].length).toBeGreaterThan(12);
    expect(svgExport(charm)).not.toEqual(
      svgExport({...initial([{...shape, cornerRadius: 0}]), hanger: false})
    );
    const project = newProject(true);
    project.regions = [{...project.regions[0], shape: {...shape, x: 50, y: 50}}];
    const geometry = inlay(project);
    expect(geometry.parts[0].visible[0].length).toBe(material[0].length);
    expect(jobSheets(project, geometry).at(-1)!.contents).toContain(pathData(geometry.parts[0].onStock));
    const [stock] = editableShapes({id: 'shelf'}, box);
    const resized = [rect(0, 0, 50, 20)];
    const panel = composePanel(resized, [{...stock, cornerRadius: 3}], true);
    expect(panel[0].some((p) => p.X === 50 && p.Y === 3)).toBe(true);
    const stroke = {
      ...scoreLayer('svg', [
        [
          {X: 0, Y: 0},
          {X: 10, Y: 0},
          {X: 10, Y: 10},
        ],
      ]),
      scale: 2,
      cornerRadius: 3,
    };
    expect(layerOutline(stroke)[0]).toContainEqual({X: 17, Y: 0});
  });
});
