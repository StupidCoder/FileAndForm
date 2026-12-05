import { Box3, DoubleSide, Matrix3, Ray, Triangle, Vector2, Vector3 } from 'three';
import { LinearToSRGB, SRGBToLinear } from 'three/src/math/ColorManagement.js';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { bounds, edgeIssues, indexedGeometry, type MeshData } from './mesh';
import { faceSubset, keepMeshFaces } from './mesh-inspection';
import type { BrickMaterialSample } from './brickify';

export type RepairMaterialSample = BrickMaterialSample & { transparent: boolean; opacity: number; alphaCutoff?: number; unlit?: boolean };
export type RepairTexture = { material: number; width: number; height: number; pixels: Uint8ClampedArray; atlas?: true; wax?: true; finish?: 'paper' | 'yarn'; vertexTint?: boolean };
type TexturePixels = NonNullable<BrickMaterialSample['map']>;

export function texelUV(uv: Vector2, matrix: Matrix3, flip: boolean) {
  uv.applyMatrix3(matrix);
  if (flip) uv.y = 1 - uv.y;
  return uv;
}

export function pixelAt({ width, height }: TexturePixels, x: number, y: number) {
  return (Math.min(height - 1, Math.max(0, Math.floor(y * height))) * width +
    Math.min(width - 1, Math.max(0, Math.floor(x * width)))) * 4;
}

function mapUV(mesh: MeshData, face: number, map: TexturePixels, matrix: Matrix3) {
  const attributes = mesh.appearance!.attributes;
  const coords = attributes[map.channel ? `uv${map.channel}` : 'uv'];
  if (!coords) return;
  const corners = [0, 1, 2].map(corner => texelUV(new Vector2().fromArray(coords.array,
    (face * 3 + corner) * coords.itemSize), matrix, map.flipY));
  if (corners.some(({ x, y }) => x < -1e-5 || x > 1 + 1e-5 || y < -1e-5 || y > 1 + 1e-5)) return;
  return corners;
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

function expandedTexture(material: number, map: TexturePixels): RepairTexture {
  const scale = Math.max(1, 512 / Math.max(map.width, map.height));
  const width = Math.ceil(map.width * scale), height = Math.ceil(map.height * scale);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = pixelAt(map, (x + .5) / width, (y + .5) / height);
    const to = (y * width + x) * 4;
    for (let channel = 0; channel < 3; channel++) pixels[to + channel] = map.pixels[from + channel];
    pixels[to + 3] = 255;
  }
  return { material, width, height, pixels };
}

