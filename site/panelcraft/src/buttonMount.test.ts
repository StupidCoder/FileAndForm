import {Vector3} from 'three';
import {expect, it} from 'vitest';
import {components, bounds, rect} from '../../cutcharm/src/geometry';
import {compile, makePart, makePlaceholder, readProject, type Part, type Project} from './model';
import {exportSvg} from './cutPages';
import {faceDesign} from './panelInlays';

function setup() {
  const panel = makePart('Controller', [rect(0, 0, 60, 60)], 60, 60, null);
  const button = {...makePlaceholder('cylinder', panel.id), width: 10, height: 10, thickness: 50, u: 7, v: -8};
  const scene = (changes: Partial<Part>, others: Part[] = []) => {
    const project: Project = {version: 1, parts: [panel, {...button, ...changes}, ...others], stockFits: []};
    return compile(readProject(JSON.stringify(project)));
  };
  return {panel, button, scene};
}

for (const face of [1, -1] as const) {
  it('cuts the cylinder footprint and seats its tip on face ' + face, () => {
    const {panel, button, scene} = setup();
    const model = scene({face, protrusion: 5});
    const board = model.byId.get(panel.id)!, body = model.byId.get(button.id)!;
    const relative = board.world.clone().invert().multiply(body.world);
    const surface = face === 1 ? -panel.thickness : 0;
    expect((new Vector3(0, 0, -50).applyMatrix4(relative).z - surface) * -face).toBeCloseTo(5);
    expect((new Vector3().applyMatrix4(relative).z - surface) * face - panel.thickness).toBeCloseTo(42);
    const hole = components(board.paths)[0][1];
    expect(bounds([hole])).toEqual({x: 2, y: -13, w: 10, h: 10});
    expect(model.issues).toEqual([]);
    for (const side of ['front', 'back'] as const) expect(faceDesign(board, side).panelOutline).toHaveLength(2);
    const moved = scene({face, protrusion: 5, u: 12, v: 0});
    const movedHoles = components(moved.byId.get(panel.id)!.paths)[0].slice(1);
    expect(movedHoles).toHaveLength(1);
    expect(bounds(movedHoles)).toEqual({x: 7, y: -5, w: 10, h: 10});
    expect(exportSvg(moved)).not.toBe(exportSvg(model));
    expect(components(scene({face}).byId.get(panel.id)!.paths)[0]).toHaveLength(1);
  });
}

it('keeps the rear mechanism solid for collisions and only opens the mounting panel', () => {
  const {panel, button, scene} = setup();
  const obstacle = {...makePart('Interior shelf', [rect(0,0,20,20)],20,20,panel.id),
    face: -1 as const, flat:true, clearance:35, u:button.u,v:button.v};
  const model = scene({protrusion:5}, [obstacle]);
  expect(model.issues.some(i=>i.clearance && [i.id,i.other].includes(button.id) &&
    [i.id,i.other].includes(obstacle.id))).toBe(true);
  expect(components(model.byId.get(obstacle.id)!.paths)[0]).toHaveLength(1);
  expect(scene({protrusion:5,thickness:20}, [obstacle]).issues).toEqual([]);
  expect(() => exportSvg(scene({protrusion:5, u:29}))).toThrow('clear of panel edges');
});

it('reports an invalid opening without a second collision against the mounting panel', () => {
  const {panel, button, scene} = setup();
  for (const face of [1, -1] as const) {
    for (const v of [-24.9, -25, -25.1]) {
      const model = scene({face, protrusion: 5, u: 14.454, v});
      const fits = v > -25;
      expect(model.issues).toEqual(fits ? [] : [
        {id: button.id, message: 'Move the opening clear of panel edges and other cuts.'},
      ]);
      expect(components(model.byId.get(panel.id)!.paths)[0]).toHaveLength(fits ? 2 : 1);
    }
  }
});

it('still checks extra placeholder primitives against the mounting panel when the opening is invalid', () => {
  const {panel, button, scene} = setup();
  const model = scene({
    protrusion: 5, v: -25,
    primitives: [{kind: 'box', name: 'Connector', x: 8, y: 0, z: 43, width: 4, height: 4, thickness: 5, angle: 0}],
  });
  expect(model.issues.some(i => i.clearance && [i.id, i.other].includes(panel.id) &&
    [i.id, i.other].includes(button.id))).toBe(true);
});
