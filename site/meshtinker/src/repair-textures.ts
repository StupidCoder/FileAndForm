import { Box3, DoubleSide, Matrix3, Ray, Triangle, Vector2, Vector3 } from 'three';
import { LinearToSRGB, SRGBToLinear } from 'three/src/math/ColorManagement.js';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { bakeSurfaceAtlas } from './surface-atlas';
import { faceAt, interpolatedAttribute, linearValues, pixelAt, texelUV, texels } from './texture-sampling';
import { bounds, edgeIssues, indexedGeometry, type MeshData } from './mesh';
import { faceSubset, keepMeshFaces } from './mesh-inspection';
import type { BrickMaterialSample } from './brickify';

export type RepairMaterialSample = BrickMaterialSample & { transparent: boolean; opacity: number; alphaCutoff?: number; unlit?: boolean };
export type RepairTexture = { material: number; width: number; height: number; pixels: Uint8ClampedArray; atlas?: true; wax?: true; finish?: 'paper' | 'yarn'; vertexTint?: boolean };
type TexturePixels = NonNullable<BrickMaterialSample['map']>;

function mapUV(mesh: MeshData, face: number, map: TexturePixels, matrix: Matrix3) {
  const attributes = mesh.appearance!.attributes;
  const coords = attributes[map.channel ? `uv${map.channel}` : 'uv'];
  if (!coords) return;
  const corners = [0, 1, 2].map(corner => texelUV(new Vector2().fromArray(coords.array,
    (face * 3 + corner) * coords.itemSize), matrix, map.flipY));

  return corners;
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

type Paint = (point: Vector3, normal: Vector3, rgb: number[]) => boolean;

function decalProjector(source: MeshData, faces: number[], decal: MeshData, decalTree: MeshBVH,
    uvs: Vector2[][], sample: RepairMaterialSample, region: Box3, limit: number): Paint {
  const ray = new Ray(), weights = new Vector3(), texel = new Vector2();
  const nearby = new Triangle(), normal = new Vector3(), colors = source.appearance!.attributes.color;
  const map = sample.map!;
  const offsets = new Int32Array(4), blend = new Float32Array(4);
  // A consistent projection direction keeps a decal continuous across a
  // faceted cheek. Curved or opposing sheets use the local host normal.
  const axis = new Vector3();
  for (let i = 0; i < faces.length; i++) {
    faceAt(decal, i, nearby).getNormal(normal);
    axis.addScaledVector(normal, nearby.getArea());
  }
  axis.normalize();
  const planar = faces.every((_, i) => faceAt(decal, i, nearby).getNormal(normal).dot(axis) > .85);
  return function paint(point: Vector3, hostNormal: Vector3, rgb: number[]) {
    if (!region.containsPoint(point)) return false;
    ray.set(point, planar ? axis : hostNormal);
    const front = decalTree.raycastFirst(ray, DoubleSide, 0, limit);
    ray.direction.negate();
    const back = decalTree.raycastFirst(ray, DoubleSide, 0, limit);
    const closest = !front || (back && back.distance < front.distance) ? back : front;
    if (closest?.faceIndex == null || !faceAt(decal, closest.faceIndex, nearby).getBarycoord(closest.point, weights)) return false;
    const [a, b, c] = uvs[closest.faceIndex];
    texel.copy(a).multiplyScalar(weights.x).addScaledVector(b, weights.y).addScaledVector(c, weights.z);
    texels(map, texel, offsets, blend);
    const face = faces[closest.faceIndex];
    let alpha = 0;
    for (let j = 0; j < 4; j++) alpha += map.pixels[offsets[j] + 3] / 255 * blend[j];
    const vertexAlpha = colors && sample.vertexColors && colors.itemSize === 4 ? interpolatedAttribute(colors, face, 3, weights) : 1;
    const coverage = alpha * vertexAlpha * sample.opacity;
    if (!coverage || (sample.alphaCutoff !== undefined && coverage < sample.alphaCutoff)) return false;
    const opacity = sample.alphaCutoff === undefined ? coverage : 1;
    for (let channel = 0; channel < 3; channel++) {
      let color = 0;
      for (let j = 0; j < 4; j++) {
        const byte = map.pixels[offsets[j] + channel];
        color += (map.srgb ? linearValues[byte] : byte / 255) * blend[j] * map.pixels[offsets[j] + 3] / 255;
      }
      const tint = colors && sample.vertexColors ? interpolatedAttribute(colors, face, channel, weights) : 1;
      rgb[channel] = rgb[channel] * (1 - opacity) + color / alpha * sample.color[channel] * tint * opacity;
    }
    return true;
  };
}

/** Bake detached, alpha-textured overlays into the opaque triangles supporting them. */
export function bakeRepairTextures(source: MeshData, samples?: RepairMaterialSample[]) {
  const patches = new Map<number, RepairTexture>();
  const appearance = source.appearance;
  if (!appearance || !samples?.some(sample => sample.transparent && sample.map)) return { mesh: source, patches: [] };
  const decals = new Map<number, number[]>(), opaqueFaces: number[] = [];
  const hosts = new Map<number, number[]>();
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
      const group = hosts.get(material);
      if (group) group.push(face);
      else hosts.set(material, [face]);
      for (let k = face * 3; k < face * 3 + 3; k++) opaqueVertices.add(source.indices[k]);
    }
  }
  if (!opaqueFaces.length || !decals.size) return { mesh: source, patches: [] };

  const limit = Math.max(...bounds(source).getSize(new Vector3()).toArray()) * .035;
  const opaque = indexedGeometry(faceSubset(source, opaqueFaces));
  const hostTree = new MeshBVH(opaque, { indirect: true });
  const removed = new Set<number>();
  const colors = appearance.attributes.color;
  const chartLayers = new Map<number, Paint[]>();
  const chartGeometries: ReturnType<typeof indexedGeometry>[] = [];
  let outputAppearance = appearance;
  try {
    for (const [material, faces] of decals) {
      if (faces.length > 512 || faces.some(face => source.indices.subarray(face * 3, face * 3 + 3)
        .some(vertex => opaqueVertices.has(vertex)))) continue;
      const sample = samples[material], map = sample.map!;
      if (!map.pixels.some((value, i) => i % 4 === 3 && value < 250)) continue;
      const matrix = new Matrix3().fromArray(map.matrix);
      const decal = faceSubset(source, faces);
      const uvs = faces.map(face => mapUV(source, face, map, matrix));
      if (!edgeIssues(decal).open || !uvs.every((uv): uv is Vector2[] => !!uv)) continue;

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
      const position = new Vector3(), hostWeights = new Vector3();
      const samplePoint = new Vector3(), uvTriangle = new Triangle(), faceBox = new Box3(), corners = [new Vector3(), new Vector3(), new Vector3()];
      const textures = new Map<number, RepairTexture>(), changed = new Set<number>();
      const project = decalProjector(source, faces, decal, decalTree, uvs, sample, region, limit);
      let painted = false;
      const paint: Paint = (point, normal, rgb) => {
        if (!project(point, normal, rgb)) return false;
        if (!painted) {
          faces.forEach(face => removed.add(face));
          painted = true;
        }
        return true;
      };
      const charted = [...candidates].filter(base => samples[base].unlit && hosts.get(base)!.length <= 40_000);
      for (const base of charted) {
        const layers = chartLayers.get(base) ?? [];
        layers.push(paint);
        chartLayers.set(base, layers);
        candidates.delete(base);
      }
      if (charted.length) chartGeometries.push(decalGeometry);
      const rgb = [0, 0, 0], tint = [1, 1, 1];
      try {
        for (const host of opaqueFaces) {
          const base = appearance.materials[host];
          if (!candidates.has(base)) continue;
          faceAt(source, host, triangle);
          faceBox.makeEmpty().expandByPoint(triangle.a).expandByPoint(triangle.b).expandByPoint(triangle.c);
          if (!region.intersectsBox(faceBox)) continue;
          const baseSample = samples[base], baseMap = baseSample.map!;
          const uv = mapUV(source, host, baseMap, new Matrix3().fromArray(baseMap.matrix));
          if (!uv || uv.some(({ x, y }) => x < -1e-5 || x > 1 + 1e-5 || y < -1e-5 || y > 1 + 1e-5)) continue;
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
            const to = (y * width + x) * 4;
            for (let channel = 0; channel < 3; channel++) {
              const under = pixels[to + channel] / 255;
              tint[channel] = baseSample.color[channel] * (colors && baseSample.vertexColors ? interpolatedAttribute(colors, host, channel, hostWeights) : 1);
              rgb[channel] = (baseMap.srgb ? SRGBToLinear(under) : under) * tint[channel];
            }
            if (!paint(position, normal, rgb)) continue;
            for (let channel = 0; channel < 3; channel++) {
              if (!tint[channel]) continue;
              const value = rgb[channel] / tint[channel];
              pixels[to + channel] = 255 * (baseMap.srgb ? LinearToSRGB(value) : value);
            }
            changed.add(base);
          }
        }
        if (!changed.size) continue;
        for (const target of changed) patches.set(target, textures.get(target)!);
      } finally { if (!charted.length) decalGeometry.dispose(); }
    }
    // The host can reuse or clamp its skin UVs across both eyes. Paint unlit
    // hosts onto independent triangle charts, including the filtering gutters.
    const coord = appearance.attributes.uv;
    for (const [base, layers] of chartLayers) {
      const faces = hosts.get(base)!;
      const host = keepMeshFaces(source, source, faces);
      let hit = false;
      const atlas = bakeSurfaceAtlas(host, host, samples, [], base, undefined, (point, normal, rgb) => {
        for (const paint of layers) if (paint(point, normal, rgb)) hit = true;
      });
      if (!atlas || !hit) continue;
      if (outputAppearance === appearance) outputAppearance = { ...appearance, attributes: { ...appearance.attributes,
        uv: { itemSize: 2, array: coord?.array.slice() ?? new Float32Array(source.indices.length * 2) } } };
      const uv = atlas.mesh.appearance.attributes.uv.array;
      faces.forEach((face, i) => outputAppearance.attributes.uv.array.set(uv.subarray(i * 6, i * 6 + 6), face * 6));
      patches.set(base, atlas.texture);
    }
  } finally { opaque.dispose(); for (const geometry of chartGeometries) geometry.dispose(); }
  if (!removed.size) return { mesh: source, patches: [] };
  const remaining = Array.from({ length: source.indices.length / 3 }, (_, face) => face).filter(face => !removed.has(face));
  return { mesh: keepMeshFaces({ ...source, appearance: outputAppearance }, source, remaining), patches: [...patches.values()] };
}
