import { Box3, Line3, Plane, ShapeUtils, Vector2, Vector3 } from 'three';
import { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import { compact, edgeKey, indexedGeometry, toGeometry, type Appearance, type MeshData } from './mesh';
import { textureCharts } from './transfer-appearance';

export type MeshIssue = {
  kind: 'open' | 'winding' | 'branching' | 'intersection';
  pairs?: number;
  segments: Float32Array;
  loop: boolean;
  sheet?: true;
};

type Edge = { a: number; b: number; corners: number[] };
type EdgeIssue = Exclude<MeshIssue['kind'], 'intersection'>;
type IssueGroup = { kind: EdgeIssue; edges: Edge[]; boundary?: number[] };

function nextCorner(corner: number) {
  return corner % 3 === 2 ? corner - 2 : corner + 1;
}

function meshEdges({ positions, indices }: MeshData) {
  const edges = new Map<number, Edge>();
  for (let corner = 0; corner < indices.length; corner++) {
    const a = indices[corner], b = indices[nextCorner(corner)];
    const key = edgeKey(a, b, positions.length / 3);
    const edge = edges.get(key);
    if (edge) edge.corners.push(corner);
    else edges.set(key, { a, b, corners: [corner] });
  }
  return edges.values();
}

function boundaryLoop(edges: Edge[]) {
  if (edges.length < 3) return undefined;
  const next = new Map(edges.map(({ a, b }) => [a, b]));
  if (next.size !== edges.length) return undefined;
  const loop: number[] = [];
  let vertex = edges[0].a;
  while (next.has(vertex)) {
    loop.push(vertex);
    const following = next.get(vertex)!;
    next.delete(vertex);
    vertex = following;
  }
  return vertex === loop[0] && loop.length === edges.length ? loop : undefined;
}

function issueGroups(mesh: MeshData): IssueGroup[] {
  const categories: Record<EdgeIssue, Edge[]> = { open: [], winding: [], branching: [] };
  for (const edge of meshEdges(mesh)) {
    const { a, corners } = edge;
    if (corners.length === 1) categories.open.push(edge);
    else if (corners.length > 2) categories.branching.push(edge);
    else if (mesh.indices[corners[1]] === a) categories.winding.push(edge);
  }
  const groups: IssueGroup[] = [];
  for (const kind of ['open', 'winding', 'branching'] as const) {
    const adjacent = new Map<number, Edge[]>();
    const unseen = new Set(categories[kind]);
    for (const edge of unseen) {
      for (const vertex of [edge.a, edge.b]) {
        const list = adjacent.get(vertex);
        if (list) list.push(edge);
        else adjacent.set(vertex, [edge]);
      }
    }
    for (const edge of unseen) {
      unseen.delete(edge);
      const edges = [edge];
      for (let i = 0; i < edges.length; i++) {
        for (const vertex of [edges[i].a, edges[i].b]) {
          for (const other of adjacent.get(vertex) ?? []) if (unseen.delete(other)) edges.push(other);
          adjacent.delete(vertex);
        }
      }
      groups.push({ kind, edges, boundary: kind === 'open' ? boundaryLoop(edges) : undefined });
    }
  }
  return groups;
}

// Use shared vertices so that a pinched surface is kept together for validation.
export function meshComponents({ positions, indices }: MeshData) {
  const firstCorner = new Int32Array(positions.length / 3).fill(-1);
  const nextAtVertex = new Int32Array(indices.length);
  for (let corner = 0; corner < indices.length; corner++) {
    const vertex = indices[corner];
    nextAtVertex[corner] = firstCorner[vertex];
    firstCorner[vertex] = corner;
  }
  const componentAt = new Int32Array(indices.length / 3).fill(-1);
  const components: number[][] = [];
  for (let seed = 0; seed < componentAt.length; seed++) {
    if (componentAt[seed] !== -1) continue;
    const id = components.length;
    const faces = [seed];
    componentAt[seed] = id;
    for (let i = 0; i < faces.length; i++) {
      const first = faces[i] * 3;
      for (let corner = first; corner < first + 3; corner++) {
        const vertex = indices[corner];
        for (let neighbour = firstCorner[vertex]; neighbour >= 0; neighbour = nextAtVertex[neighbour]) {
          const face = Math.floor(neighbour / 3);
          if (componentAt[face] !== -1) continue;
          componentAt[face] = id;
          faces.push(face);
        }
        firstCorner[vertex] = -1;
      }
    }
    components.push(faces);
  }
  return { components, componentAt };
}

export function faceSubset(mesh: MeshData, faces: readonly number[]) {
  const indices = new Uint32Array(faces.length * 3);
  faces.forEach((face, i) => indices.set(mesh.indices.subarray(face * 3, face * 3 + 3), i * 3));
  return compact({ positions: mesh.positions, indices });
}

function sheetRim(mesh: MeshData, faces: number[]) {
  const part = faceSubset(mesh, faces);
  const rim: Edge[] = [];
  const starts = new Set<number>(), ends = new Set<number>();
  for (const edge of meshEdges(part)) {
    const { a, b, corners } = edge;
    if (corners.length > 2 || (corners.length === 2 && part.indices[corners[1]] === a)) return;
    if (corners.length !== 1) continue;
    if (starts.has(a) || ends.has(b)) return;
    starts.add(a);
    ends.add(b);
    rim.push(edge);
  }
  if (!rim.length || [...starts].some(vertex => !ends.has(vertex))) return;

  // A sheet presents substantial area in a consistent direction. On a
  // mostly closed shell the triangle area vectors nearly cancel, even when
  // the opening itself is flat. The ratio is independent of tessellation.
  const projectedArea = new Vector3(), a = new Vector3(), b = new Vector3();
  const origin = new Vector3();
  let totalArea = 0;
  for (let i = 0; i < part.indices.length; i += 3) {
    origin.fromArray(part.positions, part.indices[i] * 3);
    a.fromArray(part.positions, part.indices[i + 1] * 3).sub(origin);
    b.fromArray(part.positions, part.indices[i + 2] * 3).sub(origin);
    a.cross(b);
    totalArea += a.length();
    projectedArea.add(a);
  }
  if (totalArea > 0 && projectedArea.length() >= totalArea * .6) return { part, rim };
}

export function inspectMeshIssues(mesh: MeshData): MeshIssue[] {
  const groups = issueGroups(mesh);
  const parts = groups.some(group => group.boundary) ? meshComponents(mesh) : undefined;
  const sheets = new Map<number, boolean>();
  return groups.map(({ kind, edges, boundary }) => {
    const segments = new Float32Array(edges.length * 6);
    edges.forEach(({ a, b }, index) => {
      segments.set(mesh.positions.subarray(a * 3, a * 3 + 3), index * 6);
      segments.set(mesh.positions.subarray(b * 3, b * 3 + 3), index * 6 + 3);
    });
    if (boundary && parts) {
      const id = parts.componentAt[Math.floor(edges[0].corners[0] / 3)];
      if (!sheets.has(id)) sheets.set(id, !!sheetRim(mesh, parts.components[id]));
      if (sheets.get(id)) return { kind, segments, loop: true, sheet: true };
    }
    return { kind, segments, loop: !!boundary };
  });
}

// Propagate consistent winding through pairs of faces. For an orientable
// component, choose the solution that changes the fewest existing faces.
function windingFlips(mesh: MeshData) {
  const { indices } = mesh;
  const links = Array.from({ length: indices.length / 3 }, () => [] as { face: number; reverse: boolean }[]);
  for (const { a, corners } of meshEdges(mesh)) {
    if (corners.length !== 2) continue;
    const first = Math.floor(corners[0] / 3), second = Math.floor(corners[1] / 3);
    const reverse = indices[corners[1]] === a;
    links[first].push({ face: second, reverse });
    links[second].push({ face: first, reverse });
  }
  const flips = new Int8Array(links.length).fill(-1);
  for (let seed = 0; seed < links.length; seed++) {
    if (flips[seed] >= 0) continue;
    const component = [seed];
    flips[seed] = 0;
    let orientable = true, count = 0;
    for (let i = 0; i < component.length; i++) {
      const current = component[i];
      count += flips[current];
      for (const { face, reverse } of links[current]) {
        const expected = flips[current] ^ Number(reverse);
        if (flips[face] < 0) {
          flips[face] = expected;
          component.push(face);
        } else if (flips[face] !== expected) orientable = false;
      }
    }
    for (const face of component) {
      if (!orientable) flips[face] = 0;
      else if (count > component.length / 2) flips[face] ^= 1;
    }
  }
  return flips;
}

function triangleNormal(positions: Float32Array, indices: ArrayLike<number>) {
  const a = new Vector3().fromArray(positions, indices[0] * 3);
  const b = new Vector3().fromArray(positions, indices[1] * 3);
  const c = new Vector3().fromArray(positions, indices[2] * 3);
  return b.sub(a).cross(c.sub(a)).normalize();
}

type CornerSample = readonly [from: number, to: number, fraction: number];
type FaceSamples = { material: number; corners: readonly CornerSample[] };

const exactCorner = (index: number): CornerSample => [index, index, 0];

function sourceEdgeCorners({ corners: [corner] }: Edge, parents?: number[]) {
  const face = Math.floor(corner / 3);
  const from = (parents?.[face] ?? face) * 3 + corner % 3;
  return [from, nextCorner(from)] as const;
}

function editedAppearance(input: MeshData, mesh: MeshData, parents?: number[], flips?: Int8Array,
    generated?: ReadonlyMap<number, FaceSamples>): Appearance {
  const incoming = input.appearance;
  const materials = new Int32Array(mesh.indices.length / 3).fill(-1);
  const attributes: Appearance['attributes'] = {};
  for (const [name, { itemSize }] of Object.entries(incoming?.attributes ?? {}))
    attributes[name] = { itemSize, array: new Float32Array(mesh.indices.length * itemSize).fill(name === 'color' ? 1 : 0) };
  attributes.normal ??= { itemSize: 3, array: new Float32Array(mesh.indices.length * 3) };
  const n = new Vector3(), faceNormal = new Vector3();
  for (let face = 0; face < materials.length; face++) {
    const samples = generated?.get(face);
    const parent = samples ? -1 : parents ? parents[face] ?? -1 : face < input.indices.length / 3 ? face : -1;
    const existing = parent >= 0;
    const flipped = !!flips?.[face];
    if (samples) materials[face] = samples.material;
    else if (existing && incoming) materials[face] = incoming.materials[parent];
    if (!existing || flipped || !incoming?.attributes.normal)
      faceNormal.copy(triangleNormal(mesh.positions, mesh.indices.subarray(face * 3, face * 3 + 3)));
    for (let corner = 0; corner < 3; corner++) {
      const from = parent * 3 + (flipped && corner ? 3 - corner : corner);
      const to = face * 3 + corner;
      for (const [name, { array, itemSize }] of Object.entries(attributes)) {
        const data = incoming?.attributes[name]?.array;
        if (existing && data) array.set(data.subarray(from * itemSize, (from + 1) * itemSize), to * itemSize);
        else if (samples && data && name !== 'normal') {
          const [a, b, fraction] = samples.corners[corner];
          for (let channel = 0; channel < itemSize; channel++) {
            const start = data[a * itemSize + channel], end = data[b * itemSize + channel];
            array[to * itemSize + channel] = start + (end - start) * fraction;
          }
        }
        if (name === 'normal') {
          if (!existing || !data) faceNormal.toArray(array, to * 3);
          else if (flipped && n.fromArray(array, to * 3).dot(faceNormal) < 0) n.negate().toArray(array, to * 3);
        }
      }
    }
  }
  return { materials, attributes };
}

export function orientMeshFaces(input: MeshData, topology: MeshData, parents?: number[], reverse = false): MeshData {
  const flips = reverse ? new Int8Array(topology.indices.length / 3).fill(1) : windingFlips(topology);
  if (!flips.some(flip => flip)) throw Error('There are no face directions that can be corrected automatically.');
  const indices = topology.indices.slice();
  flips.forEach((flip, face) => {
    if (flip) {
      const i = face * 3;
      [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
    }
  });
  const result = { positions: topology.positions, indices };
  return { ...result, appearance: editedAppearance(input, result, parents, flips) };
}

function crossesSegments(a: Vector2, b: Vector2, c: Vector2, d: Vector2, tolerance: number) {
  const area = (p: Vector2, q: Vector2, r: Vector2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const sign = (value: number) => value > tolerance ? 1 : value < -tolerance ? -1 : 0;
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
      Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return false;
  return sign(area(a, b, c)) * sign(area(a, b, d)) <= 0 && sign(area(c, d, a)) * sign(area(c, d, b)) <= 0;
}

function coplanarOverlap(first: Vector3[], second: Vector3[], normal: Vector3, tolerance: number) {
  const axis = new Vector3();
  for (const triangle of [first, second]) {
    for (let i = 0; i < 3; i++) {
      axis.subVectors(triangle[(i + 1) % 3], triangle[i]).cross(normal).normalize();
      const p = first.map(point => point.dot(axis)), q = second.map(point => point.dot(axis));
      if (Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)) <= tolerance) return false;
    }
  }
  return true;
}

function patchCrossings(mesh: MeshData, patch: ArrayLike<number>, tolerance: number, self = false) {
  const crossings = new Set<number>();
  const geometry = indexedGeometry(mesh);
  try {
    const bvh = new MeshBVH(geometry, { indirect: true });
    const target = new Line3(), contact = new Line3(), plane = new Plane(), nearest = new Vector3();
    const point = (index: number) => new Vector3().fromArray(mesh.positions, index * 3);
    for (let i = 0; i < patch.length; i += 3) {
      const face = [patch[i], patch[i + 1], patch[i + 2]];
      const points = face.map(point);
      const triangle = new ExtendedTriangle(points[0], points[1], points[2]);
      triangle.getPlane(plane);
      const box = new Box3().setFromPoints(points);
      bvh.shapecast({
        intersectsBounds: bounds => bounds.intersectsBox(box),
        intersectsTriangle: (other, index) => {
          if ((self && index === i / 3) || !triangle.intersectsTriangle(other, target, true)) return false;
          const vertices = [other.a, other.b, other.c];
          if (vertices.every(vertex => Math.abs(plane.distanceToPoint(vertex)) <= tolerance)) {
            if (coplanarOverlap(points, vertices, plane.normal, tolerance)) crossings.add(index);
            return false;
          }
          const shared = face.filter(v => mesh.indices[index * 3] === v || mesh.indices[index * 3 + 1] === v || mesh.indices[index * 3 + 2] === v);
          if (shared.length === 0) crossings.add(index);
          else if (shared.length === 1) {
            const start = point(shared[0]);
            if (target.start.distanceTo(start) > tolerance || target.end.distanceTo(start) > tolerance) crossings.add(index);
          } else {
            contact.set(point(shared[0]), point(shared[1]));
            if ([target.start, target.end].some(end => contact.closestPointToPoint(end, true, nearest).distanceTo(end) > tolerance))
              crossings.add(index);
          }
          return false;
        },
      });
    }
    return crossings;
  } finally { geometry.dispose(); }
}

function onlyCrossesSeparateSolids(mesh: MeshData, crossings: ReadonlySet<number>, openingVertex: number,
    isClosedSolid: (part: MeshData) => boolean) {
  const { components, componentAt } = meshComponents(mesh);
  const hit = new Set([...crossings].map(face => componentAt[face]));
  for (const id of hit) {
    const faces = components[id];
    if (faces.some(face => mesh.indices.subarray(face * 3, face * 3 + 3).includes(openingVertex)) ||
        !isClosedSolid(faceSubset(mesh, faces))) return false;
  }
  return true;
}

// Paint a patch from its rim. Every triangle stays in one material and
// texture chart, even when the opening crosses a UV seam.
function patchSamples(input: MeshData, topology: MeshData, boundaryEdges: Edge[], patch: number[], parents?: number[]) {
  const { appearance } = input;
  if (!appearance) return undefined;
  const charts = textureCharts(input);
  const edges = boundaryEdges.flatMap(edge => {
    const [from, to] = sourceEdgeCorners(edge, parents);
    const face = Math.floor(from / 3), material = appearance.materials[face];
    if (material < 0) return [];
    return [{ ...edge, from, to, material, chart: charts?.[face] ?? material }];
  });
  const result = new Map<number, FaceSamples>();
  if (!edges.length) return result;
  const adjacent = new Map<number, typeof edges>();
  const chartEdges = new Map<number, typeof edges>();
  for (const edge of edges) {
    for (const vertex of [edge.a, edge.b]) {
      const list = adjacent.get(vertex);
      if (list) list.push(edge);
      else adjacent.set(vertex, [edge]);
    }
    const list = chartEdges.get(edge.chart);
    if (list) list.push(edge);
    else chartEdges.set(edge.chart, [edge]);
  }

  const line = new Line3(), projected = new Vector3();
  const point = (vertex: number) => new Vector3().fromArray(topology.positions, vertex * 3);
  function useEdge(edge: Edge) {
    return line.set(point(edge.a), point(edge.b));
  }
  function nearestEdge(candidates: typeof edges, position: Vector3) {
    let best = candidates[0], distance = Infinity;
    for (const edge of candidates) {
      const error = useEdge(edge).closestPointToPoint(position, true, projected).distanceToSquared(position);
      if (error < distance) { best = edge; distance = error; }
    }
    return best;
  }

  for (let i = 0; i < patch.length; i += 3) {
    const vertices = patch.slice(i, i + 3);
    const touching = vertices.flatMap(vertex => adjacent.get(vertex) ?? []);
    const border = touching.filter(edge => vertices.includes(edge.a) && vertices.includes(edge.b));
    const center = point(vertices[0]).add(point(vertices[1])).add(point(vertices[2])).multiplyScalar(1 / 3);
    const anchor = nearestEdge(border.length ? border : touching.length ? touching : edges, center);
    const corners = vertices.map(vertex => {
      const edge = vertex === anchor.a || vertex === anchor.b ? anchor : adjacent.get(vertex)?.find(edge => edge.chart === anchor.chart);
      if (edge) return exactCorner(vertex === edge.a ? edge.from : edge.to);
      const position = point(vertex);
      const nearest = nearestEdge(chartEdges.get(anchor.chart)!, position);
      return [nearest.from, nearest.to, useEdge(nearest).closestPointToPointParameter(position, true)] as const;
    });
    result.set(topology.indices.length / 3 + i / 3, { material: anchor.material, corners });
  }
  return result;
}

export function fillMeshOpening(input: MeshData, topology: MeshData, issue: number,
    isClosedSolid: (part: MeshData) => boolean, parents?: number[]) {
  const group = issueGroups(topology)[issue];
  if (!group?.boundary) throw Error('This opening does not have a single closed boundary.');
  const boundary = group.boundary.reverse();
  const points = boundary.map(vertex => new Vector3().fromArray(topology.positions, vertex * 3));
  const origin = points[0];
  const normal = new Vector3(), a = new Vector3(), b = new Vector3();
  let diameter = 0;
  for (let i = 0; i < points.length; i++) {
    a.subVectors(points[i], origin);
    diameter = Math.max(diameter, a.length());
    normal.add(a.cross(b.subVectors(points[(i + 1) % points.length], origin)));
  }
  const tolerance = Math.max(1e-6 * diameter, 1e-7);
  const areaTolerance = tolerance * diameter;
  if (normal.length() <= areaTolerance) throw Error('This opening could not be triangulated safely.');
  normal.normalize();
  const seed = Math.abs(normal.x) < .8 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const u = seed.cross(normal).normalize();
  const v = normal.clone().cross(u);
  const projected = points.map(point => {
    a.subVectors(point, origin);
    return new Vector2(a.dot(u), a.dot(v));
  });
  for (let i = 0; i < projected.length; i++) {
    const next = (i + 1) % projected.length;
    for (let j = i + 2; j < projected.length; j++) {
      const following = (j + 1) % projected.length;
      if (i !== following && crossesSegments(projected[i], projected[next], projected[j], projected[following], areaTolerance))
        throw Error('This opening could not be triangulated safely.');
    }
  }
  const triangles = ShapeUtils.triangulateShape(projected, []);
  if (triangles.length !== boundary.length - 2) throw Error('This opening could not be triangulated safely.');
  const patch = triangles.flatMap(([i, j, k]) => {
    const indices = [boundary[i], boundary[j], boundary[k]];
    if (triangleNormal(topology.positions, indices).dot(normal) < 0) [indices[1], indices[2]] = [indices[2], indices[1]];
    return indices;
  });
  const crossings = patchCrossings(topology, patch, tolerance);
  if (crossings.size && !onlyCrossesSeparateSolids(topology, crossings, boundary[0], isClosedSolid))
    throw Error('The patch would intersect its own surface or another open shell.');
  const indices = new Uint32Array(topology.indices.length + patch.length);
  indices.set(topology.indices);
  indices.set(patch, topology.indices.length);
  const result = { positions: topology.positions, indices };
  const samples = patchSamples(input, topology, group.edges, patch, parents);
  return { mesh: { ...result, appearance: editedAppearance(input, result, parents, undefined, samples) },
    patchOverlapsSolid: crossings.size > 0 };
}


export function solidifyMeshSheet(input: MeshData, topology: MeshData, issue: number, thickness: number, parents?: number[]) {
  const group = issueGroups(topology)[issue];
  if (!group?.boundary) throw Error('Select an open sheet to solidify.');
  const { components, componentAt } = meshComponents(topology);
  const id = componentAt[Math.floor(group.edges[0].corners[0] / 3)];
  const faces = components[id];
  const sheet = sheetRim(topology, faces);
  if (!sheet) throw Error('Select an open sheet to solidify.');
  if (!Number.isFinite(thickness) || thickness < .001) throw Error('Enter a thickness of at least 0.001 mm.');

  const { part, rim } = sheet;
  const frontCount = part.positions.length / 3;
  const shellPositions = new Float32Array(part.positions.length * 2);
  shellPositions.set(part.positions);
  const geometry = toGeometry(part);
  const normals = geometry.getAttribute('normal');
  for (let vertex = 0; vertex < frontCount; vertex++) {
    shellPositions[part.positions.length + vertex * 3] = part.positions[vertex * 3] - thickness * normals.getX(vertex);
    shellPositions[part.positions.length + vertex * 3 + 1] = part.positions[vertex * 3 + 1] - thickness * normals.getY(vertex);
    shellPositions[part.positions.length + vertex * 3 + 2] = part.positions[vertex * 3 + 2] - thickness * normals.getZ(vertex);
  }
  geometry.dispose();

  const shellIndices = new Uint32Array(part.indices.length * 2 + rim.length * 6);
  shellIndices.set(part.indices);
  const flip = new Int8Array(shellIndices.length / 3);
  const provenance = faces.map(face => parents?.[face] ?? face);
  const faceParents = provenance.concat(provenance);
  for (let i = 0; i < part.indices.length; i += 3) {
    shellIndices.set([part.indices[i] + frontCount, part.indices[i + 2] + frontCount, part.indices[i + 1] + frontCount], part.indices.length + i);
    flip[faces.length + i / 3] = 1;
  }
  const samples = new Map<number, FaceSamples>();
  rim.forEach((edge, i) => {
    const { a, b } = edge;
    shellIndices.set([b, a, a + frontCount, b, a + frontCount, b + frontCount], part.indices.length * 2 + i * 6);
    if (!input.appearance) return;
    const [from, to] = sourceEdgeCorners(edge, provenance);
    const material = input.appearance.materials[Math.floor(from / 3)];
    if (material < 0) return;
    const aSample = exactCorner(from), bSample = exactCorner(to);
    const face = faces.length * 2 + i * 2;
    samples.set(face, { material, corners: [bSample, aSample, aSample] });
    samples.set(face + 1, { material, corners: [bSample, aSample, bSample] });
  });
  const shell = { positions: shellPositions, indices: shellIndices };
  if (patchCrossings(shell, shell.indices, Math.max(1e-7, thickness * 1e-5), true).size)
    throw Error('This thickness makes the new shell intersect itself. Try a smaller thickness.');
  return { shell: { ...shell, appearance: editedAppearance(input, shell, faceParents, flip, samples) },
    otherFaces: components.filter((_, index) => index !== id) };
}

export function keepMeshFaces(input: MeshData, mesh: MeshData, faces: number[], parents?: number[]) {
  const part = faceSubset(mesh, faces);
  return { ...part, appearance: editedAppearance(input, part, faces.map(face => parents?.[face] ?? face)) };
}

export function combineMeshParts(first: MeshData & { appearance: Appearance }, second: MeshData & { appearance: Appearance }): MeshData & { appearance: Appearance };
export function combineMeshParts(first: MeshData, second: MeshData): MeshData;
export function combineMeshParts(first: MeshData, second: MeshData): MeshData {
  const positions = new Float32Array(first.positions.length + second.positions.length);
  positions.set(first.positions);
  positions.set(second.positions, first.positions.length);
  const indices = new Uint32Array(first.indices.length + second.indices.length);
  indices.set(first.indices);
  for (let i = 0; i < second.indices.length; i++) indices[first.indices.length + i] = second.indices[i] + first.positions.length / 3;
  if (!first.appearance && !second.appearance) return { positions, indices };
  const materials = new Int32Array(indices.length / 3).fill(-1);
  if (first.appearance) materials.set(first.appearance.materials);
  if (second.appearance) materials.set(second.appearance.materials, first.indices.length / 3);
  const attributes: Appearance['attributes'] = {};
  for (const [name, { itemSize }] of Object.entries({ ...second.appearance?.attributes, ...first.appearance?.attributes })) {
    const array = new Float32Array(indices.length * itemSize).fill(name === 'color' ? 1 : 0);
    const before = first.appearance?.attributes[name], after = second.appearance?.attributes[name];
    if (before) array.set(before.array);
    if (after) array.set(after.array, first.indices.length * itemSize);
    attributes[name] = { itemSize, array };
  }
  return { positions, indices, appearance: { attributes, materials } };
}
