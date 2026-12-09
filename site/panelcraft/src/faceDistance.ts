import {Group, Mesh, Vector3} from 'three';
import {area, boolean} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {mountingFrame} from './assemblyPlacement';
import {descendants, type Part, type Scene} from './model';

type Surface = {z: number; outward: boolean; triangles: Paths};

// Take one snapshot per drag. The construction meshes include the folded edges,
// pierced faces and individual solids of compound placeholders.
export function faceDistanceStops(scene: Scene, wood: Group, part: Part, hidden: Set<string>) {
  const branch = descendants([...scene.byId.values()].map(({part}) => part), part.id);
  const inverse = mountingFrame(scene, part).clone().invert();
  const surfaces = new Map<string, Map<string, Surface>>();
  wood.updateWorldMatrix(true, true);
  wood.traverse((node) => {
    if (!(node instanceof Mesh) || node.userData.veneer) return;
    const id = node.userData.id as string;
    if (!scene.byId.has(id) || hidden.has(id) || (branch.has(id) && id !== part.id)) return;
    const transform = inverse.clone().multiply(node.matrixWorld);
    const geometry = node.geometry;
    const positions = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const vertices = [new Vector3(), new Vector3(), new Vector3()];
    const faces = surfaces.get(id) ?? new Map<string, Surface>();
    surfaces.set(id, faces);
    for (let i = 0; i < (index?.count ?? positions.count); i += 3) {
      vertices.forEach((v, j) =>
        v.fromBufferAttribute(positions, index?.getX(i + j) ?? i + j).applyMatrix4(transform)
      );
      const [a, b, c] = vertices;
      if (Math.max(a.z, b.z, c.z) - Math.min(a.z, b.z, c.z) > 0.0001) continue;
      const triangle = vertices.map(({x, y}) => ({X: x, Y: y}));
      const signedArea = area(triangle);
      if (Math.abs(signedArea) < 0.000001) continue;
      const outward = signedArea > 0;
      const z = Math.round((a.z + b.z + c.z) / 3 * 10000) / 10000;
      const key = z + '/' + outward;
      const face = faces.get(key) ?? {z, outward, triangles: []};
      face.triangles.push(triangle);
      faces.set(key, face);
    }
  });
  const moving = [...(surfaces.get(part.id)?.values() ?? [])];
  const stops: {value: number; name: string}[] = [];
  for (const [id, faces] of surfaces) {
    if (id === part.id) continue;
    for (const target of faces.values()) {
      for (const from of moving) {
        if (target.outward === from.outward) continue;
        const value = Number(((part.protrusion ?? part.clearance) - part.face * (target.z - from.z)).toFixed(4));
        if (value < 0 || value > (part.protrusion === undefined ? 600 : part.thickness)) continue;
        if (boolean(from.triangles, target.triangles, 'intersection').length) {
          stops.push({value, name: scene.byId.get(id)!.part.name});
        }
      }
    }
  }
  return (value: number, reach: number) => {
    let best: (typeof stops)[number] | undefined;
    for (const stop of stops) {
      const distance = Math.abs(stop.value - value);
      if (distance <= reach && (!best || distance < Math.abs(best.value - value))) best = stop;
    }
    return best;
  };
}
