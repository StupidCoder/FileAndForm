import { Color, MathUtils, Matrix3, MirroredRepeatWrapping, RepeatWrapping, SRGBColorSpace, Triangle, Vector2, Vector3 } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { bounds, indexedGeometry, type MeshData } from './mesh';
import { floodExterior, rasterizeCells } from './voxel';

export const brickPitch = 8;
export const brickHeight = 9.6;
export const studRadius = 2.4;
export const studHeight = 1.6;

export type BrickSettings = { studs: number; palette: 'lego' | 'model'; detailedUnderside?: boolean };
export const brickDetailRange = { min: 8, max: 40 };
export const defaultBrickSettings: BrickSettings = { studs: 20, palette: 'lego', detailedUnderside: false };

export type Brick = { x: number; y: number; z: number; width: number; depth: number; color: number };
export type BrickLayout = { bricks: Brick[]; size: [number, number, number]; settings: BrickSettings };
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
const footprints: ReadonlyArray<readonly [number, number]> = [[4, 2], [3, 2], [2, 2], [4, 1], [3, 1], [2, 1], [1, 1]];
const empty = -1;
const interior = -2;

function sampleSurfaceColors(mesh: MeshData, materials: BrickMaterialSample[]) {
  if (!mesh.appearance || !materials.length) return { colorAt: () => fallbackColor, dispose: () => {} };
  const { appearance } = mesh;
  const geometry = indexedGeometry(mesh);
  const tree = new MeshBVH(geometry, { indirect: true });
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

  return {
    colorAt(point: Vector3) {
      if (!tree.closestPointToPoint(point, hit)) return fallbackColor;
      const face = hit.faceIndex, material = materials[appearance.materials[face]];
      if (!material) return fallbackColor;
      color.setRGB(...material.color);
      const map = material.map, uvName = map?.channel ? `uv${map.channel}` : 'uv';
      const hasUv = map && appearance.attributes[uvName];
      const hasVertexColor = material.vertexColors && appearance.attributes.color;
      if (hasUv || hasVertexColor) {
        triangle.a.fromArray(mesh.positions, mesh.indices[face * 3] * 3);
        triangle.b.fromArray(mesh.positions, mesh.indices[face * 3 + 1] * 3);
        triangle.c.fromArray(mesh.positions, mesh.indices[face * 3 + 2] * 3);
        if (triangle.getBarycoord(hit.point, weights)) {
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
    },
    dispose: () => geometry.dispose(),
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

function packBricks(cells: Int32Array, [nx, ny, nz]: [number, number, number], fillColor: number) {
  const bricks: Brick[] = [];
  const slab = nx * ny;
  for (let y = 0; y < ny; y++) {
    // Reverse the scan and the preferred orientation on alternate levels.
    const reverse = !!(y % 2);
    for (let row = 0; row < nz; row++) for (let column = 0; column < nx; column++) {
      const x = reverse ? nx - 1 - column : column, z = reverse ? nz - 1 - row : row;
      if (cells[x + y * nx + z * slab] === empty) continue;
      placeBrick(x, y, z, reverse);
    }
  }
  return bricks;

  function placeBrick(x: number, y: number, z: number, reverse: boolean) {
    for (const [major, minor] of footprints) {
      const orientations = reverse ? [[minor, major], [major, minor]] : [[major, minor], [minor, major]];
      for (const [width, depth] of major === minor ? orientations.slice(0, 1) : orientations) {
        const left = reverse ? x - width + 1 : x, back = reverse ? z - depth + 1 : z;
        if (left < 0 || back < 0 || left + width > nx || back + depth > nz) continue;
        let color = interior, fits = true;
        for (let dz = 0; dz < depth && fits; dz++) for (let dx = 0; dx < width; dx++) {
          const value = cells[left + dx + y * nx + (back + dz) * slab];
          if (value === empty || (value >= 0 && color >= 0 && value !== color)) { fits = false; break; }
          if (value >= 0) color = value;
        }
        if (!fits) continue;
        for (let dz = 0; dz < depth; dz++) {
          const start = left + y * nx + (back + dz) * slab;
          cells.fill(empty, start, start + width);
        }
        bricks.push({ x: left, y, z: back, width, depth, color: color === interior ? fillColor : color });
        return;
      }
    }
  }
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
  const [nx, ny, nz] = extent.clone().divide(pitch).toArray().map(length => Math.max(1, Math.ceil(length - 1e-8)));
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

  const samples = new Map<number, number>();
  const point = new Vector3();
  const sampler = sampleSurfaceColors(mesh, materials);
  try {
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const index = x + y * nx + z * slab;
      if (occupied[index] === empty) continue;
      if (x > 0 && x < nx - 1 && y > 0 && y < ny - 1 && z > 0 && z < nz - 1 &&
          occupied[index - 1] !== empty && occupied[index + 1] !== empty &&
          occupied[index - nx] !== empty && occupied[index + nx] !== empty &&
          occupied[index - slab] !== empty && occupied[index + slab] !== empty) continue;
      point.set(x + .5, y + .5, z + .5).multiply(pitch).add(origin);
      const color = sampler.colorAt(point);
      occupied[index] = color;
      samples.set(color, (samples.get(color) ?? 0) + 1);
    }
  } finally { sampler.dispose(); }

  const palette = settings.palette === 'lego' ? legoBrickColors : modelPalette(samples);
  const swatches = colorMap(samples, palette);
  let mostCommon = fallbackColor, frequency = 0;
  for (const [color, count] of samples) if (count > frequency) { mostCommon = color; frequency = count; }
  for (let i = 0; i < occupied.length; i++) if (occupied[i] >= 0) occupied[i] = swatches.get(occupied[i])!;
  return { bricks: packBricks(occupied, size, swatches.get(mostCommon) ?? fallbackColor), size, settings: { ...settings, studs } };
}
