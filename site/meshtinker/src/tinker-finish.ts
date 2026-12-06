import { Color, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { indexedGeometry, type MeshData } from './mesh';
import { sampleSurfaceColors, type BrickMaterialSample } from './brickify';
import { bakeSurfaceAtlas } from './surface-atlas';
import type { RepairTexture } from './repair-textures';
import { recalculateNormals } from './recalculate-normals';

export function tinkerFinish(source: MeshData, mesh: MeshData, samples: BrickMaterialSample[], finish: 'paper' | 'yarn') {
  const material = samples.length;
  if (finish === 'paper' && source.appearance && samples.some(s => s.map) &&
      source.appearance.materials.every(id => !!samples[id])) {
    const baked = bakeSurfaceAtlas(source, mesh, samples, [], material);
    if (baked) {
      return { mesh: recalculateNormals(baked.mesh, 0), repairTextures: [{ ...baked.texture, finish, vertexTint: false }] };
    }
  }
  const geometry = indexedGeometry(source);
  try {
    const tree = new MeshBVH(geometry, { indirect: true });
    const sample = sampleSurfaceColors(source, samples, tree);
    const color = new Color(), point = new Vector3();
    const colors = new Float32Array(mesh.indices.length * 3);
    const lookup = new Float32Array(mesh.positions.length);
    for (let i = 0; i < lookup.length; i += 3) {
      point.fromArray(mesh.positions, i);
      color.setHex(source.appearance && samples.length ? sample(point) : 0xe7d2ad).toArray(lookup, i);
    }
    for (let k = 0; k < mesh.indices.length; k++) {
      const i = mesh.indices[k] * 3;
      colors.set(lookup.subarray(i, i + 3), k * 3);
    }
    const painted = { ...mesh, appearance: { materials: new Int32Array(mesh.indices.length / 3).fill(material),
      attributes: { color: { itemSize: 3, array: colors }, uv: { itemSize: 2, array: new Float32Array(mesh.indices.length * 2) } } } };
    const texture: RepairTexture = { material, width: 1, height: 1, pixels: Uint8ClampedArray.of(255, 255, 255, 255), atlas: true, finish };
    return { mesh: recalculateNormals(painted, finish === 'paper' ? 0 : 80), repairTextures: [texture] };
  } finally { geometry.dispose(); }
}
