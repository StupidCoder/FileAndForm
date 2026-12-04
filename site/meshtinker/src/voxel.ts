import { Box3, Triangle, Vector3 } from 'three';
import type { Box, Vec3 } from 'manifold-3d';
import { bounds, type MeshData } from './mesh';

export function voxelField(mesh: MeshData, detail: number, shell: boolean, smooth = false) {
  const box = bounds(mesh);
  const size = box.getSize(new Vector3());
  const unit = Math.max(size.x, size.y, size.z) / detail;
  const min = box.min.clone().addScalar(-3 * unit);
  const [nx, ny, nz] = size.toArray().map(length => Math.ceil(length / unit) + 7);
  const dimensions: [number, number, number] = [nx, ny, nz];
  const cells = rasterizeCells(mesh, min, new Vector3(unit, unit, unit), dimensions);
  if (!shell) {
    floodExterior(cells, dimensions);
    // A fully open surface needs explicit permission to add a printable shell.
    if (!cells.includes(0)) return undefined;
  }
  const slab = nx * ny;
  const density = smooth ? smoothDensity(cells, [nx, ny, nz], shell) : undefined;

  function sample(x: number, y: number, z: number) {
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return 0;
    const index = x + y * nx + z * slab;
    return density ? density[index] : occupied(cells[index], shell);
  }

  function sdf(point: Vec3) {
    const x = (point[0] - min.x) / unit - .5;
    const y = (point[1] - min.y) / unit - .5;
    const z = (point[2] - min.z) / unit - .5;
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    let density = 0;
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++)
      density += sample(ix + dx, iy + dy, iz + dz) * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    return density - .41;
  }

  const fieldBounds: Box = { min: min.toArray(), max: min.clone().add(new Vector3(nx, ny, nz).multiplyScalar(unit)).toArray() };
  return { sdf, bounds: fieldBounds, unit };
}

// Each cell is tagged as surface (1), exterior (2 after flooding), or interior (0).
export function rasterizeCells(mesh: MeshData, min: Vector3, pitch: Vector3, [nx, ny, nz]: [number, number, number]) {
  const slab = nx * ny;
  const cells = new Uint8Array(slab * nz);
  const triangle = new Triangle();
  const cell = new Box3();
  const inversePitch = new Vector3(1, 1, 1).divide(pitch);
  const vertex = (target: Vector3, index: number) => target.fromArray(mesh.positions, index * 3).sub(min).multiply(inversePitch);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    vertex(triangle.a, mesh.indices[i]);
    vertex(triangle.b, mesh.indices[i + 1]);
    vertex(triangle.c, mesh.indices[i + 2]);
    rasterize(triangle);
  }

  function rasterize(face: Triangle) {
    const { a, b, c } = face;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), x1 = Math.min(nx - 1, Math.floor(Math.max(a.x, b.x, c.x)));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), y1 = Math.min(ny - 1, Math.floor(Math.max(a.y, b.y, c.y)));
    const z0 = Math.max(0, Math.floor(Math.min(a.z, b.z, c.z))), z1 = Math.min(nz - 1, Math.floor(Math.max(a.z, b.z, c.z)));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 1024) {
      // Split large oblique triangles so their bounding boxes stay close to the surface.
      const ab = a.clone().lerp(b, .5), bc = b.clone().lerp(c, .5), ca = c.clone().lerp(a, .5);
      rasterize(new Triangle(a, ab, ca));
      rasterize(new Triangle(ab, b, bc));
      rasterize(new Triangle(ca, bc, c));
      rasterize(new Triangle(ab, bc, ca));
      return;
    }
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const index = x + y * nx + z * slab;
      if (cells[index]) continue;
      cell.min.set(x, y, z);
      cell.max.copy(cell.min).addScalar(1);
      if (cell.intersectsTriangle(face)) cells[index] = 1;
    }
  }

  return cells;
}

export function floodExterior(cells: Uint8Array, [nx, ny, nz]: [number, number, number]) {
  const slab = nx * ny;
  const queue = new Int32Array(cells.length);
  let read = 0, write = 1;
  cells[0] = 2;
  const push = (index: number) => {
    if (cells[index] !== 0) return;
    cells[index] = 2;
    queue[write++] = index;
  };
  while (read < write) {
    const index = queue[read++];
    const z = Math.floor(index / slab), y = Math.floor(index / nx) % ny, x = index % nx;
    if (x > 0) push(index - 1);
    if (x < nx - 1) push(index + 1);
    if (y > 0) push(index - nx);
    if (y < ny - 1) push(index + nx);
    if (z > 0) push(index - slab);
    if (z < nz - 1) push(index + slab);
  }
}

function occupied(cell: number, shell: boolean) {
  return shell ? Number(cell === 1) : Number(cell !== 2);
}

function smoothDensity(cells: Uint8Array, [nx, ny, nz]: [number, number, number], shell: boolean) {
  let input = Float32Array.from(cells, cell => occupied(cell, shell));
  let output = new Float32Array(cells.length);
  const slab = nx * ny;
  for (const stride of [1, nx, slab]) {
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const index = x + y * nx + z * slab;
      output[index] = (input[index - stride] + 2 * input[index] + input[index + stride]) / 4;
    }
    [input, output] = [output, input];
  }
  return input;
}
