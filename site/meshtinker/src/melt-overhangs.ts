import { Vector3 } from 'three';
import { bounds, type MeshData } from './mesh';
import { floodExterior, rasterizeCells } from './voxel';

// A softened overhang can settle into the air below it. Nearby solid columns
// carry some of its weight, so a supported shoulder bends gradually into a
// drooping hand. Integrating only exterior space also preserves enclosed voids.
export function overhangClearance(mesh: MeshData) {
  const box = bounds(mesh), size = box.getSize(new Vector3());
  if (!size.y) return () => 0;
  const cell = Math.max(size.x, size.z, size.y * .15) / 64;
  const dy = size.y / 48;
  const pitch = new Vector3(cell, dy, cell);
  const min = box.min.clone().addScaledVector(pitch, -2);
  const nx = Math.ceil(size.x / cell) + 4, nz = Math.ceil(size.z / cell) + 4, ny = 52;
  const cells = rasterizeCells(mesh, min, pitch, [nx, ny, nz]);
  floodExterior(cells, [nx, ny, nz]);
  const sigma = Math.max(1.25, Math.min(size.y, 64 * cell) * .075 / cell);
  const radius = Math.ceil(3 * sigma);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-.5 * ((i - radius) / sigma) ** 2));
  const sum = kernel.reduce((total, weight) => total + weight, 0);
  const blurred = new Float32Array(nx * nz);
  const layer = nx * nz;
  const air = new Float32Array(49 * layer);
  for (let y = 0; y < 48; y++) {
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      let support = 0;
      const row = (y + 2 + ny * z) * nx;
      for (let dx = Math.max(-x, -radius); dx <= Math.min(nx - 1 - x, radius); dx++) {
        if (cells[row + x + dx] !== 2) support += kernel[dx + radius];
      }
      blurred[z * nx + x] = support / sum;
    }
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      let support = 0;
      for (let dz = Math.max(-z, -radius); dz <= Math.min(nz - 1 - z, radius); dz++)
        support += blurred[(z + dz) * nx + x] * kernel[dz + radius];
      const free = Math.max(0, 1 - 1.8 * support / sum);
      const i = y * layer + z * nx + x;
      air[i + layer] = air[i] + dy * free * free;
    }
  }

  return (point: Vector3) => {
    const x = Math.max(0, Math.min(nx - 1.001, (point.x - min.x) / cell - .5));
    const z = Math.max(0, Math.min(nz - 1.001, (point.z - min.z) / cell - .5));
    const y = Math.max(0, Math.min(48, (point.y - box.min.y) / dy));
    const ix = Math.floor(x), iz = Math.floor(z), iy = Math.min(47, Math.floor(y));
    let distance = 0;
    for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
      const i = iy * layer + (iz + dz) * nx + ix + dx;
      const weight = (dx ? x - ix : 1 - x + ix) * (dz ? z - iz : 1 - z + iz);
      distance += weight * (air[i] + (y - iy) * (air[i + layer] - air[i]));
    }
    return distance;
  };
}
