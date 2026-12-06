import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { Triangle, Vector3 } from 'three';
import { indexedGeometry, type MeshData } from './mesh';

function triangleAt(mesh: MeshData, face: number, target: Triangle) {
  target.a.fromArray(mesh.positions, mesh.indices[face * 3] * 3);
  target.b.fromArray(mesh.positions, mesh.indices[face * 3 + 1] * 3);
  target.c.fromArray(mesh.positions, mesh.indices[face * 3 + 2] * 3);
  return target;
}

export function textureCharts(mesh: MeshData) {
  const appearance = mesh.appearance;
  if (!appearance) return undefined;
  const channels = Object.entries(appearance.attributes).filter(([name]) => name.startsWith('uv')).map(([, property]) => property);
  if (!channels.length) return undefined;
  const nodes = Int32Array.from(appearance.materials, (_, face) => face);
  const corners = new Map<string, number>();
  const edges = new Map<number, number>();
  const stride = mesh.indices.length;

  function root(face: number) {
    while (nodes[face] !== face) {
      nodes[face] = nodes[nodes[face]];
      face = nodes[face];
    }
    return face;
  }

  for (let face = 0; face < nodes.length; face++) {
    const material = appearance.materials[face];
    if (material < 0) continue;
    const ids = [0, 1, 2].map(corner => {
      const index = face * 3 + corner;
      const position = mesh.indices[index] * 3;
      const { positions } = mesh;
      let key = `${material}:${positions[position]},${positions[position + 1]},${positions[position + 2]}`;
      for (const { array, itemSize } of channels) {
        const from = index * itemSize;
        for (let c = 0; c < itemSize; c++) key += `,${Math.round(array[from + c] * 100_000)}`;
      }
      const existing = corners.get(key);
      if (existing !== undefined) return existing;
      const next = corners.size;
      corners.set(key, next);
      return next;
    });
    for (let j = 0; j < 3; j++) {
      const a = ids[j], b = ids[(j + 1) % 3];
      const edge = Math.min(a, b) * stride + Math.max(a, b);
      const neighbor = edges.get(edge);
      if (neighbor === undefined) edges.set(edge, face);
      else nodes[root(face)] = root(neighbor);
    }
  }
  return nodes.map((_, face) => root(face));
}

/**
 * Exact operations supply the parent face of each triangle. Geometry rebuilt
 * from scratch samples the closest source surface. A parent of -1 gives the
 * triangle the fabrication material, for example on cut faces or connectors.
 */
