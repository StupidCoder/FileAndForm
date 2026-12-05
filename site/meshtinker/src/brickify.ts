import { Color, DoubleSide, MathUtils, Matrix3, MirroredRepeatWrapping, Ray, RepeatWrapping, SRGBColorSpace, Triangle, Vector2, Vector3 } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { bounds, indexedGeometry, type MeshData } from './mesh';
import { floodExterior, rasterizeCells } from './voxel';
import { planBrickAssembly, taperPosition, type BrickAssembly } from './brick-connections';
import { emptyBrickCell as empty, interiorBrickCell as interior, packBricks } from './brick-packing';

export const brickPitch = 8;
export const brickHeight = 9.6;
export const studRadius = 2.4;
export const studHeight = 1.6;

export type BrickSettings = { studs: number; palette: 'lego' | 'model'; detailedUnderside?: boolean; includeSlopes?: boolean };
export const brickDetailRange = { min: 8, max: 40 };
export const defaultBrickSettings: BrickSettings = { studs: 20, palette: 'lego', detailedUnderside: true, includeSlopes: true };

export type BrickShape = 'slope' | 'inverted';
export type BrickTurn = 0 | 1 | 2 | 3;
export type Brick = { x: number; y: number; z: number; width: number; depth: number; color: number; shape?: BrickShape; turn?: BrickTurn };
export type BrickLayout = { bricks: Brick[]; size: [number, number, number]; settings: BrickSettings; assembly?: BrickAssembly };
export type BrickMaterialSample = {
  color: [number, number, number];
  vertexColors: boolean;
  map?: {
    pixels: Uint8ClampedArray; width: number; height: number; channel: number;
    matrix: number[]; wrapS: number; wrapT: number; flipY: boolean; srgb: boolean;
  };
};

// Opaque LDraw colors, restricted to a set of common brick colors.
// https://ldraw.org/parts/colour.html
export const legoBrickColors = [
  0x1b2a34, 0x646464, 0x969696, 0xf4f4f4, 0xd7ba8c, 0x897d62, 0x5f3109, 0xaa7d55,
  0xb40000, 0x720012, 0xd67923, 0xfcac00, 0xfac80a, 0xff9ecd, 0xa06eb9, 0x671f81,
  0x1e5aa8, 0x19325a, 0x7396c8, 0x9dc3f7, 0x00852b, 0x00451a, 0x58ab41, 0xa5ca18, 0x00aaa4,
] as const;
const fallbackColor = 0x1e5aa8;

export function sampleSurfaceColors(mesh: MeshData, materials: BrickMaterialSample[], tree?: MeshBVH) {
  if (!mesh.appearance || !materials.length) return () => fallbackColor;
  const { appearance } = mesh;
  const hit = {} as HitPointInfo;
  const triangle = new Triangle(), weights = new Vector3();
  const uv = new Vector2(), matrix = new Matrix3();
  const color = new Color(), textureColor = new Color();

  function attributeAt(attribute: string, face: number, component: number) {
    const { array, itemSize } = appearance.attributes[attribute];
    const start = face * 3 * itemSize + component;
    return weights.x * array[start] + weights.y * array[start + itemSize] + weights.z * array[start + itemSize * 2];
  }

  function wrap(value: number, mode: number) {
    if (mode === RepeatWrapping) return MathUtils.euclideanModulo(value, 1);
    if (mode === MirroredRepeatWrapping) {
      const tile = MathUtils.euclideanModulo(value, 2);
      return tile > 1 ? 2 - tile : tile;
    }
    return MathUtils.clamp(value, 0, 1);
  }

  return (point: Vector3, knownFace?: number) => {
    if (knownFace === undefined && !tree?.closestPointToPoint(point, hit)) return fallbackColor;
    const face = knownFace ?? hit.faceIndex, material = materials[appearance.materials[face]];
    if (!material) return fallbackColor;
    color.setRGB(...material.color);
    const map = material.map, uvName = map?.channel ? `uv${map.channel}` : 'uv';
    const hasUv = map && appearance.attributes[uvName];
    const hasVertexColor = material.vertexColors && appearance.attributes.color;
    if (hasUv || hasVertexColor) {
      triangle.a.fromArray(mesh.positions, mesh.indices[face * 3] * 3);
      triangle.b.fromArray(mesh.positions, mesh.indices[face * 3 + 1] * 3);
      triangle.c.fromArray(mesh.positions, mesh.indices[face * 3 + 2] * 3);
      if (triangle.getBarycoord(knownFace === undefined ? hit.point : point, weights)) {
        if (hasVertexColor) color.multiply(textureColor.setRGB(
          attributeAt('color', face, 0), attributeAt('color', face, 1), attributeAt('color', face, 2)));
        if (hasUv) {
          uv.set(attributeAt(uvName, face, 0), attributeAt(uvName, face, 1)).applyMatrix3(matrix.fromArray(map.matrix));
          const u = wrap(uv.x, map.wrapS), v = wrap(uv.y, map.wrapT);
          const x = Math.min(map.width - 1, Math.floor(u * map.width));
          const y = Math.min(map.height - 1, Math.floor((map.flipY ? 1 - v : v) * map.height));
          const at = (x + y * map.width) * 4;
          color.multiply(textureColor.setRGB(map.pixels[at] / 255, map.pixels[at + 1] / 255, map.pixels[at + 2] / 255,
            map.srgb ? SRGBColorSpace : undefined));
        }
      }
    }
    return color.getHex();
  };
}

