import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import type { ManifoldToplevel, Vec3 } from 'manifold-3d';
import { bounds, compact, edgeKey, indexedGeometry, weld, type MeshData } from './mesh';
import { meshComponents } from './mesh-inspection';
import { relaxReconstruction } from './print-repair';
import { knitIsosurface } from './knit-isosurface';
import { MeshoptSimplifier } from 'meshoptimizer';
import { selfIntersectionRegions } from './mesh-intersections';
import { voxelField } from './voxel';

import type { KnitSettings } from './tinker-settings';

type StrandPoint = { point: Vector3; normal: Vector3 };
type Course = { points: StrandPoint[]; lengths: number[]; length: number };

// Measure distance along the surface from a low point on each component.
// A row can split at the shoulders and continue around each arm. Distance
// also advances across horizontal surfaces, which a stack of Y slices misses.
function courses(mesh: MeshData, spacing: number): Course[] {
  const { indices, positions } = mesh;
  const points = Array.from({ length: positions.length / 3 }, (_, v) => new Vector3().fromArray(positions, 3 * v));
  const neighbors = points.map(() => [] as number[]);
  const normals = points.map(() => new Vector3());
  const delta = new Vector3(), normal = new Vector3();
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k], b = indices[k + 1], c = indices[k + 2];
    normal.subVectors(points[b], points[a]).cross(delta.subVectors(points[c], points[a]));
    normals[a].add(normal); normals[b].add(normal); normals[c].add(normal);
    neighbors[a].push(b); neighbors[b].push(c); neighbors[c].push(a);
  }
  normals.forEach(n => n.normalize());
  let distance = new Float64Array(points.length).fill(Infinity);
  const queue = new Int32Array(points.length + 1), queued = new Uint8Array(points.length);
  let head = 0, tail = 0;
  function enqueue(v: number) {
    if (queued[v]) return;
    queued[v] = 1; queue[tail] = v; tail = (tail + 1) % queue.length;
  }
  for (const component of meshComponents(mesh).components) {
    let seed = indices[3 * component[0]];
    for (const face of component) for (let i = 0; i < 3; i++) {
      const v = indices[3 * face + i];
      if (points[v].y < points[seed].y) seed = v;
    }
    distance[seed] = 0; enqueue(seed);
  }
  while (head !== tail) {
    const a = queue[head]; head = (head + 1) % queue.length; queued[a] = 0;
    for (const b of neighbors[a]) {
      const d = distance[a] + points[a].distanceTo(points[b]);
      if (d >= distance[b] - spacing * .0001) continue;
      distance[b] = d; enqueue(b);
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const previous = distance;
    distance = previous.map((d, v) => .5 * (d + neighbors[v].reduce((sum, id) => sum + previous[id], 0) / neighbors[v].length));
  }

  type Node = StrandPoint & { next?: Node; used?: boolean };
  const rows = new Map<number, Map<number, Node>>();
  for (let k = 0; k < indices.length; k += 3) {
    const ids = indices.subarray(k, k + 3);
    const da = distance[ids[0]], db = distance[ids[1]], dc = distance[ids[2]];
    const first = Math.ceil(Math.min(da, db, dc) / spacing - .37);
    for (let row = first; (row + .37) * spacing < Math.max(da, db, dc); row++) {
      const level = (row + .37) * spacing;
      let nodes = rows.get(row);
      if (!nodes) rows.set(row, nodes = new Map());
      let from: Node | undefined, to: Node | undefined;
      for (let i = 0; i < 3; i++) {
        const a = ids[i], b = ids[(i + 1) % 3];
        if ((distance[a] <= level) === (distance[b] <= level)) continue;
        const key = edgeKey(a, b, points.length);
        let node = nodes.get(key);
        if (!node) {
          const t = (level - distance[a]) / (distance[b] - distance[a]);
          node = { point: points[a].clone().lerp(points[b], t), normal: normals[a].clone().lerp(normals[b], t).normalize() };
          nodes.set(key, node);
        }
        if (distance[a] < distance[b]) from = node;
        else to = node;
      }
      if (from && to) from.next = to;
    }
  }
  const result: Course[] = [];
  for (const nodes of rows.values()) for (const start of nodes.values()) {
    if (start.used) continue;
    const ring: Node[] = [];
    let node: Node | undefined = start;
    let seam = 0;
    while (node && !node.used) {
      node.used = true;
      if (ring.length && node.point.z < ring[seam].point.z) seam = ring.length;
      ring.push(node); node = node.next;
    }
    if (node !== start || ring.length < 3) continue;
    const ordered = ring.slice(seam).concat(ring.slice(0, seam));
    const lengths = [0];
    for (let i = 0; i < ordered.length; i++)
      lengths.push(lengths[i] + ordered[i].point.distanceTo(ordered[(i + 1) % ordered.length].point));
    result.push({ points: ordered, lengths, length: lengths[ordered.length] });
  }
  return result;
}

