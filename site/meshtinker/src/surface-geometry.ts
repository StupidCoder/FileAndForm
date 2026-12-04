import { BufferAttribute, BufferGeometry, DynamicDrawUsage, MeshStandardMaterial, type Material } from 'three';
import { toGeometry, type Appearance, type MeshData } from './mesh';

export function surfaceAppearance(geometry: BufferGeometry, indices: Uint32Array): Appearance {
  const materials = new Int32Array(indices.length / 3);
  for (const { start, count, materialIndex } of geometry.groups) {
    materials.fill(materialIndex ?? 0, start / 3, (start + count) / 3);
  }
  const attributes: Appearance['attributes'] = {};
  for (const name of ['normal', 'uv', 'uv1', 'uv2', 'uv3', 'color']) {
    const attribute = geometry.getAttribute(name);
    if (!attribute) continue;
    const { itemSize } = attribute;
    const array = new Float32Array(indices.length * itemSize);
    for (let i = 0; i < indices.length; i++) {
      for (let c = 0; c < itemSize; c++) array[i * itemSize + c] = attribute.getComponent(indices[i], c);
    }
    attributes[name] = { array, itemSize };
  }
  return { materials, attributes };
}

/** Arrange one render group per material, with separate corners at UV or normal seams. */
export function materialGeometry(mesh: MeshData, source: Material[], fallback: Material, vertexMap?: Uint32Array) {
  const { appearance, indices, positions } = mesh;
  if (!appearance) return { geometry: toGeometry(mesh), materials: fallback };
  const geometry = new BufferGeometry();
  const materials = [...source, fallback];
  const fallbackIndex = source.length;
  const counts = new Uint32Array(materials.length);
  const materialAt = (face: number) => {
    const material = appearance.materials[face];
    return material >= 0 && material < fallbackIndex ? material : fallbackIndex;
  };
  for (let face = 0; face < appearance.materials.length; face++) counts[materialAt(face)] += 3;
  const offsets = new Uint32Array(counts.length);
  let start = 0;
  counts.forEach((count, i) => {
    offsets[i] = start;
    if (count) geometry.addGroup(start, count, i);
    start += count;
  });
  const pointArray = new Float32Array(indices.length * 3);
  const attributes = Object.entries(appearance.attributes).map(([name, { array, itemSize }]) => ({
    name, array, itemSize, target: new Float32Array(array.length),
  }));
  for (let face = 0; face < appearance.materials.length; face++) {
    const material = materialAt(face);
    const target = offsets[material];
    offsets[material] += 3;
    for (let corner = 0; corner < 3; corner++) {
      const from = (face * 3 + corner);
      const to = target + corner;
      if (vertexMap) vertexMap[to] = indices[from];
      for (let c = 0; c < 3; c++) pointArray[to * 3 + c] = positions[indices[from] * 3 + c];
      for (const { array, itemSize, target } of attributes) {
        for (let c = 0; c < itemSize; c++) target[to * itemSize + c] = array[from * itemSize + c];
      }
    }
  }
  geometry.setAttribute('position', new BufferAttribute(pointArray, 3));
  for (const { name, itemSize, target } of attributes) geometry.setAttribute(name, new BufferAttribute(target, itemSize));
  if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
  return { geometry, materials };
}

// Keep the material groups and UVs resident on the GPU while vertex positions
// change. Shared vertex normals are inexpensive to update for the live preview.
export function animatedSurfaceGeometry(mesh: MeshData, source: Material[], fallback: Material) {
  const indexed = toGeometry({ ...mesh, positions: mesh.positions.slice() });
  const point = indexed.getAttribute('position') as BufferAttribute;
  const smoothNormal = indexed.getAttribute('normal') as BufferAttribute;
  const vertexMap = mesh.appearance ? new Uint32Array(mesh.indices.length) : undefined;
  const surface = vertexMap ? materialGeometry(mesh, source, fallback, vertexMap) : { geometry: indexed, materials: fallback };
  const displayPoint = surface.geometry.getAttribute('position') as BufferAttribute;
  const displayNormal = surface.geometry.getAttribute('normal') as BufferAttribute;
  displayPoint.setUsage(DynamicDrawUsage);
  displayNormal.setUsage(DynamicDrawUsage);
  return {
    ...surface,
    update(positions: Float32Array) {
      point.array.set(positions);
      indexed.computeVertexNormals();
      if (vertexMap) {
        for (let corner = 0; corner < vertexMap.length; corner++) {
          const from = vertexMap[corner] * 3, to = corner * 3;
          for (let axis = 0; axis < 3; axis++) {
            displayPoint.array[to + axis] = positions[from + axis];
            displayNormal.array[to + axis] = smoothNormal.array[from + axis];
          }
        }
      }
      displayPoint.needsUpdate = true;
      displayNormal.needsUpdate = true;
    },
    dispose() { if (vertexMap) indexed.dispose(); },
  };
}

export function fabricationMaterial() {
  return new MeshStandardMaterial({ name: 'Fabricated surfaces', color: 0xc6c5bd, roughness: .8 });
}
