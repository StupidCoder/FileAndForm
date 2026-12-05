import { MathUtils, Matrix3, MirroredRepeatWrapping, RepeatWrapping, Triangle, Vector2, Vector3 } from 'three';
import { SRGBToLinear } from 'three/src/math/ColorManagement.js';
import type { BrickMaterialSample } from './brickify';
import type { MeshData } from './mesh';

type TexturePixels = NonNullable<BrickMaterialSample['map']>;

export function texelUV(uv: Vector2, matrix: Matrix3, flip: boolean) {
  uv.applyMatrix3(matrix);
  if (flip) uv.y = 1 - uv.y;
  return uv;
}

export function pixelAt({ width, height }: { width: number; height: number }, x: number, y: number) {
  return (Math.min(height - 1, Math.max(0, Math.floor(y * height))) * width +
    Math.min(width - 1, Math.max(0, Math.floor(x * width)))) * 4;
}

export function faceAt(mesh: MeshData, face: number, triangle: Triangle) {
  triangle.a.fromArray(mesh.positions, mesh.indices[face * 3] * 3);
  triangle.b.fromArray(mesh.positions, mesh.indices[face * 3 + 1] * 3);
  triangle.c.fromArray(mesh.positions, mesh.indices[face * 3 + 2] * 3);
  return triangle;
}

export function interpolatedAttribute(attribute: NonNullable<MeshData['appearance']>['attributes'][string],
    face: number, channel: number, weights: Vector3) {
  const { array, itemSize } = attribute;
  const start = face * 3 * itemSize + channel;
  return array[start] * weights.x + array[start + itemSize] * weights.y + array[start + itemSize * 2] * weights.z;
}

function wrapCoordinate(value: number, mode: number) {
  if (mode === RepeatWrapping) return value - Math.floor(value);
  if (mode === MirroredRepeatWrapping) return 1 - Math.abs(MathUtils.euclideanModulo(value, 2) - 1);
  return MathUtils.clamp(value, 0, 1);
}

export const linearValues = Float32Array.from({ length: 256 }, (_, value) => SRGBToLinear(value / 255));

export function texels(map: TexturePixels, uv: Vector2, offsets: Int32Array, weights: Float32Array) {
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

