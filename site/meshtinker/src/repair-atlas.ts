import { MathUtils, Matrix3, MirroredRepeatWrapping, RepeatWrapping, Triangle, Vector2, Vector3 } from 'three';
import { LinearToSRGB, SRGBToLinear } from 'three/src/math/ColorManagement.js';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import type { BrickMaterialSample } from './brickify';
import { bounds, indexedGeometry, type MeshData } from './mesh';
import { faceAt, interpolatedAttribute, pixelAt, texelUV, type RepairMaterialSample, type RepairTexture } from './repair-textures';

function wrapCoordinate(value: number, mode: number) {
  if (mode === RepeatWrapping) return value - Math.floor(value);
  if (mode === MirroredRepeatWrapping) return 1 - Math.abs(MathUtils.euclideanModulo(value, 2) - 1);
  return MathUtils.clamp(value, 0, 1);
}

const linearValues = Float32Array.from({ length: 256 }, (_, value) => SRGBToLinear(value / 255));

function texels(map: NonNullable<RepairMaterialSample['map']>, uv: Vector2, offsets: Int32Array, weights: Float32Array) {
  const u = uv.x * map.width - .5, v = uv.y * map.height - .5;
  const x = Math.floor(u), y = Math.floor(v);
  const fx = u - x, fy = v - y;
  for (let i = 0; i < 4; i++) {
    offsets[i] = pixelAt(map, wrapCoordinate((x + .5 + i % 2) / map.width, map.wrapS),
      wrapCoordinate((y + .5 + Math.floor(i / 2)) / map.height, map.wrapT));
  }
  weights[0] = (1 - fx) * (1 - fy);
  weights[1] = fx * (1 - fy);
  weights[2] = (1 - fx) * fy;
  weights[3] = fx * fy;
}

// Reconstructed triangles cross the original material boundaries. Bake those
// boundaries inside the triangles of unlit models, where base color is the
// complete surface appearance. Keep the original material charts on exact repairs.
export function bakeRepairAtlas(source: MeshData, mesh: MeshData, samples: RepairMaterialSample[] | undefined,
    patches: RepairTexture[], material: number, progress?: (fraction: number) => void) {
  if (!source.appearance || !samples?.length || mesh.indices.length / 3 > 40_000) return;
  const used = new Set(source.appearance.materials);
  if ([...used].some(index => !samples[index]?.unlit || samples[index].transparent)) return;
  if (used.size === 1 && !samples[source.appearance.materials[0]].map) return;
  return bakeSurfaceAtlas(source, mesh, samples, patches, material, progress);
}

