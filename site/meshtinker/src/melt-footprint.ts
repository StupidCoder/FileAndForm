import { Box3, Vector3 } from 'three';
import type { MeshData } from './mesh';

// Sample the underside of the material reached by the plate. A shallow hoof
// and a wide torso then contribute according to their footprints on the plate,
// independently of triangle density, winding and the model's long axis.
export function meltFootprint(mesh: MeshData, box: Box3, drop: number, amount: number, spread: number) {
  const size = box.getSize(new Vector3());
  const span = Math.max(size.x, size.z, size.y * .05);
  const cell = span / 128;
  const sigma = Math.max(cell * 1.5, Math.min(span, size.y) * (.075 + .15 * amount));
  const radius = Math.ceil(4 * sigma / cell);
  const nx = Math.ceil(size.x / cell) + 2 * radius + 3;
  const nz = Math.ceil(size.z / cell) + 2 * radius + 3;
  const x0 = box.min.x - (radius + 1) * cell;
  const z0 = box.min.z - (radius + 1) * cell;
  const coverage = new Float32Array(nx * nz);
  const top = box.min.y + drop;
  const { positions, indices } = mesh;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(positions, 3 * indices[i]);
    b.fromArray(positions, 3 * indices[i + 1]);
    c.fromArray(positions, 3 * indices[i + 2]);
    if (Math.min(a.y, b.y, c.y) >= top) continue;
    const bx = b.x - a.x, bz = b.z - a.z, cx = c.x - a.x, cz = c.z - a.z;
    const det = bx * cz - bz * cx;
    if (!det) continue;
    const left = Math.ceil((Math.min(a.x, b.x, c.x) - x0) / cell);
    const right = Math.floor((Math.max(a.x, b.x, c.x) - x0) / cell);
    const first = Math.ceil((Math.min(a.z, b.z, c.z) - z0) / cell);
    const last = Math.floor((Math.max(a.z, b.z, c.z) - z0) / cell);
    for (let z = first; z <= last; z++) for (let x = left; x <= right; x++) {
      const px = x0 + x * cell - a.x, pz = z0 + z * cell - a.z;
      const u = (px * cz - pz * cx) / det, v = (bx * pz - bz * px) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const depth = (top - a.y - u * (b.y - a.y) - v * (c.y - a.y)) / drop;
      const index = z * nx + x;
      coverage[index] = Math.max(coverage[index], depth);
    }
  }

  // Include exact low vertices and edge-on sheets that a raster sample may
  // miss. A hoof first touches at its lowest point, even on a tilted sole.
  for (let i = 0; i < positions.length; i += 3) {
    const depth = (top - positions[i + 1]) / drop;
    if (depth <= 0) continue;
    const x = Math.round((positions[i] - x0) / cell), z = Math.round((positions[i + 2] - z0) / cell);
    coverage[z * nx + x] = Math.max(coverage[z * nx + x], depth);
  }
  // The field is padded on all sides, so both separable filter passes can
  // spread values from occupied cells without clipping at the model bounds.
  function filter(field: Float32Array, kernel: number[], combine: (a: number, b: number) => number) {
    const temp = new Float32Array(field.length), out = new Float32Array(field.length);
    for (let z = radius; z < nz - radius; z++) for (let x = radius; x < nx - radius; x++) {
      const i = z * nx + x;
      if (field[i]) for (let k = -radius; k <= radius; k++)
        temp[i + k] = combine(temp[i + k], field[i] * kernel[k + radius]);
    }
    for (let z = radius; z < nz - radius; z++) for (let x = 0; x < nx; x++) {
      const i = z * nx + x;
      if (temp[i]) for (let k = -radius; k <= radius; k++)
        out[i + k * nx] = combine(out[i + k * nx], temp[i] * kernel[k + radius]);
    }
    return out;
  }
  // Extend the oldest local contact across its foot and into the space
  // around it. Taking the maximum keeps a grounded sole on the plate when
  // the growing footprint of a higher foot approaches it.
  const sole = Math.max(2, Math.ceil(Math.min(size.y, span) * .075 / cell));
  const skirt = Array.from({ length: 2 * radius + 1 }, (_, i) =>
    .5 + .5 * Math.cos(Math.PI * Math.max(0, Math.abs(i - radius) - sole) / (radius - sole)));
  // Follow the underside downhill to its first contact. The two sides of a
  // saddle keep their own contact history even after their puddles meet.
  const ages = coverage.slice();
  const occupied = Array.from(coverage.keys()).filter(i => coverage[i] > 0).sort((a, b) => coverage[b] - coverage[a]);
  for (const i of occupied) {
    let lower = i;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const j = i + dz * nx + dx;
      if (coverage[j] > coverage[lower]) lower = j;
    }
    ages[i] = ages[lower];
  }
  const contacts = filter(ages, skirt, Math.max);
  function sample(field: Float32Array, i: number, u: number, v: number) {
    return (1 - v) * ((1 - u) * field[i] + u * field[i + 1]) +
      v * ((1 - u) * field[i + nx] + u * field[i + nx + 1]);
  }
  function clearance(point: Vector3) {
    const x = (point.x - x0) / cell, z = (point.z - z0) / cell;
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || ix >= nx - 1 || iz < 0 || iz >= nz - 1) return drop;
    return drop * (1 - sample(contacts, iz * nx + ix, x - ix, z - iz));
  }
  if (!spread) return { clearance };
  // Gaussian smoothing gives a rotation-independent pressure field. Flow down
  // its gradient pushes material away from the nearest patch of softened wax.
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-.5 * ((i - radius) * cell / sigma) ** 2));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  const pressure = filter(coverage.map(depth => depth ** 3), kernel.map(weight => weight / total), (a, b) => a + b);
  const vx = new Float32Array(coverage.length), vz = new Float32Array(coverage.length);
  for (let z = 1; z < nz - 1; z++) for (let x = 1; x < nx - 1; x++) {
    const i = z * nx + x;
    const factor = sigma * sigma / (2 * cell * (pressure[i] + .006));
    const dx = factor * (pressure[i - 1] - pressure[i + 1]);
    const dz = factor * (pressure[i - nx] - pressure[i + nx]);
    const speed = Math.hypot(dx, dz) / (1.5 * sigma);
    const scale = speed > 1e-8 ? Math.tanh(speed) / speed : 1;
    vx[i] = dx * scale;
    vz[i] = dz * scale;
  }
  function flow(point: Vector3, elevation: number) {
    const time = 2.85 * spread * Math.sqrt(amount);
    // Small steps let neighbouring puddles slow as their rims approach.
    const steps = 20;
    for (let step = 0; step < steps; step++) {
      const x = (point.x - x0) / cell, z = (point.z - z0) / cell;
      const ix = Math.floor(x), iz = Math.floor(z);
      if (ix < 0 || ix >= nx - 1 || iz < 0 || iz >= nz - 1) break;
      const i = iz * nx + ix;
      const u = x - ix, v = z - iz;
      const contact = sample(contacts, i, u, v);
      if (contact <= 0) break;
      const depth = 1 - elevation / (.27 * drop * contact);
      if (depth <= 0) break;
      const dt = time / steps * Math.sqrt(contact) * depth * depth * (3 - 2 * depth);
      point.x += dt * sample(vx, i, u, v);
      point.z += dt * sample(vz, i, u, v);
    }
  }
  return { clearance, flow };
}
