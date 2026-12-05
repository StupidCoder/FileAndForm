import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon, Vec3 } from 'manifold-3d';
import { Box3, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { bounds, edgeIssues, indexedGeometry, weld, type MeshData } from './mesh';
import { transferAppearance, transferLocalRepair } from './transfer-appearance';
import { hasSelfIntersections, selfIntersectionRegions, simplifyCrossingRegions } from './mesh-intersections';
import { inspectMeshIssues } from './mesh-inspection';
import type { puddleColor } from './puddle-color';
import type { MeltSettings } from './melt';

type Grid = { x: number; y: number; nx: number; ny: number; cell: number };

// Signed distance in a narrow band around all the outlines. Scanline parity
// handles holes and separate islands. Only nearby edges need exact distances.
function sectionField(polygons: SimplePolygon[], grid: Grid, band: number) {
  const { x, y, nx, ny, cell } = grid;
  const field = new Float32Array(nx * ny).fill(band);
  const hits = Array.from({ length: ny }, () => [] as number[]);
  for (const polygon of polygons) for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
    const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const left = Math.max(0, Math.ceil((Math.min(ax, bx) - band - x) / cell));
    const right = Math.min(nx - 1, Math.floor((Math.max(ax, bx) + band - x) / cell));
    const first = Math.max(0, Math.ceil((Math.min(ay, by) - band - y) / cell));
    const last = Math.min(ny - 1, Math.floor((Math.max(ay, by) + band - y) / cell));
    for (let row = first; row <= last; row++) {
      const py = y + row * cell - ay;
      if ((py >= 0) !== (py >= dy)) hits[row].push(ax + py * dx / dy);
      for (let col = left; col <= right; col++) {
        const px = x + col * cell - ax;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
        const index = row * nx + col;
        field[index] = Math.min(field[index], Math.hypot(px - t * dx, py - t * dy));
      }
    }
  }
  for (let row = 0; row < ny; row++) {
    const edges = hits[row].sort((a, b) => a - b);
    let next = 0;
    for (let col = 0; col < nx; col++) {
      while (next < edges.length && edges[next] <= x + col * cell) next++;
      if (!(next % 2)) field[row * nx + col] *= -1;
    }
  }
  return field;
}

function sample(field: Float32Array, i: number, stride: number, u: number, v: number) {
  return (1 - v) * ((1 - u) * field[i] + u * field[i + 1]) +
    v * ((1 - u) * field[i + stride] + u * field[i + stride + 1]);
}

