import { DataTexture, LinearFilter, MeshBasicMaterial, Source, SRGBColorSpace, type Material, MeshStandardMaterial } from 'three';
import { sampleBrickMaterials } from './brick-materials';
import type { RepairMaterialSample, RepairTexture } from './repair-textures';

export function sampleRepairMaterials(materials: Material[]): RepairMaterialSample[] | undefined {
  const surfaces = materials as MeshStandardMaterial[];
  if (!surfaces.length || (!surfaces.every(material => material.type === 'MeshBasicMaterial') &&
      !surfaces.some(material => (material.transparent || material.alphaTest > 0) && material.map && !material.alphaMap))) return;
  const limit = Math.max(1, Math.min(1024, Math.floor(Math.sqrt(6_000_000 / surfaces.length))));
  return sampleBrickMaterials(materials, limit).map((sample, index) => {
    const source = surfaces[index];
    return { ...sample, map: source.alphaMap ? undefined : sample.map, opacity: source.opacity,
      transparent: source.transparent || source.alphaTest > 0, unlit: source.type === 'MeshBasicMaterial',
      alphaCutoff: source.alphaTest > 0 ? source.alphaTest : undefined };
  });
}

export function materialsWithRepairTextures(materials: Material[], patches: readonly RepairTexture[]) {
  const result = materials.slice();
  const copies: { material: Material; texture: DataTexture }[] = [];
  for (const { material: index, width, height, pixels, atlas, wax, finish, vertexTint } of patches) {
    if (atlas) {
      const texture = new DataTexture(Uint8Array.from(pixels), width, height);
      texture.colorSpace = SRGBColorSpace;
      texture.minFilter = texture.magFilter = LinearFilter;
      texture.needsUpdate = true;
      const material = finish ? new MeshStandardMaterial({ name: finish === 'paper' ? 'Folded paper' : 'Knitted yarn',
        vertexColors: vertexTint ?? true, roughness: .96, map: texture }) : wax ? new MeshStandardMaterial({ name: 'Molten wax', vertexColors: true, map: texture, roughness: .48 }) : new MeshBasicMaterial({ map: texture });
      result[index] = material;
      copies.push({ material, texture });
      continue;
    }
    const base = materials[index] as MeshStandardMaterial | undefined;
    if (!base?.map) continue;
    const material = base.clone();
    const texture = new DataTexture().copy(base.map);
    texture.source = new Source({ data: Uint8Array.from(pixels), width, height });
    texture.needsUpdate = true;
    material.map = texture;
    result[index] = material;
    copies.push({ material, texture });
  }
  return { materials: result, dispose() {
    for (const { material, texture } of copies) { material.dispose(); texture.dispose(); }
  } };
}
