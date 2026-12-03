import { indexedSolid } from './procedural-solids';

// Use the same body diagonal and face splits in every lattice cell so that
// neighboring cells share contour edges, including at the outside boundary.
const tetrahedra = [[0, 1, 3, 7], [0, 1, 5, 7], [0, 2, 3, 7],
  [0, 2, 6, 7], [0, 4, 5, 7], [0, 4, 6, 7]] as const;

export function gyroid({ gyroidRepeats, gyroidBand }: { gyroidRepeats: number; gyroidBand: number }) {
  const resolution = Math.min(76, Math.ceil(gyroidRepeats * 34));
  const side = resolution + 1, plane = side * side;
  const values = new Float64Array(plane * side);
  const positions = new Float32Array(values.length * 3);
  const vertices: number[] = [], triangles: number[] = [];
  const scale = 2 * Math.PI * gyroidRepeats, band = gyroidBand / 100;
  function field(a: number, b: number, c: number) {
    const u = a * scale + .28, v = b * scale + .44, w = c * scale - .18;
    const surface = Math.sin(u) * Math.cos(v) + Math.sin(v) * Math.cos(w) + Math.sin(w) * Math.cos(u);
    const sheet = Math.abs(surface) - band;
    const sphere = (Math.hypot(a, b, c) - .50) * scale;
    // Round the seam where the periodic sheet meets the spherical exterior.
    const blend = Math.max(.18 - Math.abs(sheet - sphere), 0);
    return Math.max(sheet, sphere) + blend ** 2 / .72 + 1e-8;
  }
  for (let z = 0, id = 0; z < side; z++) for (let y = 0; y < side; y++) for (let x = 0; x < side; x++, id++) {
    const a = 1.10 * (x / resolution - .5), b = 1.10 * (y / resolution - .5), c = 1.10 * (z / resolution - .5);
    positions[id * 3] = a;
    positions[id * 3 + 1] = b;
    positions[id * 3 + 2] = c;
    values[id] = field(a, b, c);
  }
  const edges = new Map<number, number>();
  function crossing(a: number, b: number) {
    const key = Math.min(a, b) * values.length + Math.max(a, b);
    const existing = edges.get(key);
    if (existing !== undefined) return existing;
    const x = positions[3 * a], y = positions[3 * a + 1], z = positions[3 * a + 2];
    const dx = positions[3 * b] - x, dy = positions[3 * b + 1] - y, dz = positions[3 * b + 2] - z;
    let lo = 0, hi = 1, lower = values[a], upper = values[b];
    // Refine the linear estimate on the actual curved surface.
    for (let i = 0; i < 4; i++) {
      const t = (lo + hi) / 2;
      const value = field(x + t * dx, y + t * dy, z + t * dz);
      if ((value < 0) === (lower < 0)) { lo = t; lower = value; }
      else { hi = t; upper = value; }
    }
    const t = Math.max(1e-6, Math.min(1 - 1e-6, lo + (hi - lo) * lower / (lower - upper)));
    const vertex = vertices.length / 3;
    vertices.push(x + t * dx, y + t * dy, z + t * dz);
    edges.set(key, vertex);
    return vertex;
  }
  function patch(face: number[], outside: number) {
    const [a, b, c, d] = face.map(i => i * 3);
    const u = [vertices[b] - vertices[a], vertices[b + 1] - vertices[a + 1], vertices[b + 2] - vertices[a + 2]];
    const v = [vertices[c] - vertices[a], vertices[c + 1] - vertices[a + 1], vertices[c + 2] - vertices[a + 2]];
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const outward = normal.reduce((sum, n, axis) => sum + n * (positions[outside * 3 + axis] - vertices[a + axis]), 0) > 0;
    if (outward) triangles.push(a / 3, b / 3, c / 3);
    else triangles.push(a / 3, c / 3, b / 3);
    if (d !== undefined) {
      if (outward) triangles.push(a / 3, c / 3, d / 3);
      else triangles.push(a / 3, d / 3, c / 3);
    }
  }
  const corners = [0, 1, side, side + 1, plane, plane + 1, plane + side, plane + side + 1];
  for (let z = 0; z < resolution; z++) for (let y = 0; y < resolution; y++) for (let x = 0; x < resolution; x++) {
    const cell = z * plane + y * side + x;
    const inside = corners.map(offset => values[cell + offset] < 0);
    if (inside.every(sign => sign === inside[0])) continue;
    for (const tetra of tetrahedra) {
      const lower = tetra.filter(i => inside[i]).map(i => cell + corners[i]);
      const upper = tetra.filter(i => !inside[i]).map(i => cell + corners[i]);
      if (lower.length === 1) patch(upper.map(id => crossing(lower[0], id)), upper[0]);
      else if (upper.length === 1) patch(lower.map(id => crossing(id, upper[0])), upper[0]);
      else if (lower.length === 2) patch([
        crossing(lower[0], upper[0]), crossing(lower[0], upper[1]),
        crossing(lower[1], upper[1]), crossing(lower[1], upper[0]),
      ], upper[0]);
    }
  }
  return indexedSolid(vertices, triangles);
}