export function moltenPuddle(module: ManifoldToplevel, solid: Manifold, mesh: MeshData, sourceId: number | undefined, settings: MeltSettings,
  color: ReturnType<typeof puddleColor>, resolution: number | undefined) {
  const amount = Math.max(0, Math.min(1, settings.amount / 100));
  if (!amount) return mesh;
  const box = bounds(mesh), size = box.getSize(new Vector3()), center = box.getCenter(new Vector3());
  if (!size.y) throw Error('Melt needs a model with some height.');
  const scale = 100 / Math.max(size.x, size.y, size.z);
  const height = size.y * scale;
  const drop = amount * height;
  const spread = Math.max(0, Math.min(1, settings.spread / 100));
  const owned: (Manifold | CrossSection)[] = [];
  function own<T extends Manifold | CrossSection>(value: T) { owned.push(value); return value; }
  try {
    // Work in a local Z-up frame. Geometry above the liquid keeps its
    // original surface, including faces much finer than the puddle grid.
    const shifted = own(solid.translate([-center.x, -box.min.y, -center.z]));
    const upright = own(own(shifted.rotate([90, 0, 0])).scale(scale));
    const body = own(upright.translate([0, 0, -drop]));
    const low = own(body.trimByPlane([0, 0, -1], 0));
    const shadow = own(low.project());
    if (shadow.isEmpty()) throw Error('No material reached the plate.');
    const area = shadow.area();
    const depth = low.volume() / area;
    const growth = spread * Math.sqrt(Math.max(0, depth * drop)) * .55;
    // Round and close narrow clefts in the wetted footprint. Far-apart feet
    // continue to make independent puddles until their rims reach each other.
    const rounding = Math.min(drop * .18, Math.sqrt(area) * .14);
    const swollen = own(shadow.offset(growth + rounding, 'Round', 2, 48));
    const outline = own(swollen.offset(-rounding, 'Round', 2, 48));
    const poolHeight = Math.min(drop * .25, height * .035, Math.max(height * .012 * Math.sqrt(amount), depth * .24));
    const fillet = Math.min(drop * .24, height * .07, Math.sqrt(area) * .17);
    const top = poolHeight + fillet;
    function makePool(upper: Manifold, resolution: number) {
      const rect = outline.bounds();
      const cell = Math.max(rect.max[0] - rect.min[0], rect.max[1] - rect.min[1]) / resolution;
      const pad = 4 * cell;
      const grid = { x: rect.min[0] - pad, y: rect.min[1] - pad, cell,
        nx: Math.ceil((rect.max[0] - rect.min[0] + 2 * pad) / cell) + 1,
        ny: Math.ceil((rect.max[1] - rect.min[1] + 2 * pad) / cell) + 1 };
      const band = fillet + 4 * cell;
      const footprint = sectionField(outline.toPolygons(), grid, band);
      const levels = 18, step = top / levels;
      const sections = Array.from({ length: levels + 1 }, (_, layer) => {
        const section = body.slice(layer * step);
        try { return sectionField(section.toPolygons(), grid, band); }
        finally { section.delete(); }
      });
      const rim = Math.min(poolHeight * .42, Math.max(cell, growth * .3));
      // Sample the thin vertical band in stretched coordinates so a shallow
      // puddle still has a rounded rim and a resolved, curved liquid meniscus.
      const liquid = own(module.Manifold.levelSet(([x, y, z]) => {
        const gx = Math.max(0, Math.min(grid.nx - 1.00001, (x - grid.x) / cell));
        const gy = Math.max(0, Math.min(grid.ny - 1.00001, (y - grid.y) / cell));
        const ix = Math.floor(gx), iy = Math.floor(gy), i = iy * grid.nx + ix;
        const u = gx - ix, v = gy - iy, h = z * step / cell;
        const edge = sample(footprint, i, grid.nx, u, v);
        const side = rim - edge, cap = rim + h - poolHeight;
        const pool = rim - Math.hypot(Math.max(0, side), Math.max(0, cap)) - Math.min(0, Math.max(side, cap));
        const layer = Math.max(0, Math.min(levels - .00001, h / step));
        const lo = Math.floor(layer), t = layer - lo;
        const section = (1 - t) * sample(sections[lo], i, grid.nx, u, v) + t * sample(sections[lo + 1], i, grid.nx, u, v);
        // Fade the sampled shoulder just inside the exact surface at the top
        // of the band. The Boolean then exposes the original triangles there.
        const inset = 2 * cell * Math.min(1, Math.max(0, (h - poolHeight) / fillet));
        const bodyDistance = section - inset;
        const blend = Math.max(0, fillet - Math.abs(pool - bodyDistance));
        const join = Math.max(pool, bodyDistance) + blend * blend / (4 * fillet);
        return Math.min(h, top - h, edge, join);
      }, { min: [grid.x, grid.y, -2 * cell], max: [grid.x + (grid.nx - 1) * cell, grid.y + (grid.ny - 1) * cell, (levels + 2) * cell] }, cell));
      const wax = own(liquid.scale([1, 1, step / cell]));
      const smoothPool = own(wax.simplify(Math.min(step, cell) * .015));
      return own(upper.add(smoothPool));
    }
    const exactSeam = resolution === undefined;
    const seam = (exactSeam ? .92 : .45) * poolHeight;
    const upper = own(body.trimByPlane([0, 0, 1], seam));
    let joined: Manifold;
    if (exactSeam) {
      // For a grazing cut, stitch a planar liquid top to the exact body.
      // A small positive overlap also connects shallow, sloping overhangs.
      const wetted = own(body.trimByPlane([0, 0, -1], -poolHeight));
      const base = own(outline.add(own(wetted.project())));
      joined = own(upper.add(own(base.extrude(poolHeight))));
    } else joined = makePool(upper, resolution);
    const result = own(own(own(joined.scale(1 / scale)).rotate([-90, 0, 0])).translate([center.x, box.min.y, center.z]));
    const lowered = { ...mesh, positions: mesh.positions.map((p, i) => i % 3 === 1 ? p - drop / scale : p) };
    return paintSolid(result, lowered, sourceId, color);
  } finally { for (const item of owned.reverse()) item.delete(); }
}

