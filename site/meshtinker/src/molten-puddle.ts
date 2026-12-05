import type { CrossSection, Manifold, ManifoldToplevel, SimplePolygon, Vec3 } from 'manifold-3d';
import { Box3, Color, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { bounds, edgeIssues, indexedGeometry, weld, type MeshData } from './mesh';
import { transferAppearance, transferLocalRepair } from './transfer-appearance';
import { hasSelfIntersections, selfIntersectionRegions, simplifyCrossingRegions } from './mesh-intersections';
import { inspectMeshIssues } from './mesh-inspection';
import { sampleSurfaceColors } from './brickify';
import type { puddleColor } from './puddle-color';
import { refineCrossingFaces } from './refine-crossings';
import { relaxReconstruction } from './print-repair';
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

// Soften small grooves in the hot contours before they spread into long
// ridges. The separable kernel shrinks to zero at the unmelted surface.
function softenSection(field: Float32Array, grid: Grid, radius: number) {
  const offset = Math.round(radius / (2 * grid.cell));
  if (!offset) return field;
  const temp = field.slice();
  for (const [source, target, stride] of [[field, temp, 1], [temp, field, grid.nx]] as const) {
    for (let y = 2 * offset; y < grid.ny - 2 * offset; y++) for (let x = 2 * offset; x < grid.nx - 2 * offset; x++) {
      const i = y * grid.nx + x, d = offset * stride;
      target[i] = (6 * source[i] + 4 * (source[i - d] + source[i + d]) + source[i - 2 * d] + source[i + 2 * d]) / 16;
    }
  }
  return field;
}

function sample(field: Float32Array, i: number, stride: number, u: number, v: number) {
  return (1 - v) * ((1 - u) * field[i] + u * field[i + 1]) +
    v * ((1 - u) * field[i + stride] + u * field[i + stride + 1]);
}

function smoothstep(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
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
    const shoulderHeight = Math.min(drop * .32, height * .10, Math.sqrt(area) * .23);
    const shoulderWidth = shoulderHeight * (1.1 + spread);
    const top = poolHeight + shoulderHeight;
    // Usually only the liquid band needs sampling. If a grazing Boolean
    // fails the print checks, sample the same field through the whole model.
    const whole = resolution === undefined;
    const rect = outline.bounds(), bodyBox = body.boundingBox();
    if (whole) for (const axis of [0, 1]) {
      rect.min[axis] = Math.min(rect.min[axis], bodyBox.min[axis]);
      rect.max[axis] = Math.max(rect.max[axis], bodyBox.max[axis]);
    }
    const span = Math.max(rect.max[0] - rect.min[0], rect.max[1] - rect.min[1], whole ? bodyBox.max[2] - top : 0);
    const cell = span / (resolution ?? 224);
    const pad = shoulderWidth + 4 * cell;
    const grid = { x: rect.min[0] - pad, y: rect.min[1] - pad, cell,
      nx: Math.ceil((rect.max[0] - rect.min[0] + 2 * pad) / cell) + 1,
      ny: Math.ceil((rect.max[1] - rect.min[1] + 2 * pad) / cell) + 1 };
    const rimWidth = Math.min(Math.sqrt(area) * .24, poolHeight * (2.4 + spread));
    const band = Math.max(shoulderWidth, 3 * rimWidth) + 4 * cell;
    const footprint = sectionField(outline.toPolygons(), grid, band);
    const levels = 28, step = top / levels;
    const zAt = (layer: number) => layer <= levels ? layer * step : top + (layer - levels) * cell;
    const last = whole ? levels + Math.max(1, Math.ceil((bodyBox.max[2] - top) / cell) + 2) : levels;
    const sections = Array.from({ length: last + 1 }, (_, layer) => {
      const section = body.slice(zAt(layer));
      try {
        const field = sectionField(section.toPolygons(), grid, shoulderWidth + 4 * cell);
        return softenSection(field, grid, shoulderWidth * .32 * smoothstep(1 - layer / levels));
      } finally { section.delete(); }
    });
    const field = own(module.Manifold.levelSet(([x, y, z]) => {
      const gx = Math.max(0, Math.min(grid.nx - 1.00001, (x - grid.x) / cell));
      const gy = Math.max(0, Math.min(grid.ny - 1.00001, (y - grid.y) / cell));
      const ix = Math.floor(gx), iy = Math.floor(gy), i = iy * grid.nx + ix;
      const u = gx - ix, v = gy - iy, layer = z / cell, h = zAt(layer);
      const slice = Math.max(0, Math.min(last - .00001, layer));
      const lo = Math.floor(slice), t = slice - lo;
      const section = (1 - t) * sample(sections[lo], i, grid.nx, u, v) + t * sample(sections[lo + 1], i, grid.nx, u, v);
      if (whole && h >= top) return section * shoulderHeight / shoulderWidth;
      const edge = sample(footprint, i, grid.nx, u, v);
      // A low elliptical bead rolls underneath at its widest point. Its
      // crown rises gently inland and its underside rests on the build plate.
      const crown = poolHeight * (.78 + .22 * smoothstep(edge / (3 * rimWidth)));
      const waist = crown * .24;
      const pool = (crown - waist) * (1 - Math.hypot(Math.max(0, 1 - edge / rimWidth), (h - waist) / (crown - waist)));
      // In an axial section the fillet is a quarter ellipse. It leaves the
      // upper surface vertically and reaches the free liquid tangentially.
      const inset = whole ? 0 : 2 * cell * smoothstep((h - poolHeight) / shoulderHeight);
      const side = (section - inset) * shoulderHeight / shoulderWidth;
      const a = Math.max(0, shoulderHeight + pool), b = Math.max(0, shoulderHeight + side);
      const join = Math.max(pool, side, Math.hypot(a, b) - shoulderHeight);
      return Math.min(h + 2 * step, whole ? Infinity : top - h, join);
    }, { min: [grid.x, grid.y, -4 * cell], max: [grid.x + (grid.nx - 1) * cell, grid.y + (grid.ny - 1) * cell, (last + 2) * cell] }, cell));
    const shaped = own(field.warp(point => { point[2] = zAt(point[2] / cell); }));
    // Grid saddles can place separate sheets at identical coordinates.
    // Open those pinches on the sampled topology before trimming the bed.
    const raw = shaped.getMesh();
    const relaxed = relaxReconstruction({ positions: raw.vertProperties, indices: raw.triVerts });
    const surface = own(new module.Manifold(new module.Mesh({
      numProp: 3, vertProperties: relaxed.positions, triVerts: relaxed.indices,
    })));
    const grounded = own(surface.trimByPlane([0, 0, 1], 0));
    const wax = own(grounded.simplify(Math.min(step, cell) * .012));
    const joined = whole ? wax : own(own(body.trimByPlane([0, 0, 1], .45 * poolHeight)).add(wax));
    const result = own(own(own(joined.scale(1 / scale)).rotate([-90, 0, 0])).translate([center.x, box.min.y, center.z]));
    const lowered = { ...mesh, positions: mesh.positions.map((p, i) => i % 3 === 1 ? p - drop / scale : p) };
    return paintSolid(result, lowered, sourceId, color && { color, level: box.min.y + poolHeight / scale, height: shoulderHeight / scale });
  } finally { for (const item of owned.reverse()) item.delete(); }
}

