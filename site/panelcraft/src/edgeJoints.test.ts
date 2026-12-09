import {describe, expect, it} from 'vitest';
import {boolean, bounds, components, localOutline, offset, rect} from '../../cutcharm/src/geometry';
import {shapeLayer} from '../../cutcharm/src/model';
import {compile, makeAssembly, makePart, readProject, type Project} from './model';
import {createWalls} from './walls';
import {findEdgeJoints} from './edgeJoints';
import {deletePart} from './sceneParts';
import {exportSvg} from './cutPages';

function heartBox() {
  const shape = localOutline({...shapeLayer('heart'), size: 120, heartProfile: 'adjustable'});
  const box = bounds(shape);
  const base = makePart('Heart', shape, box.w, box.h, null);
  const empty: Project = {parts: [base], stockFits: [], version: 1};
  const {project, group} = createWalls(empty, compile(empty).pieces[0]);
  const rim = {
    ...makePart('Rim', boolean(shape, offset(shape, -8), 'difference'), box.w, box.h, base.id),
    flat: true,
    clearance: 35,
  };
  const nested = makeAssembly('Box sides', null);
  const p = {
    ...project,
    parts: [...project.parts.map((q) => (q.id === group.id ? {...q, owner: nested.id} : q)), nested, rim],
  };
  return {p, group, nested, rim};
}

