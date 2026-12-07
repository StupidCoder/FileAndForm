import {describe, expect, it} from 'vitest';
import {boolean, bounds, rect} from '../../cutcharm/src/geometry';
import {shapeLayer} from '../../cutcharm/src/model';
import {compile, example, makePart, readProject} from './model';
import {faceDirections, outwardFace} from './veneerFaces';
import {faceDesign} from './panelInlays';
import {compile as compileInlay, jobSheets} from '../../inlayfit/src/fabrication';
import {validateInlayProject} from '../../inlayfit/src/model';
import {createPanelShape} from './panelDesign';
import {exportSvg} from './cutPages';

describe('panel face inlays', () => {
  it('identifies opposite outside faces on parallel box walls and follows a rotated wall', () => {
    const profile = [rect(0, 0, 1, 1)];
    const base = makePart('Base', profile, 65, 42.25, null);
    const wall = makePart('Wall', profile, 65, 30, base.id);
    const scene = () => compile({version: 1, parts: [base, wall], allowance: 0});
    const exterior = () => {
      const m = scene();
      return outwardFace(m.pieces[1], m);
    };
    wall.v = 19.625;
    const south = exterior();
    expect(south).toBe('front');
    wall.v = -19.625;
    expect(exterior()).toBe('back');
    wall.angle = 180;
    expect(exterior()).toBe(south);
    wall.v = 0;
    expect(exterior()).toBeUndefined();
    expect(faceDirections(scene().pieces[0], 'front')).toEqual(['Up']);
    expect(faceDirections(scene().pieces[0], 'back')).toEqual(['Down']);
    wall.v = -19.625;
    wall.u = 140;
    expect(exterior()).toBeUndefined();
  });

  it('covers generated slots and omits protruding tabs while retaining an asymmetric design opening on either face', () => {
    const project = example('Cabinet shelves');
    const panel = project.parts.find((p) => p.name === 'Left wall')!;
    panel.design = [createPanelShape('Switch', [rect(-59, -43, 11, 7)], 'subtract')];
    const scene = compile(project);
    const piece = scene.byId.get(panel.id)!;
    expect(piece.slots.length).toBeGreaterThan(0);
    expect(piece.tabs.length).toBeGreaterThan(0);
    expect(piece.paths.length).toBeGreaterThan(2);
    const front = faceDesign(piece, 'front'),
      back = faceDesign(piece, 'back');
    for (const design of [front, back]) {
      expect(design.panelOutline).toHaveLength(2);
      expect(design.base.height).toBe(180);
      expect(bounds(piece.paths).h).toBe(183);
      const geometry = compileInlay(design);
      expect(boolean(geometry.baseCut, design.panelOutline!, 'difference')).toEqual([]);
      expect(boolean(design.panelOutline!, geometry.baseCut, 'difference')).toEqual([]);
    }
    const opening = (paths: typeof piece.paths) => bounds([paths.find((r) => bounds([r]).w < 20)!]);
    expect(opening(front.panelOutline!).x).toBe(11);
    expect(opening(back.panelOutline!).x).toBe(118);
    const before = exportSvg(scene);
    panel.inlays = {back};
    expect(readProject(JSON.stringify(project)).parts.find((p) => p.id === panel.id)!.inlays?.back).toEqual(
      back
    );
    expect(exportSvg(compile(project))).toBe(before);
  });
  it('keeps bezel fasteners under the veneer and the display opening clear', () => {
    const scene = compile(example('Screen panel'));
    const bezel = scene.pieces.find((p) => p.part.name === 'Front bezel')!;
    expect(bezel.screwHoles.length).toBe(4);
    expect(faceDesign(bezel, 'front').panelOutline).toHaveLength(2);
  });
  it('clips motifs to the panel and cuts the remaining veneer with its design openings', () => {
    const project = example('Empty base');
    const p = project.parts[0];
    p.width = 520;
    p.height = 45;
    p.paths = [rect(0, 0, 1, 1)];
    p.design = [createPanelShape('port', [rect(195, -8, 9, 16)], 'subtract')];
    const design = faceDesign(compile(project).pieces[0], 'front');
    const shape = {...shapeLayer('circle'), x: 460, y: 22.5, size: 24};
    design.regions = [{shape, stockId: design.stocks[0].id, grain: 35, stockX: 30, stockY: 30}];
    const result = compileInlay(validateInlayProject(design));
    expect(result.issues).toEqual([]);
    expect(boolean(result.parts[0].visible, design.panelOutline!, 'difference')).toEqual([]);
    const baseAndArt = boolean(result.baseCut, result.openings);
    expect(boolean(design.panelOutline!, baseAndArt, 'difference')).toEqual([]);
    expect(boolean(baseAndArt, design.panelOutline!, 'difference')).toEqual([]);
    expect(jobSheets(design, result)).toHaveLength(2);
  });
});
