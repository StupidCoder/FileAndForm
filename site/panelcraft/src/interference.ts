import {Box3, Matrix4, ShapeUtils, Vector2, Vector3} from 'three';
import {boolean, bounds, components, offset} from '../../cutcharm/src/geometry';
import type {Paths, Point} from '../../cutcharm/src/model';
import type {Part} from './model';

type Solid = {part: Part; paths: Paths; world: Matrix4};
const tolerance = 0.01; // Faces may touch at an organizer corner.
function worldBox(s: {paths: Paths; world: Matrix4; part: {thickness: number}}) {
  const b = bounds(s.paths);
  return new Box3(
    new Vector3(b.x, b.y, -s.part.thickness),
    new Vector3(b.x + b.w, b.y + b.h, 0)
  ).applyMatrix4(s.world);
}
export function triangles(paths: Paths) {
  return components(paths).flatMap((rings) => {
    const loops = rings.map((r) => r.map((p) => new Vector2(p.X, p.Y)));
    const faces = ShapeUtils.triangulateShape(loops[0], loops.slice(1)),
      vertices = loops.flat();
    return faces.map((face) => face.map((i) => vertices[i]));
  });
}
function convexHull(points: Point[]) {
  const sorted = points.sort((a, b) => a.X - b.X || a.Y - b.Y);
  function chain(ps: Point[]) {
    const out: Point[] = [];
    for (const c of ps) {
      while (out.length >= 2) {
        const a = out[out.length - 2],
          b = out[out.length - 1];
        if ((b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X) > 1e-8) break;
        out.pop();
      }
      out.push(c);
    }
    out.pop();
    return out;
  }
  return [...chain(sorted), ...chain([...sorted].reverse())];
}
// A planar triangle extrudes to a convex prism. Clip its nine edges against the
// receiving panel's thickness, then intersect that footprint with the actual cut outline.
function prismOverlap(triangle: Vector2[], transform: Matrix4, thickness: number, other: Solid) {
  const points = [0, -thickness].flatMap((z) =>
    triangle.map((v) => new Vector3(v.x, v.y, z).applyMatrix4(transform))
  );
  const low = -other.part.thickness + tolerance,
    high = -tolerance;
  if (points.every((p) => p.z <= low) || points.every((p) => p.z >= high)) return false;
  const section = points.filter((v) => v.z >= low && v.z <= high).map((v) => ({X: v.x, Y: v.y}));
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    for (const [a, b] of [
      [points[i], points[j]],
      [points[i + 3], points[j + 3]],
      [points[i], points[i + 3]],
    ]) {
      for (const z of [low, high]) {
        if ((z - a.z) * (z - b.z) >= 0) continue;
        const t = (z - a.z) / (b.z - a.z);
        section.push({X: a.x + t * (b.x - a.x), Y: a.y + t * (b.y - a.y)});
      }
    }
  }
  const hull = convexHull(section);
  if (hull.length < 3) return false;
  const overlap = boolean([hull], other.paths, 'intersection');
  // Apply the face contact tolerance in-plane as well as through the stock.
  // Independently rounded strip ends can overlap by a micron at a butt seam.
  return overlap.length > 0 && offset(overlap, -tolerance / 2).length > 0;
}
export function interferences(pieces: Solid[]) {
  const reported = new Set<string>();
  const found: {a: string; b: string}[] = [],
    boxes = pieces.map(worldBox);
  const cached = new Map<Solid, Vector2[][]>();
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++) {
      let a = pieces[i],
        b = pieces[j];
      if (
        a.part.id === b.part.id ||
        a.part.parent === b.part.id ||
        b.part.parent === a.part.id ||
        a.part.opposite === b.part.id ||
        b.part.opposite === a.part.id
      )
        continue;
      const overlap = boxes[i].clone().intersect(boxes[j]).getSize(new Vector3());
      if (Math.min(overlap.x, overlap.y, overlap.z) <= tolerance) continue;
      const pair = JSON.stringify([a.part.id, b.part.id].sort());
      if (reported.has(pair)) continue;
      if (a.paths.reduce((n, r) => n + r.length, 0) > b.paths.reduce((n, r) => n + r.length, 0))
        [a, b] = [b, a];
      const tris = cached.get(a) ?? triangles(a.paths);
      cached.set(a, tris);
      const relative = b.world.clone().invert().multiply(a.world);
      if (tris.some((tri) => prismOverlap(tri, relative, a.part.thickness, b))) {
        found.push({a: a.part.id, b: b.part.id});
        reported.add(pair);
      }
    }
  return found;
}

const sectionTriangles = new WeakMap<Paths, Vector2[][]>();

// Intersect an extruded blank with a plane of constant Z in the target frame.
export function solidSection(paths: Paths, transform: Matrix4, thickness: number, z: number): Paths {
  const range = worldBox({paths, world: transform, part: {thickness}});
  if (z <= range.min.z || z >= range.max.z) return [];
  const mesh = sectionTriangles.get(paths) ?? triangles(paths);
  sectionTriangles.set(paths, mesh);
  const rings = mesh.flatMap(triangle => {
    const points = [0, -thickness].flatMap(depth =>
      triangle.map(p => new Vector3(p.x, p.y, depth).applyMatrix4(transform))
    );
    const section: Point[] = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      for (const [a, b] of [[points[i], points[j]], [points[i + 3], points[j + 3]], [points[i], points[i + 3]]]) {
        if (a.z === z) section.push({X: a.x, Y: a.y});
        if (b.z === z) section.push({X: b.x, Y: b.y});
        if ((a.z - z) * (b.z - z) >= 0) continue;
        const at = (z - a.z) / (b.z - a.z);
        section.push({X: a.x + at * (b.x - a.x), Y: a.y + at * (b.y - a.y)});
      }
    }
    const hull = convexHull(section);
    return hull.length >= 3 ? [hull] : [];
  });
  return boolean(rings);
}