const channels = (color: number) => [color >> 16 & 255, color >> 8 & 255, color & 255];

function modelPalette(samples: Map<number, number>) {
  type Sample = { rgb: number[]; count: number };
  const buckets: Sample[][] = [[...samples].map(([color, count]) => ({ rgb: channels(color), count }))];
  // Split the broadest remaining range at its weighted median, so flat
  // colors stay intact while gradients are represented by a small palette.
  while (buckets.length < 16) {
    let candidate = -1, widest = 0, axis = 0;
    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i];
      if (bucket.length < 2) continue;
      for (let channel = 0; channel < 3; channel++) {
        let minimum = 255, maximum = 0;
        for (const { rgb } of bucket) {
          minimum = Math.min(minimum, rgb[channel]);
          maximum = Math.max(maximum, rgb[channel]);
        }
        if (maximum - minimum > widest) { candidate = i; widest = maximum - minimum; axis = channel; }
      }
    }
    if (candidate < 0) break;
    const bucket = buckets[candidate];
    bucket.sort((a, b) => a.rgb[axis] - b.rgb[axis]);
    const median = bucket.reduce((sum, sample) => sum + sample.count, 0) / 2;
    let split = 1, count = bucket[0].count;
    while (split < bucket.length - 1 && count < median) count += bucket[split++].count;
    buckets.splice(candidate, 1, bucket.slice(0, split), bucket.slice(split));
  }
  return buckets.map(bucket => {
    const count = bucket.reduce((sum, sample) => sum + sample.count, 0);
    const average = [0, 1, 2].map(channel => Math.round(bucket.reduce(
      (sum, sample) => sum + sample.rgb[channel] * sample.count, 0) / count));
    return average[0] << 16 | average[1] << 8 | average[2];
  });
}

function colorMap(samples: Map<number, number>, palette: readonly number[]) {
  const swatches = palette.map(channels);
  return new Map([...samples.keys()].map(color => {
    const [r, g, b] = channels(color);
    let closest = 0, least = Infinity;
    swatches.forEach(([red, green, blue], i) => {
      const distance = .3 * (red - r) ** 2 + .55 * (green - g) ** 2 + .15 * (blue - b) ** 2;
      if (distance < least) { least = distance; closest = i; }
    });
    return [color, palette[closest]];
  }));
}