// One period of stockinette yarn in course, wale and outward coordinates.
// The two legs rise past the head of the loop in the row below.
const stitch = new CatmullRomCurve3([
  [-.5, -.43, -.2], [-.31, -.54, -.35], [-.13, -.39, .05], [-.22, .1, .6],
  [-.29, .50, .4], [-.18, .66, -.2], [0, .70, -.55], [.18, .66, -.2],
  [.29, .50, .4], [.22, .1, .6], [.13, -.39, .05], [.31, -.54, -.35], [.5, -.43, -.2],
].map(([x, y, z]) => new Vector3(x, y, z))).getPoints(24);

function traceYarn(course: Course, pitch: number, spacing: number, radius: number, tree: MeshBVH,
    segment: (a: Vector3, b: Vector3) => void) {
  const count = Math.round(course.length / pitch);
  if (count < 2) return;
  const width = course.length / count;
  const { points, lengths } = course;
  const tangent = new Vector3(), up = new Vector3(), normal = new Vector3(), probe = new Vector3(), first = new Vector3(), last = new Vector3();
  const hit: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
  let edge = 0;
  for (let i = 0; i < count; i++) for (let k = 0; k < stitch.length - 1; k++) {
    const p = stitch[k], arc = (i + .5 + p.x) * width;
    while (edge > 0 && lengths[edge] > arc) edge--;
    while (edge + 1 < points.length && lengths[edge + 1] <= arc) edge++;
    const a = points[edge], b = points[(edge + 1) % points.length];
    const t = (arc - lengths[edge]) / (lengths[edge + 1] - lengths[edge] || 1);
    tangent.subVectors(b.point, a.point).normalize();
    normal.copy(a.normal).lerp(b.normal, t).normalize();
    up.crossVectors(tangent, normal).normalize();
    probe.copy(a.point).lerp(b.point, t).addScaledVector(up, p.y * spacing);
    tree.closestPointToPoint(probe, hit);
    probe.copy(hit.point).addScaledVector(normal, (.52 + .65 * p.z) * radius);
    if (i || k) segment(last, probe);
    else first.copy(probe);
    last.copy(probe);
  }
  segment(last, first);
}

