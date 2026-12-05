import { Color, Triangle, Vector3 } from 'three';
import { sampleSurfaceColors, type BrickMaterialSample } from './brickify';
import { bounds, type MeshData } from './mesh';
import type { RepairTexture } from './repair-textures';
import { faceAt } from './texture-sampling';

// Blend the colours of the submerged faces in the plane of the plate. A
// continuous texture also covers large new triangles across former air gaps.
export function puddleColor(source: MeshData, meltLine: number, materials: BrickMaterialSample[]) {
  const box = bounds(source);
  const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, box.max.y - box.min.y);
  const u = (x: number) => .5 + (x - (box.min.x + box.max.x) / 2) / (2 * span);
  const v = (z: number) => .5 + (z - (box.min.z + box.max.z) / 2) / (2 * span);
  const bins = new Map<number, { x: number; z: number; r: number; g: number; b: number; area: number }>();
  const triangle = new Triangle(), point = new Vector3();
  const colorAt = sampleSurfaceColors(source, materials);
  const binCount = 32;
  for (let face = 0; face < source.indices.length / 3; face++) {
    faceAt(source, face, triangle);
    const low = Math.min(triangle.a.y, triangle.b.y, triangle.c.y);
    if (low >= meltLine || !materials[source.appearance!.materials[face]]) continue;
    const high = Math.max(triangle.a.y, triangle.b.y, triangle.c.y);
    const submerged = high <= meltLine ? 1 : (meltLine - low) / (high - low);
    const area = triangle.getArea() * submerged;
    if (!area) continue;
    triangle.getMidpoint(point);
    const color = colorAt(point, face), x = u(point.x), z = v(point.z);
    const key = Math.floor(z * binCount) * binCount + Math.floor(x * binCount);
    const bin = bins.get(key) ?? { x: 0, z: 0, r: 0, g: 0, b: 0, area: 0 };
    bin.x += area * x; bin.z += area * z; bin.area += area;
    bin.r += area * (color >> 16 & 255); bin.g += area * (color >> 8 & 255); bin.b += area * (color & 255);
    bins.set(key, bin);
  }
  if (!bins.size) return;
  for (const b of bins.values()) { b.x /= b.area; b.z /= b.area; }
  const width = 64, pixels = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
    let r = 0, g = 0, b = 0, weight = 0;
    for (const bin of bins.values()) {
      const dx = (x + .5) / width - bin.x, dz = (y + .5) / width - bin.z;
      const w = 1 / (.001 + dx * dx + dz * dz) ** 2;
      weight += w * bin.area;
      r += w * bin.r; g += w * bin.g; b += w * bin.b;
    }
    pixels.set([r / weight, g / weight, b / weight, 255], 4 * (y * width + x));
  }
  // Reserve a white texel for the collar. Its vertex colours can then
  // interpolate from sampled model colour to the liquid in the same material.
  const stride = width + 2;
  const atlas = new Uint8ClampedArray(stride * width * 4).fill(255);
  for (let row = 0; row < width; row++) atlas.set(pixels.subarray(row * width * 4, (row + 1) * width * 4), row * stride * 4);
  const texture: RepairTexture = { material: materials.length, width: stride, height: width, pixels: atlas, atlas: true, wax: true };
  const clampPixel = (n: number) => Math.min(width - 1, Math.max(0, n));
  const texel = new Color();
  function waxColor(point: Vector3, target: Color) {
    const x = u(point.x) * width - .5, y = v(point.z) * width - .5;
    const col = Math.floor(x), row = Math.floor(y);
    target.setRGB(0, 0, 0);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const k = 4 * (clampPixel(row + j) * width + clampPixel(col + i));
      const weight = (i ? x - col : 1 - (x - col)) * (j ? y - row : 1 - (y - row));
      texel.setHex((pixels[k] << 16) | (pixels[k + 1] << 8) | pixels[k + 2]);
      target.add(texel.multiplyScalar(weight));
    }
    return target;
  }
  return { texture, materials, waxColor, whiteU: (stride - .5) / stride,
    u: (x: number) => (clampPixel(u(x) * width - .5) + .5) / stride, v };
}