export function brickify(mesh: MeshData, settings: BrickSettings, materials: BrickMaterialSample[]): BrickLayout {
  const box = bounds(mesh), extent = box.getSize(new Vector3());
  const longest = Math.max(...extent.toArray());
  if (!Number.isFinite(longest) || longest <= 0 || !mesh.indices.length)
    throw Error('Brickify needs a model with measurable dimensions.');
  const studs = Number.isFinite(settings.studs) ?
    MathUtils.clamp(Math.round(settings.studs), brickDetailRange.min, brickDetailRange.max) : defaultBrickSettings.studs;
  const step = longest / studs;
  const pitch = new Vector3(step, step * brickHeight / brickPitch, step);
  const [nx, ny, nz] = extent.clone().divide(pitch).toArray().map(length => Math.max(1, Math.ceil(length - 1e-6)));
  const size: [number, number, number] = [nx, ny, nz];
  const origin = box.getCenter(new Vector3()).sub(new Vector3(...size).multiply(pitch).multiplyScalar(.5));
  // Keep the first layer aligned with the model's bottom. A padded, finer
  // occupancy grid preserves open surfaces and fills enclosed volumes.
  origin.y = box.min.y;
  const half = pitch.clone().multiplyScalar(.5);
  const fineSize: [number, number, number] = [nx * 2 + 2, ny * 2 + 2, nz * 2 + 2];
  const [fx, fy] = fineSize, fineSlab = fx * fy;
  const fine = rasterizeCells(mesh, origin.clone().sub(half), half, fineSize);
  floodExterior(fine, fineSize);

  const slab = nx * ny, occupied = new Int32Array(slab * nz).fill(empty);
  let largestCount = 0, bestCell = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const index = x + y * nx + z * slab;
    const start = x * 2 + 1 + (y * 2 + 1) * fx + (z * 2 + 1) * fineSlab;
    let count = 0;
    for (const dz of [0, fineSlab]) for (const dy of [0, fx]) {
      count += Number(fine[start + dz + dy] !== 2) + Number(fine[start + dz + dy + 1] !== 2);
    }
    if (count > largestCount) { largestCount = count; bestCell = index; }
    if (count >= 3) occupied[index] = interior;
  }
  if (!occupied.includes(interior)) occupied[bestCell] = interior;

  const includeSlopes = settings.includeSlopes ?? defaultBrickSettings.includeSlopes;
  const geometry = includeSlopes || (mesh.appearance && materials.length) ? indexedGeometry(mesh) : undefined;
  const tree = geometry && new MeshBVH(geometry, { indirect: true });
  const point = new Vector3();
  const colorAt = sampleSurfaceColors(mesh, materials, tree);
  const samples = new Map<number, number>();
  const columns = new Map<number, [number, number][] | null>();
  const ray = new Ray(new Vector3(), new Vector3(0, 1, 0));
  try {
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const index = x + y * nx + z * slab;
      if (occupied[index] === empty) continue;
      if (x > 0 && x < nx - 1 && y > 0 && y < ny - 1 && z > 0 && z < nz - 1 &&
          occupied[index - 1] !== empty && occupied[index + 1] !== empty &&
          occupied[index - nx] !== empty && occupied[index + nx] !== empty &&
          occupied[index - slab] !== empty && occupied[index + slab] !== empty) continue;
      point.set(x + .5, y + .5, z + .5).multiply(pitch).add(origin);
      const color = colorAt(point);
      occupied[index] = color;
      samples.set(color, (samples.get(color) ?? 0) + 1);
    }
    const palette = settings.palette === 'lego' ? legoBrickColors : modelPalette(samples);
    const swatches = colorMap(samples, palette);
    let mostCommon = fallbackColor, frequency = 0;
    for (const [color, count] of samples) if (count > frequency) { mostCommon = color; frequency = count; }
    for (let i = 0; i < occupied.length; i++) if (occupied[i] >= 0) occupied[i] = swatches.get(occupied[i])!;
    const bricks = packBricks(occupied, size, swatches.get(mostCommon) ?? fallbackColor, includeSlopes ? slopeFit : undefined);
    const detailedUnderside = settings.detailedUnderside ?? defaultBrickSettings.detailedUnderside;
    return { bricks, size, settings: { ...settings, studs, includeSlopes, detailedUnderside }, assembly: planBrickAssembly({ bricks, size }) };
  } finally { geometry?.dispose(); }

  function column(x: number, z: number) {
    const key = x + z * nx * 4;
    if (columns.has(key)) return columns.get(key);
    ray.origin.set(origin.x + (x + .5) * pitch.x / 4, origin.y - pitch.y, origin.z + (z + .5) * pitch.z / 4);
    const hits = tree!.raycast(ray, DoubleSide).sort((a, b) => a.distance - b.distance);
    const intervals: [number, number][] = [];
    let winding = 0, start = 0;
    for (let i = 0; i < hits.length;) {
      const height = hits[i].distance / pitch.y - 1;
      let direction = 0;
      // Coalesce coplanar hits along triangle edges and texture seams.
      while (i < hits.length && hits[i].distance / pitch.y - 1 - height < 1e-5) {
        direction += Math.sign(hits[i++].face?.normal.y ?? 0);
      }
      const next = winding + Math.sign(direction);
      if (winding === 0 && next !== 0) start = height;
      if (winding !== 0 && next === 0) intervals.push([start, height]);
      winding = next;
    }
    const result = winding === 0 ? intervals : null;
    columns.set(key, result);
    return result;
  }

  function covered(intervals: [number, number][], low: number, high: number) {
    return intervals.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, high) - Math.max(a, low)), 0);
  }

  function slopeFit(left: number, y: number, back: number, shape: BrickShape, turn: BrickTurn) {
    let gain = 0;
    for (let z = 0; z < 8; z++) for (let x = 0; x < 8; x++) {
      const intervals = column(left * 4 + x, back * 4 + z);
      const along = taperPosition(turn, (x + .5) / 4, (z + .5) / 4);
      const height = 1 - Math.max(0, along - 1) * (brickPitch / brickHeight);
      const cellX = left + (x >> 2), cellZ = back + (z >> 2);
      const original = occupied[cellX + y * nx + cellZ * slab] === empty ? 0 : 1;
      const low = shape === 'slope' ? y : y + 1 - height;
      const high = low + height;
      if (intervals) {
        const filled = covered(intervals, y, y + 1);
        const overlap = covered(intervals, low, high);
        gain += (original ? 1 - filled : filled) - (filled + height - 2 * overlap);
      } else {
        // Open columns fall back to the conservative raster used for bricks.
        const start = left * 2 + (x >> 1) + 1 + (y * 2 + 1) * fx + (back * 2 + (z >> 1) + 1) * fineSlab;
        for (let h = 0; h < 2; h++) {
          const cell = fine[start + h * fx];
          const target = cell === 0 ? 1 : cell === 1 ? .7 : 0;
          const level = shape === 'slope' ? h : 1 - h;
          const slope = MathUtils.clamp(height * 2 - level, 0, 1);
          gain += (Math.abs(original - target) - Math.abs(slope - target)) / 2;
        }
      }
    }
    return gain / 16;
  }
}