function paintSolid(result: Manifold, lowered: MeshData, sourceId: number | undefined, color?: ReturnType<typeof puddleColor>): MeshData {
  const { vertProperties: positions, triVerts: indices, faceID, runIndex, runOriginalID } = result.getMesh();
  const output = { positions, indices };
  if (!lowered.appearance) return output;
  const parents = new Int32Array(indices.length / 3).fill(-1);
  runOriginalID.forEach((id, run) => {
    if (id === sourceId) parents.set(faceID.subarray(runIndex[run] / 3, runIndex[run + 1] / 3), runIndex[run] / 3);
  });
  const geometry = color ? undefined : indexedGeometry(lowered);
  const tree = geometry && new MeshBVH(geometry, { indirect: true });
  const point = new Vector3(), vertex = new Vector3();
  try {
    const waxFaces: number[] = [];
    for (let face = 0; face < parents.length; face++) {
      if (parents[face] >= 0) continue;
      if (color) { waxFaces.push(face); continue; }
      point.set(0, 0, 0);
      for (let k = 0; k < 3; k++) point.add(vertex.fromArray(positions, indices[3 * face + k] * 3));
      parents[face] = tree!.closestPointToPoint(point.multiplyScalar(1 / 3))!.faceIndex;
    }
    const painted = transferAppearance(lowered, output, parents);
    if (color) {
      const { materials, attributes } = painted.appearance!;
      const uv = attributes.uv ??= { array: new Float32Array(indices.length * 2), itemSize: 2 };
      for (const face of waxFaces) {
        materials[face] = color.texture.material;
        for (let k = face * 3; k < face * 3 + 3; k++) {
          uv.array[2 * k] = color.u(positions[indices[k] * 3]);
          uv.array[2 * k + 1] = color.v(positions[indices[k] * 3 + 2]);
        }
      }
    }
    return painted;
  } finally { geometry?.dispose(); }
}

function patchMicroCrossings(module: ManifoldToplevel, mesh: MeshData, regions: Vector3[][],
  make: (mesh: MeshData, id?: number) => Manifold | undefined, isSolid: (mesh: MeshData) => boolean) {
  // Enclose microscopic intersecting facets in a local solid patch. This
  // removes buried triangles, including tiny folds inherited from the import.
  if (regions.length > 32) return;
  const id = module.Manifold.reserveIDs(1);
  const original = make(mesh, id);
  if (!original) return;
  const modelBox = bounds(mesh), extent = modelBox.getSize(new Vector3()).length();
  const owned: Manifold[] = [];
  try {
    for (const corners of regions) {
      const box = new Box3().setFromPoints(corners);
      if (box.getSize(new Vector3()).length() > extent * .012) continue;
      const center = box.getCenter(new Vector3()), margin = extent * .0003;
      const support: Vec3[] = [];
      for (const p of corners) {
        p.sub(center).multiplyScalar(1.05).add(center);
        for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
          const point = p.toArray();
          point[axis] += sign * margin;
          point[1] = Math.max(modelBox.min.y, point[1]);
          support.push(point);
        }
      }
      owned.push(module.Manifold.hull(support));
    }
    if (!owned.length) return;
    const united = module.Manifold.union([original, ...owned]);
    owned.push(united);
    const patched = paintSolid(united, mesh, id);
    if (isSolid(patched) && !hasSelfIntersections(patched)) return patched;
  } finally { for (const model of owned.reverse()) model.delete(); }
}

// Float32 export and a Boolean intersection through a very skinny triangle
// can leave a local fold. Repair only the affected neighbourhood.
export async function resolvePuddleSeam(module: ManifoldToplevel, mesh: MeshData,
  make: (mesh: MeshData, id?: number) => Manifold | undefined, isSolid: (mesh: MeshData) => boolean) {
  const regions = selfIntersectionRegions(mesh);
  if (!regions.length) return mesh;
  const patches = regions.map(({ faces }) => {
    const points = new Set<number>();
    for (const face of faces) for (let k = 0; k < 3; k++) points.add(mesh.indices[3 * face + k]);
    return [...points].map(i => new Vector3().fromArray(mesh.positions, 3 * i));
  });
  const patched = patchMicroCrossings(module, mesh, patches, make, isSolid);
  if (patched) return patched;
  const repair = await simplifyCrossingRegions(mesh, regions, isSolid);
  if (repair) return transferLocalRepair(mesh, repair.indices);
}

// STL reconstructs connectivity from the coordinates of independent triangle
// corners. Resolve sub-tolerance contacts before accepting a printable mesh.
export async function printablePuddle(module: ManifoldToplevel, source: MeshData,
  make: (mesh: MeshData, id?: number) => Manifold | undefined, isSolid: (mesh: MeshData) => boolean) {
  let mesh = await resolvePuddleSeam(module, source, make, isSolid);
  for (let pass = 0; mesh && pass < 3; pass++) {
    const faces: number[] = [];
    const packed = weld(mesh, faces);
    const { open, branching } = edgeIssues(packed);
    if (!open && !branching) {
      packed.appearance = faces.length === mesh.indices.length / 3 ? mesh.appearance :
        transferAppearance(mesh, packed, faces).appearance;
      if (isSolid(packed) && !hasSelfIntersections(packed)) return packed;
      mesh = await resolvePuddleSeam(module, packed, make, isSolid);
    } else {
      const patches = inspectMeshIssues(packed).map(({ segments }) => {
        const points: Vector3[] = [];
        for (let i = 0; i < segments.length; i += 3) points.push(new Vector3().fromArray(segments, i));
        return points;
      });
      mesh = patchMicroCrossings(module, mesh, patches, make, isSolid);
    }
  }
}
