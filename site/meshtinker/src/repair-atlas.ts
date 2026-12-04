import { MathUtils, Matrix3, MirroredRepeatWrapping, RepeatWrapping, Triangle, Vector2, Vector3 } from 'three';
import { LinearToSRGB, SRGBToLinear } from 'three/src/math/ColorManagement.js';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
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
    patches: RepairTexture[], material: number) {
  if (!source.appearance || !samples?.length || mesh.indices.length > 60_000) return;
  const { materials, attributes } = source.appearance;
  const bakedMaps = new Map(patches.filter(patch => !patch.atlas).map(patch => [patch.material, patch]));
  const surfaces = samples.map((sample, index) => {
    const baked = bakedMaps.get(index);
    const map = sample.map && baked ? { ...sample.map, ...baked } : sample.map;
    return { ...sample, map, matrix: map && new Matrix3().fromArray(map.matrix) };
  });
  const used = new Set(materials);
  if ([...used].some(index => !surfaces[index]?.unlit || surfaces[index].transparent)) return;
  if (used.size === 1 && !surfaces[materials[0]].map) return;

  const width = 1536, margin = 2;
  const modelSpan = Math.max(...bounds(mesh).getSize(new Vector3()).toArray());
  if (!modelSpan) return;
  const triangle = new Triangle();
  const tiles = Array.from({ length: mesh.indices.length / 3 }, (_, face) => {
    const { a, b, c } = faceAt(mesh, face, triangle);
    const edge = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const pixels = Math.min(42, Math.max(4, Math.ceil(edge * 400 / modelSpan)));
    return { face, pixels, x: 0, y: 0 };
  }).sort((a, b) => b.pixels - a.pixels);
  let x = 0, y = 0, row = 0;
  for (const tile of tiles) {
    const side = tile.pixels + 2 * margin;
    if (x + side > width) { y += row; x = 0; row = 0; }
    tile.x = x; tile.y = y;
    row = Math.max(row, side);
    x += side;
  }
  const height = y + row;
  if (height > 2048) return;

  const pixels = new Uint8ClampedArray(width * height * 4);
  const uvs = new Float32Array(mesh.indices.length * 2);
  const sourceGeometry = indexedGeometry(source);
  const tree = new MeshBVH(sourceGeometry, { indirect: true });
  const closest: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const point = new Vector3(), weights = new Vector3(), donor = new Triangle(), uv = new Vector2();
  const offsets = new Int32Array(4), blend = new Float32Array(4);
  try {
    for (const tile of tiles) {
      const { a, b, c } = faceAt(mesh, tile.face, triangle);
      const u = tile.x + margin, v = tile.y + margin, side = tile.pixels;
      uvs.set([u / width, v / height, (u + side) / width, v / height, u / width, (v + side) / height], tile.face * 6);
      for (let dy = -margin; dy < side + margin; dy++) for (let dx = -margin; dx < side + margin; dx++) {
        const wb = Math.max(0, (dx + .5) / side), wc = Math.max(0, (dy + .5) / side);
        if (dx + dy > side + 3) continue;
        const sum = Math.max(1, wb + wc);
        point.copy(a).multiplyScalar(1 - (wb + wc) / sum).addScaledVector(b, wb / sum).addScaledVector(c, wc / sum);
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
