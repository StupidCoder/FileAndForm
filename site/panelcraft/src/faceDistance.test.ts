import {BoxGeometry, ExtrudeGeometry, Group, Mesh, Path, Shape, Vector2} from 'three';
import {expect, it} from 'vitest';
import {rect} from '../../cutcharm/src/geometry';
import {compile, makePart} from './model';
import {faceDistanceStops, wallHeightStops} from './faceDistance';
import {assemblyHeight, createWalls} from './walls';
import type {Project} from './model';

for (const face of [1, -1] as const) {
  it('snaps the rim over real material on mounting face ' + face, () => {
    const square = [rect(-10, -10, 20, 20)];
    const base = makePart('Base', square, 20, 20, null);
    const rim = {...makePart('Rim', square, 20, 20, base.id), face, flat: true, clearance: 12};
    const block = {...makePart('Block', square, 2, 2, base.id), face, flat: true, clearance: 20};
    const ledge = {...block, id: 'ledge', name: 'Ledge', u: 9, clearance: 30};
    const child = {...block, id: 'child', u: 9, parent: rim.id, clearance: 2};
    const scene = compile({version: 1, parts: [base, rim, block, ledge, child], stockFits: []});
    const group = new Group();
    for (const {part, world} of scene.pieces) {
      const corners = (radius: number) => rect(-radius, -radius, 2 * radius, 2 * radius).map(p => new Vector2(p.X, p.Y));
      const shape = new Shape(corners(10));
      shape.holes = [new Path(corners(7).reverse())];
      const geo = part.id === rim.id
        ? new ExtrudeGeometry(shape, {depth: part.thickness, bevelEnabled: false}).translate(0, 0, -part.thickness)
        : new BoxGeometry(part.width, part.height, part.thickness).translate(0, 0, -part.thickness / 2);
      const mesh = new Mesh(geo);
      mesh.userData.id = part.id;
      mesh.applyMatrix4(world);
      group.add(mesh);
    }
    const stops = faceDistanceStops(scene, group, rim, new Set());
    expect(stops(33.2, 1)).toEqual({name: 'Ledge', value: 33});
    expect(stops(23, 1)).toBeUndefined(); // Block fits inside the hole.
    expect(stops(20, 1)).toBeUndefined(); // Mounted child moves with the rim.
    expect(faceDistanceStops(scene, group, rim, new Set([ledge.id]))(33, 1)).toBeUndefined();
  });
}

it('snaps wall height to both lid faces and ignores panels between or beside the walls', () => {
  const square = [rect(-40, -40, 80, 80)];
  const floor = {...makePart('Floor', square, 80, 80, null), pose: {z: 0, tiltX: 0, tiltY: 0}};
  const project: Project = {version: 1, parts: [floor], joinery: 'overlap'};
  const walls = createWalls(project, compile(project).pieces[0]);
  const lid = {...makePart('Lid', square, 80, 80, null), pose: {...floor.pose, z: -35}};
  const insert = {...makePart('Insert', square, 30, 30, null), pose: {...floor.pose, z: -28}};
  const nearby = {...lid, id: 'nearby', name: 'Nearby', u: 100, pose: {...floor.pose, z: -40}};
  const scene = compile({...project, parts: [...walls.project.parts, lid, insert, nearby]});
  const height = assemblyHeight(scene, walls.group.id)!;
  const stops = wallHeightStops(scene, height, new Set());
  expect(stops(32.4, 1)).toEqual({name: 'Lid', value: 32});
  expect(stops(34.6, 1)).toEqual({name: 'Lid', value: 35});
  expect(stops(28, 1)).toBeUndefined();
  expect(stops(40, 1)).toBeUndefined();
  expect(wallHeightStops(scene, height, new Set([lid.id]))(35, 1)).toBeUndefined();
});