export function knitSkin(module: ManifoldToplevel, mesh: MeshData, settings: KnitSettings) {
  const box = bounds(mesh), span = Math.max(...box.getSize(new Vector3()).toArray());
  const pitch = span * MathUtils.clamp(settings.size, 4, 12) / 100, spacing = pitch * .74;
  const radius = pitch * MathUtils.clamp(settings.thickness, 23, 45) / 200;
  const detail = Math.round(MathUtils.clamp(span / pitch * 4, 52, 94));
  const base = voxelField(mesh, detail, false, true) ?? voxelField(mesh, detail, true, true)!;
  const proxy = module.Manifold.levelSet(base.sdf, base.bounds, base.unit);
  try {
    const sampled = proxy.refineToLength(spacing * .55);
    let skin: MeshData;
    try {
      const { vertProperties, triVerts } = sampled.getMesh();
      skin = relaxReconstruction({ positions: vertProperties, indices: triVerts });
    } finally { sampled.delete(); }
    const geometry = indexedGeometry(skin);
    try {
      const tree = new MeshBVH(geometry, { indirect: true });
      const cell = Math.max(span / 210, Math.min(radius * .58, pitch / 10));
      const padding = 2 * base.unit + 2 * radius + 3 * cell;
      const min = box.min.clone().addScalar(-padding), max = box.max.clone().addScalar(padding);
      const [nx, ny, nz] = max.clone().sub(min).divideScalar(cell).ceil().addScalar(1).toArray();
      const slab = nx * ny;
      const yarn = new Float32Array(slab * nz).fill(-2 * cell);
      const start = new Vector3(), end = new Vector3(), axis = new Vector3();
      const band = (radius + 2 * cell) / cell;
      function capsule(a: Vector3, b: Vector3) {
        start.subVectors(a, min).divideScalar(cell);
        end.subVectors(b, min).divideScalar(cell);
        axis.subVectors(end, start);
        const length2 = axis.lengthSq() || 1;
        const left = Math.max(0, Math.ceil(Math.min(start.x, end.x) - band)), right = Math.min(nx - 1, Math.max(start.x, end.x) + band);
        const low = Math.max(0, Math.ceil(Math.min(start.y, end.y) - band)), high = Math.min(ny - 1, Math.max(start.y, end.y) + band);
        const back = Math.max(0, Math.ceil(Math.min(start.z, end.z) - band)), front = Math.min(nz - 1, Math.max(start.z, end.z) + band);
        for (let z = back; z <= front; z++) for (let y = low; y <= high; y++) for (let x = left; x <= right; x++) {
          const dx = x - start.x, dy = y - start.y, dz = z - start.z;
          const t = MathUtils.clamp((dx * axis.x + dy * axis.y + dz * axis.z) / length2, 0, 1);
          const distance = radius - cell * Math.sqrt((dx - t * axis.x) ** 2 + (dy - t * axis.y) ** 2 + (dz - t * axis.z) ** 2);
          const at = x + nx * y + slab * z;
          if (distance > yarn[at]) yarn[at] = distance;
        }
      }
      for (const course of courses(skin, spacing)) traceYarn(course, pitch, spacing, radius, tree, capsule);
      const p: Vec3 = [0, 0, 0];
      for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
        p[1] = min.y + cell * y; p[2] = min.z + cell * z;
        for (let x = 0; x < nx; x++) {
          p[0] = min.x + cell * x;
          const i = x + nx * y + slab * z, body = base.sdf(p) * base.unit * 2;
          const blend = Math.max(0, 1 - Math.abs(yarn[i] - body) / radius);
          yarn[i] = Math.max(yarn[i], body) + .25 * radius * blend * blend;
        }
      }
      // Filter sub-cell gaps where a loop enters the fabric backing.
      let field = yarn, temp = new Float32Array(field.length);
      for (const stride of [1, nx, slab]) {
        temp.set(field);
        for (let i = stride; i < field.length - stride; i++)
          temp[i] = .2 * field[i - stride] + .6 * field[i] + .2 * field[i + stride];
        [field, temp] = [temp, field];
      }
      return knitIsosurface(field, nx, ny, nz, min, cell);
    } finally { geometry.dispose(); }
  } finally { proxy.delete(); }
}


// Decimate the fabric while pinning tight yarn contacts where a previous
// collapse joined two sheets or pushed one through another.
export async function simplifyFabric(mesh: MeshData, tolerance: number, valid: (mesh: MeshData) => boolean) {
  await MeshoptSimplifier.ready;
  const count = mesh.positions.length / 3;
  const lock = new Uint8Array(count);
  if (MeshoptSimplifier.supported) for (let pass = 0; pass < 5; pass++) {
    const [indices] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3,
      new Float32Array(0), 0, [], lock, Math.floor(mesh.indices.length / 27) * 3, tolerance, ['ErrorAbsolute']);
    const surface = { positions: mesh.positions, indices };
    const candidate = weld(compact(surface));
    if (valid(candidate)) return candidate;
    const previous = lock.slice();
    const counts = new Map<number, number>();
    for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
      const key = edgeKey(indices[i + k], indices[i + (k + 1) % 3], count);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, degree] of counts) if (degree !== 2) {
      lock[Math.floor(key / count)] = 1;
      lock[key % count] = 1;
    }
    for (const { faces } of selfIntersectionRegions(surface)) for (const face of faces)
      for (let k = 0; k < 3; k++) lock[indices[3 * face + k]] = 1;
    if (lock.every((v, i) => v === previous[i])) break;
    for (let ring = 0; ring < 2; ring++) {
      const prior = lock.slice();
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
        if (prior[a] || prior[b] || prior[c]) lock[a] = lock[b] = lock[c] = 1;
      }
    }
  }
  const original = weld(mesh);
  if (valid(original)) return original;
  throw Error('Could not make a closed knit surface. Try a different stitch size.');
}