/** Bake detached, alpha-textured overlays into the opaque triangles supporting them. */
export function bakeRepairTextures(source: MeshData, samples?: RepairMaterialSample[]) {
  const patches = new Map<number, RepairTexture>();
  const appearance = source.appearance;
  if (!appearance || !samples?.some(sample => sample.transparent && sample.map)) return { mesh: source, patches: [] };
  const decals = new Map<number, number[]>(), opaqueFaces: number[] = [];
  const opaqueVertices = new Set<number>();
  for (let face = 0; face < appearance.materials.length; face++) {
    const material = appearance.materials[face], sample = samples[material];
    if (sample?.transparent) {
      if (!sample.map) continue;
      const faces = decals.get(material);
      if (faces) faces.push(face);
      else decals.set(material, [face]);
    } else {
      opaqueFaces.push(face);
      for (let k = face * 3; k < face * 3 + 3; k++) opaqueVertices.add(source.indices[k]);
    }
  }
  if (!opaqueFaces.length || !decals.size) return { mesh: source, patches: [] };

  const limit = Math.max(...bounds(source).getSize(new Vector3()).toArray()) * .035;
  const opaque = indexedGeometry(faceSubset(source, opaqueFaces));
  const hostTree = new MeshBVH(opaque, { indirect: true });
  const removed = new Set<number>();
  const colors = appearance.attributes.color;
  try {
    for (const [material, faces] of decals) {
      if (faces.length > 512 || faces.some(face => source.indices.subarray(face * 3, face * 3 + 3)
        .some(vertex => opaqueVertices.has(vertex)))) continue;
      const sample = samples[material], map = sample.map!;
      if (!map.pixels.some((value, i) => i % 4 === 3 && value < 250)) continue;
      const matrix = new Matrix3().fromArray(map.matrix);
      const decal = faceSubset(source, faces);
      const uvs = faces.map(face => mapUV(source, face, map, matrix));
      if (!edgeIssues(decal).open || uvs.some(uv => !uv)) continue;

      const candidates = new Set<number>();
      const nearby = new Triangle(), triangle = new Triangle();
      const point = new Vector3(), normal = new Vector3(), hostNormal = new Vector3();
      const hit: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
      for (let i = 0; i < faces.length; i++) {
        faceAt(decal, i, triangle).getNormal(normal);
        for (const probe of [triangle.a, triangle.b, triangle.c, triangle.getMidpoint(point)]) {
          const nearest = hostTree.closestPointToPoint(probe, hit, 0, limit);
          if (!nearest) { candidates.clear(); break; }
          const host = opaqueFaces[nearest.faceIndex];
          const hostSample = samples[appearance.materials[host]];
          faceAt(source, host, nearby).getNormal(hostNormal);
          if (!hostSample?.map || Math.abs(normal.dot(hostNormal)) < .4) {
            candidates.clear(); break;
          }
          candidates.add(appearance.materials[host]);
        }
        if (!candidates.size) break;
      }
      if (!candidates.size) continue;

      const region = bounds(decal).expandByScalar(limit);
      const decalGeometry = indexedGeometry(decal);
      const decalTree = new MeshBVH(decalGeometry, { indirect: true });
      const ray = new Ray(), position = new Vector3(), weights = new Vector3(), hostWeights = new Vector3(), texel = new Vector2();
      const samplePoint = new Vector3(), uvTriangle = new Triangle(), faceBox = new Box3(), corners = [new Vector3(), new Vector3(), new Vector3()];
      const textures = new Map<number, RepairTexture>(), changed = new Set<number>();
      try {
        for (const host of opaqueFaces) {
          const base = appearance.materials[host];
          if (!candidates.has(base)) continue;
          faceAt(source, host, triangle);
          faceBox.makeEmpty().expandByPoint(triangle.a).expandByPoint(triangle.b).expandByPoint(triangle.c);
          if (!region.intersectsBox(faceBox)) continue;
          const baseSample = samples[base], baseMap = baseSample.map!;
          const uv = mapUV(source, host, baseMap, new Matrix3().fromArray(baseMap.matrix));
          if (!uv) continue;
          triangle.getNormal(normal);
          const previous = patches.get(base);
          const output = textures.get(base) ?? (previous ? { ...previous, pixels: previous.pixels.slice() } : expandedTexture(base, baseMap));
          textures.set(base, output);
          const { width, height, pixels } = output;
          for (let k = 0; k < 3; k++) corners[k].set(uv[k].x * width, uv[k].y * height, 0);
          uvTriangle.set(corners[0], corners[1], corners[2]);
          const minX = Math.max(0, Math.floor(Math.min(...corners.map(p => p.x))));
          const maxX = Math.min(width, Math.ceil(Math.max(...corners.map(p => p.x))));
          const minY = Math.max(0, Math.floor(Math.min(...corners.map(p => p.y))));
          const maxY = Math.min(height, Math.ceil(Math.max(...corners.map(p => p.y))));
          for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
            if (!uvTriangle.getBarycoord(samplePoint.set(x + .5, y + .5, 0), hostWeights) ||
                Math.min(hostWeights.x, hostWeights.y, hostWeights.z) < 0) continue;
            position.copy(triangle.a).multiplyScalar(hostWeights.x).addScaledVector(triangle.b, hostWeights.y).addScaledVector(triangle.c, hostWeights.z);
            if (!region.containsPoint(position)) continue;
            ray.set(position, normal);
            const front = decalTree.raycastFirst(ray, DoubleSide, 0, limit);
            ray.direction.copy(normal).negate();
            const back = decalTree.raycastFirst(ray, DoubleSide, 0, limit);
            const closest = !front || (back && back.distance < front.distance) ? back : front;
            if (closest?.faceIndex == null || !faceAt(decal, closest.faceIndex, nearby).getBarycoord(closest.point, weights)) continue;
            const [a, b, c] = uvs[closest.faceIndex]!;
            texel.copy(a).multiplyScalar(weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);
            const from = pixelAt(map, texel.x, texel.y);
            const decalFace = faces[closest.faceIndex];
            const vertexAlpha = colors && sample.vertexColors && colors.itemSize === 4 ? interpolatedAttribute(colors, decalFace, 3, weights) : 1;
            const alpha = map.pixels[from + 3] / 255 * sample.opacity * vertexAlpha;
            if (!alpha || (sample.alphaCutoff !== undefined && alpha < sample.alphaCutoff)) continue;
            const opacity = sample.alphaCutoff === undefined ? alpha : 1;
            const to = (y * width + x) * 4;
            for (let channel = 0; channel < 3; channel++) {
              const over = map.pixels[from + channel] / 255, under = pixels[to + channel] / 255;
              const vertexTint = colors && baseSample.vertexColors ? interpolatedAttribute(colors, host, channel, hostWeights) : 1;
              const decalTint = colors && sample.vertexColors ? interpolatedAttribute(colors, decalFace, channel, weights) : 1;
              const tint = baseSample.color[channel] * vertexTint;
              if (!tint) continue;
              const painted = (map.srgb ? SRGBToLinear(over) : over) * sample.color[channel] * decalTint / tint;
              const mixed = (baseMap.srgb ? SRGBToLinear(under) : under) * (1 - opacity) + painted * opacity;
              pixels[to + channel] = 255 * (baseMap.srgb ? LinearToSRGB(mixed) : mixed);
            }
            changed.add(base);
          }
        }
        if (!changed.size) continue;
        for (const target of changed) patches.set(target, textures.get(target)!);
        for (const face of faces) removed.add(face);
      } finally { decalGeometry.dispose(); }
    }
  } finally { opaque.dispose(); }
  if (!removed.size) return { mesh: source, patches: [] };
  const remaining = Array.from({ length: source.indices.length / 3 }, (_, face) => face).filter(face => !removed.has(face));
  return { mesh: keepMeshFaces(source, source, remaining), patches: [...patches.values()] };
}