type LiquidPaint = { color: NonNullable<ReturnType<typeof puddleColor>>; level: number; height: number };

function paintSolid(result: Manifold, lowered: MeshData, sourceId: number | undefined, liquid?: LiquidPaint): MeshData {
  const raw = result.getMesh();
  let output: MeshData = { positions: raw.vertProperties, indices: raw.triVerts };
  if (!lowered.appearance) return output;
  let parents = new Int32Array(raw.triVerts.length / 3).fill(-1);
  raw.runOriginalID.forEach((id, run) => {
    if (id === sourceId) parents.set(raw.faceID.subarray(raw.runIndex[run] / 3, raw.runIndex[run + 1] / 3), raw.runIndex[run] / 3);
  });
  // Long source triangles can span both the wax collar and the untouched
  // model. Subdivide them locally so their cold ends keep the original UVs.
  if (liquid) for (let pass = 0; pass < 5; pass++) {
    const { indices, positions } = output;
    const faces: number[] = [];
    for (let i = 0; i < indices.length; i += 3) {
      if (parents[i / 3] < 0) continue;
      const a = positions[3 * indices[i] + 1], b = positions[3 * indices[i + 1] + 1], c = positions[3 * indices[i + 2] + 1];
      const low = Math.min(a, b, c), high = Math.max(a, b, c);
      if (low < liquid.level + liquid.height && high > liquid.level && high - low > liquid.height * .5) faces.push(i / 3);
    }
    if (!faces.length) break;
    output = refineCrossingFaces({ ...output, appearance: { attributes: {}, materials: parents } }, faces);
    parents = new Int32Array(output.appearance!.materials);
  }
  const { indices, positions } = output;
  const geometry = indexedGeometry(lowered), tree = new MeshBVH(geometry, { indirect: true });
  const point = new Vector3(), vertex = new Vector3();
  try {
    const waxFaces: number[] = [];
    for (let face = 0; face < parents.length; face++) {
      const start = face * 3;
      const low = Math.min(positions[indices[start] * 3 + 1], positions[indices[start + 1] * 3 + 1], positions[indices[start + 2] * 3 + 1]);
      if (liquid && low < liquid.level + liquid.height) { waxFaces.push(face); continue; }
      if (parents[face] >= 0) continue;
      point.set(0, 0, 0);
      for (let k = 0; k < 3; k++) point.add(vertex.fromArray(positions, indices[start + k] * 3));
      parents[face] = tree.closestPointToPoint(point.multiplyScalar(1 / 3))!.faceIndex;
    }
    const painted = transferAppearance(lowered, output, parents);
    if (liquid) {
      const { color, level, height } = liquid;
      const { materials, attributes } = painted.appearance!;
      const uv = attributes.uv ??= { array: new Float32Array(indices.length * 2), itemSize: 2 };
      const tint = attributes.color ??= { array: new Float32Array(indices.length * 3).fill(1), itemSize: 3 };
      const sampleSource = sampleSurfaceColors(lowered, color.materials);
      const sourceColor = new Color(), mixed = new Color();
      for (const face of waxFaces) {
        const start = face * 3;
        materials[face] = color.texture.material;
        const collar = [0, 1, 2].some(k => positions[indices[start + k] * 3 + 1] > level);
        for (let k = start; k < start + 3; k++) {
          point.fromArray(positions, indices[k] * 3);
          tint.array.fill(1, k * tint.itemSize, (k + 1) * tint.itemSize);
          if (collar) {
            color.waxColor(point, mixed);
            const weight = smoothstep((point.y - level) / height);
            if (weight > 0) {
              const donor = parents[face] < 0 ? tree.closestPointToPoint(point) : undefined;
              const local = sampleSource(donor?.point ?? point, donor?.faceIndex ?? parents[face]);
              mixed.lerp(sourceColor.setHex(local), weight);
            }
            mixed.toArray(tint.array, k * tint.itemSize);
            uv.array.set([color.whiteU, .5], 2 * k);
          } else {
            uv.array.set([color.u(point.x), color.v(point.z)], 2 * k);
          }
        }
      }
    }
    return painted;
  } finally { geometry.dispose(); }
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