export function transferAppearance(source: MeshData, result: MeshData, parents?: ArrayLike<number>, projectNew = false, progress?: (fraction: number) => void): MeshData {
  const { appearance } = source;
  if (!appearance) return result;
  const lookup = !parents || projectNew ? indexedGeometry(source) : undefined;
  const bvh = lookup ? new MeshBVH(lookup, { indirect: true }) : undefined;
  const charts = !parents && bvh ? textureCharts(source) : undefined;
  const properties = Object.entries(appearance.attributes).map(([name, { array, itemSize }]) => ({
    name, array, itemSize, output: new Float32Array(result.indices.length * itemSize),
  }));
  const materials = new Int32Array(result.indices.length / 3);
  const targetTriangle = new Triangle(), sourceTriangle = new Triangle();
  const center = new Vector3(), point = new Vector3(), nearest = new Vector3(), weights = new Vector3(), normal = new Vector3();
  const candidate = new Vector3();
  const hit: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
  function closestOnChart(parent: number, probe: Vector3) {
    const chart = charts![parent];
    let bestFace = parent;
    triangleAt(source, parent, sourceTriangle).closestPointToPoint(probe, candidate);
    let distance = probe.distanceTo(candidate);
    bvh!.shapecast({
      boundsTraverseOrder: box => box.distanceToPoint(probe),
      intersectsBounds: (_box, _leaf, score) => score! < distance,
      intersectsTriangle: (triangle, face) => {
        if (charts![face] !== chart) return false;
        triangle.closestPointToPoint(probe, candidate);
        const next = probe.distanceTo(candidate);
        if (next < distance) { distance = next; bestFace = face; }
        return distance < 1e-8;
      },
    });
    return bestFace;
  }

  try {
    for (let face = 0; face < materials.length; face++) {
      if (face % 256 === 0) progress?.(face / materials.length);
      triangleAt(result, face, targetTriangle).getMidpoint(center);
      let parent = parents?.[face] ?? -1;
      if (parent < 0 && bvh) parent = bvh.closestPointToPoint(center, hit)?.faceIndex ?? -1;
      const material = parent < 0 ? -1 : appearance.materials[parent];
      materials[face] = material;
      targetTriangle.getNormal(normal);
      const corners = [targetTriangle.a, targetTriangle.b, targetTriangle.c];
      for (let corner = 0; corner < 3; corner++) {
        const vertex = face * 3 + corner;
        let sample = parent;
        if (material >= 0 && bvh && !parents) {
          // Query just inside the face to prefer its side of a material seam.
          point.copy(corners[corner]).lerp(center, .0001);
          const adjacent = bvh.closestPointToPoint(point, hit)?.faceIndex;
          if (adjacent !== undefined && appearance.materials[adjacent] === material &&
              (!charts || charts[adjacent] === charts[parent])) sample = adjacent;
          else if (charts) sample = closestOnChart(parent, point);
        }
        if (sample >= 0) {
          triangleAt(source, sample, sourceTriangle);
          sourceTriangle.closestPointToPoint(corners[corner], nearest);
          if (!sourceTriangle.getBarycoord(nearest, weights)) weights.set(1, 0, 0);
        }
        for (const { name, array, itemSize, output } of properties) {
          const at = vertex * itemSize;
          if (material < 0 && (name !== 'normal' || sample < 0)) {
            if (name === 'normal') normal.toArray(output, at);
            if (name === 'color') output.fill(1, at, at + itemSize);
            continue;
          }
          const first = sample * 3 * itemSize;
          for (let c = 0; c < itemSize; c++) {
            output[at + c] = weights.x * array[first + c] +
              weights.y * array[first + itemSize + c] +
              weights.z * array[first + itemSize * 2 + c];
          }
          if (name === 'normal') {
            point.fromArray(output, at);
            // A newly exposed back or interior wall can project onto the opposite side.
            if (!point.lengthSq() || (!parents && point.dot(normal) < 0)) point.copy(normal);
            point.normalize().toArray(output, at);
          }
        }
      }
    }
    const attributes = Object.fromEntries(properties.map(({ name, itemSize, output }) => [name, { itemSize, array: output }]));
    return { ...result, appearance: { attributes, materials } };
  } finally {
    lookup?.dispose();
  }
}


// Copy identical triangles verbatim. Only faces changed by a local repair
// need projected attributes.
export function transferLocalRepair(source: MeshData, indices: Uint32Array, progress?: (fraction: number) => void): MeshData {
  const mesh = { positions: source.positions, indices };
  const { appearance } = source;
  if (!appearance) return mesh;
  const key = (triangles: Uint32Array, i: number) => `${triangles[i]},${triangles[i + 1]},${triangles[i + 2]}`;
  const sourceFaces = new Map<string, number>();
  for (let i = 0; i < source.indices.length; i += 3) sourceFaces.set(key(source.indices, i), i / 3);
  const parents = new Int32Array(indices.length / 3);
  const changed: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const parent = sourceFaces.get(key(indices, i));
    if (parent !== undefined) parents[i / 3] = parent;
    else {
      parents[i / 3] = -1 - changed.length / 3;
      changed.push(indices[i], indices[i + 1], indices[i + 2]);
    }
  }
  const tasks = changed.length / 3 + parents.length;
  const projected = changed.length && transferAppearance(source,
    { positions: source.positions, indices: Uint32Array.from(changed) }, undefined, false, progress && (f => progress(f * (changed.length / 3) / tasks))).appearance;
  const materials = new Int32Array(parents.length);
  const attributes = Object.fromEntries(Object.entries(appearance.attributes).map(([name, { itemSize }]) =>
    [name, { itemSize, array: new Float32Array(indices.length * itemSize) }]));
  parents.forEach((parent, face) => {
    if (face % 256 === 0) progress?.((changed.length / 3 + face) / tasks);
    const incoming = parent < 0 && projected ? projected : appearance;
    const from = parent < 0 ? -1 - parent : parent;
    materials[face] = incoming.materials[from];
    for (const [name, { array, itemSize }] of Object.entries(attributes)) {
      const offset = from * 3 * itemSize;
      array.set(incoming.attributes[name].array.subarray(offset, offset + 3 * itemSize), face * 3 * itemSize);
    }
  });
  return { ...mesh, appearance: { materials, attributes } };
}
