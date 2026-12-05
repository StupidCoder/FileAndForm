import { Triangle, Vector3 } from 'three';
import { sampleSurfaceColors, type BrickMaterialSample } from './brickify';
import { bounds, type MeshData } from './mesh';
import { faceAt, type RepairTexture } from './repair-textures';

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
  const texture: RepairTexture = { material: materials.length, width, height: width, pixels, atlas: true, wax: true };
  return { texture, u, v };
}