export function bakeSurfaceAtlas(source: MeshData, mesh: MeshData, samples: BrickMaterialSample[], patches: RepairTexture[], material: number, progress?: (fraction: number) => void) {
  const { materials, attributes } = source.appearance!;
  const bakedMaps = new Map(patches.filter(patch => !patch.atlas).map(patch => [patch.material, patch]));
  const surfaces = samples.map((sample, index) => {
    const baked = bakedMaps.get(index);
    const map = sample.map && baked ? { ...sample.map, ...baked } : sample.map;
    return { ...sample, map, matrix: map && new Matrix3().fromArray(map.matrix) };
  });
  const margin = 2;
  const modelSpan = Math.max(...bounds(mesh).getSize(new Vector3()).toArray());
  if (!modelSpan) return;
  const triangle = new Triangle();
  // Lay each triangle flat at a uniform texel density. Stretching a thin
  // face over a square tile exaggerates texture filtering across its seams.
  const tiles = Array.from({ length: mesh.indices.length / 3 }, (_, face) => {
    const { a, b, c } = faceAt(mesh, face, triangle);
    const edges = [a.distanceToSquared(b), b.distanceToSquared(c), c.distanceToSquared(a)];
    const base = edges.indexOf(Math.max(...edges));
    const length = Math.sqrt(edges[base]);
    const side = Math.min(96, Math.max(3, Math.ceil(length * 800 / modelSpan)));
    const along = length ? .5 * (1 + (edges[(base + 2) % 3] - edges[(base + 1) % 3]) / edges[base]) : .5;
    const altitude = length ? triangle.getArea() * 2 / edges[base] : 0;
    return { face, base, side, along, altitude, width: 0, height: 0, x: 0, y: 0 };
  }).sort((a, b) => b.altitude * b.side - a.altitude * a.side);
  function pack(width: number, density: number) {
    let x = 0, y = 0, row = 0;
    for (const tile of tiles) {
      tile.width = Math.max(2, Math.ceil(tile.side * density));
      tile.height = Math.max(.001, tile.width * tile.altitude);
      const w = tile.width + 2 * margin, h = Math.ceil(tile.height) + 2 * margin;
      if (x + w > width) { y += row; x = 0; row = 0; }
      tile.x = x; tile.y = y;
      row = Math.max(row, h);
      x += w;
    }
    return y + row;
  }
  let density = 1, width = 1536, height = pack(width, density);
  if (height > 2048) {
    width = 2048;
    height = pack(width, density);
    while (height > 2048) {
      density *= Math.min(.9, Math.sqrt(2048 / height));
      height = pack(width, density);
    }
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  const uvs = new Float32Array(mesh.indices.length * 2);
  const sourceGeometry = indexedGeometry(source);
  const tree = new MeshBVH(sourceGeometry, { indirect: true });
  const closest: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const point = new Vector3(), weights = new Vector3(), donor = new Triangle(), uv = new Vector2();
  const offsets = new Int32Array(4), blend = new Float32Array(4);
  try {
    for (const [index, tile] of tiles.entries()) {
      if (index % 16 === 0) progress?.(index / tiles.length);
      faceAt(mesh, tile.face, triangle);
      const vertices = [triangle.a, triangle.b, triangle.c];
      const a = vertices[tile.base], b = vertices[(tile.base + 1) % 3], c = vertices[(tile.base + 2) % 3];
      const u = tile.x + margin, v = tile.y + margin, peak = tile.width * tile.along;
      for (const [corner, dx, dy] of [[0, 0, 0], [1, tile.width, 0], [2, peak, tile.height]])
        uvs.set([(u + dx) / width, (v + dy) / height], tile.face * 6 + (tile.base + corner) % 3 * 2);
      const chart = [new Vector2(0, 0), new Vector2(tile.width, 0), new Vector2(peak, tile.height)];
      const edges = chart.map((start, i) => {
        const direction = chart[(i + 1) % 3].clone().sub(start);
        return { start, direction, lengthSq: direction.lengthSq() };
      });
      for (let dy = -margin; dy < Math.ceil(tile.height) + margin; dy++) for (let dx = -margin; dx < tile.width + margin; dx++) {
        const x = dx + .5, y = dy + .5;
        const wc = y / tile.height, wb = (x - wc * peak) / tile.width;
        if (wc >= 0 && wb >= 0 && wb + wc <= 1) {
          point.copy(a).multiplyScalar(1 - wb - wc).addScaledVector(b, wb).addScaledVector(c, wc);
        } else {
          // Pad with the nearest edge color, including sub-texel-wide faces.
          let best = Infinity;
          for (let i = 0; i < edges.length; i++) {
            const { start, direction, lengthSq } = edges[i];
            const vx = x - start.x, vy = y - start.y;
            const t = MathUtils.clamp((vx * direction.x + vy * direction.y) / lengthSq, 0, 1);
            const distance = (vx - t * direction.x) ** 2 + (vy - t * direction.y) ** 2;
            if (distance < best) {
              best = distance;
              point.copy(vertices[(tile.base + i) % 3]).lerp(vertices[(tile.base + i + 1) % 3], t);
            }
          }
        }
        const hit = tree.closestPointToPoint(point, closest);
        if (!hit || !faceAt(source, hit.faceIndex, donor).getBarycoord(hit.point, weights)) continue;
        const { faceIndex } = hit;
        const { map, matrix, color, vertexColors } = surfaces[materials[faceIndex]];
        const coord = map && attributes[map.channel ? `uv${map.channel}` : 'uv'];
        if (map && matrix && coord) {
          texelUV(uv.set(interpolatedAttribute(coord, faceIndex, 0, weights),
            interpolatedAttribute(coord, faceIndex, 1, weights)), matrix, map.flipY);
          texels(map, uv, offsets, blend);
        }
        const target = ((v + dy) * width + u + dx) * 4;
        for (let channel = 0; channel < 3; channel++) {
          let sample = 1;
          if (map && coord) {
            sample = 0;
            for (let i = 0; i < 4; i++) {
              const value = map.pixels[offsets[i] + channel];
              sample += (map.srgb ? linearValues[value] : value / 255) * blend[i];
            }
          }
          const tint = vertexColors && attributes.color ? interpolatedAttribute(attributes.color, faceIndex, channel, weights) : 1;
          pixels[target + channel] = 255 * LinearToSRGB(sample * tint * color[channel]);
        }
        pixels[target + 3] = 255;
      }
    }
  } finally { sourceGeometry.dispose(); }
  const painted = { ...mesh, appearance: { attributes: { uv: { array: uvs, itemSize: 2 } },
    materials: new Int32Array(mesh.indices.length / 3).fill(material) } };
  return { mesh: painted, texture: { material, pixels, width, height, atlas: true } satisfies RepairTexture };
}