describe('edge-to-face joints', () => {
  it('joins a nested pair of curved walls, develops matching blanks and keeps the veneer face intact', () => {
    const {p, nested, rim} = heartBox();
    const scene = compile(p);
    const edgeJoints = findEdgeJoints(p, scene, rim.id, nested.id, 20);
    expect(edgeJoints).toHaveLength(2);
    const project = readProject(
      JSON.stringify({...p, edgeJoints, stockFits: [{stock: 'Birch', thickness: 3, allowance: -0.15}]})
    );
    const joined = compile(project);
    expect(joined.issues.filter((i) => !i.clearance)).toEqual([]);
    const top = joined.byId.get(rim.id)!;
    const patterns = joined.edgePatterns.map((r) => r.pattern!);
    expect(top.slots.length).toBe(patterns.reduce((n, p) => n + p.tabs.length, 0));
    expect(top.veneerPaths).toEqual(scene.byId.get(rim.id)!.veneerPaths);
    for (const {joint, pattern} of joined.edgePatterns) {
      expect(pattern!.tabs.length).toBeGreaterThan(3);
      const wall = joined.byId.get(joint.wall)!;
      expect(wall.kerfs!.length).toBeGreaterThan(0);
      const svg = exportSvg(joined, 'front', {id: joint.wall, section: ''});
      // This wall has no design openings. The laser must follow a single closed
      // outline around the wall and every tab, with no cut across a tab root.
      const contour = svg.match(/inkscape:label="Cut"[^>]*><path d="([^"]+)"/)?.[1];
      expect(contour?.match(/M/g), 'closed contours in the exported wall cut').toHaveLength(1);
      const topEdge = bounds(wall.designPaths).y;
      for (const tab of pattern!.tabs) {
        const {x, w} = bounds([tab]);
        expect(
          wall.paths.flatMap((path) =>
            path.filter((a, i) => {
              const b = path[(i + 1) % path.length];
              return (
                a.Y === topEdge &&
                b.Y === topEdge &&
                Math.min(a.X, b.X) < x + w - 0.001 &&
                Math.max(a.X, b.X) > x + 0.001
              );
            })
          ),
          'cut across the root of a rim tab'
        ).toHaveLength(0);
      }
    }
    expect(exportSvg(joined, 'front', {id: rim.id, section: ''})).not.toBe(
      exportSvg(scene, 'front', {id: rim.id, section: ''})
    );
    expect(deletePart(project, rim).edgeJoints).toHaveLength(0);
  });
  it('follows a plate lowered into four walls and restores the original end tabs when raised', () => {
    const shape = [rect(0, 0, 65, 42.25)];
    const base = makePart('Base', shape, 65, 42.25, null);
    const empty: Project = {parts: [base], stockFits: [], version: 1};
    const {project, group} = createWalls(empty, compile(empty).pieces[0]);
    const lid = {...makePart('Lid', shape, base.width, base.height, base.id), flat: true, clearance: 35};
    const box = {...project, parts: [...project.parts, lid]};
    const edgeJoints = findEdgeJoints(box, compile(box), group.id, lid.id, 20);
    expect(edgeJoints).toHaveLength(4);
    const at = (height: number) => compile(readProject(JSON.stringify({
      ...box, edgeJoints,
      parts: box.parts.map(p => p === lid ? {...lid, clearance: height} : p),
    })));
    const original = at(35);
    for (const height of [34, 28, 19]) {
      const moved = at(height);
      expect(moved.issues).toEqual([]);
      expect(components(moved.byId.get(lid.id)!.paths)).toHaveLength(1);
      expect(moved.byId.get(lid.id)!.tabs).toHaveLength(10);
      for (const {joint, pattern} of moved.edgePatterns) {
        expect(pattern?.inset).toBe(true);
        const wall = moved.byId.get(joint.wall)!;
        expect(wall.part.height).toBe(35);
        expect(wall.slots.length).toBe(pattern!.tabs.length);
        for (const slot of wall.slots) {
          expect(bounds(slot).y).toBeCloseTo(-height - lid.thickness);
          expect(bounds(slot).h).toBeCloseTo(lid.thickness);
        }
      }
      expect(exportSvg(moved)).not.toBe(exportSvg(original));
    }
    expect(exportSvg(at(35))).toBe(exportSvg(original));
  });
  it('updates inset slots in a curved wall when the wall height changes', () => {
    const {p, group, rim} = heartBox();
    const edgeJoints = findEdgeJoints(p, compile(p), group.id, rim.id, 20);
    const taller = compile({...p, edgeJoints,
      stockFits: [{stock: 'Birch', thickness: 3, allowance: -0.15}],
      parts: p.parts.map(q => q.owner === group.id ? {...q, height: 42} : q),
    });
    expect(taller.issues).toEqual([]);
    expect(taller.edgePatterns.every(({pattern}) => pattern?.inset)).toBe(true);
    for (const {joint} of taller.edgePatterns) {
      const wall = taller.byId.get(joint.wall)!;
      expect(wall.slots.length).toBeGreaterThan(3);
      for (const slot of wall.slots) expect(bounds(slot).h).toBeCloseTo(2.85);
    }
    expect(() => exportSvg(taller)).not.toThrow();
  });
  it('reports lost contact and regenerates when the panel returns to the saved wall edges', () => {
    const {p, group, rim} = heartBox();
    const project = {...p, edgeJoints: findEdgeJoints(p, compile(p), group.id, rim.id, 22)};
    const moved = {
      ...project,
      parts: project.parts.map((q) => (q.id === rim.id ? {...q, clearance: 39} : q)),
    };
    const separated = compile(moved);
    expect(separated.edgePatterns.every((e) => !e.pattern)).toBe(true);
    expect(separated.byId.get(rim.id)!.slots).toHaveLength(0);
    expect(() => exportSvg(separated)).toThrow('no longer meet');
    expect(compile(project).edgePatterns.every((e) => !!e.pattern)).toBe(true);
    expect(() =>
      readProject(JSON.stringify({...project, edgeJoints: [...project.edgeJoints, project.edgeJoints[0]]}))
    ).toThrow();
  });
  it('finds an end of an upright straight panel on a perpendicular wall face', () => {
    const sheet = [rect(0, 0, 1, 1)];
    const floor = makePart('Floor', sheet, 120, 100, null);
    const wall = makePart('Divider', sheet, 40, 25, floor.id);
    const end = {...makePart('End', sheet, 60, 30, floor.id), u: 21.5, angle: 90};
    const p: Project = {version: 1, stockFits: [], parts: [floor, wall, end]};
    const joints = findEdgeJoints(p, compile(p), wall.id, end.id, 12);
    expect(joints).toHaveLength(1);
    expect(joints[0]).toMatchObject({wall: wall.id, receiver: end.id, edge: 'highX'});
  });
});
