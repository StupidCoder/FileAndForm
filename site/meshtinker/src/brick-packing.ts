import { brickConnects, taperPosition } from './brick-connections';
import type { Brick, BrickShape, BrickTurn } from './brickify';

export const emptyBrickCell = -1;
export const interiorBrickCell = -2;
const footprints: ReadonlyArray<readonly [number, number]> = [[4, 2], [3, 2], [2, 2], [4, 1], [3, 1], [2, 1], [1, 1]];
const turns = [0, 1, 2, 3] as const;
const shapes: BrickShape[] = ['slope', 'inverted'];
type Layer = { bricks: Brick[]; top: Int32Array; bottom: Int32Array; fit: number };
type SlopeFit = (x: number, y: number, z: number, shape: BrickShape, turn: BrickTurn) => number;

export function packBricks(cells: Int32Array, [nx, ny, nz]: [number, number, number], fillColor: number, slopeFit?: SlopeFit) {
  const layers: Layer[] = [];
  const slab = nx * ny;
  const size = nx * nz;
  const cachedFit = slopeFit && new Float32Array(size * ny * 8).fill(NaN);

  // First build up with known supports. Then try complete layer alternatives
  // with both adjacent layers present, so an upper joint can win on its own.
  for (let y = 0; y < ny; y++) layers.push(bestLayer(y));
  for (let y = ny - 1; y >= 0; y--) layers[y] = bestLayer(y, layers[y]);
  return layers.flatMap(layer => layer.bricks);

  function bestLayer(y: number, existing?: Layer) {
    const below = layers[y - 1], above = layers[y + 1];
    let best = existing;
    let score = best ? layerScore(best) : -Infinity;
    for (const scan of [0, 1, 2, 3]) {
      const candidate = makeLayer(y, scan, below, above);
      const next = layerScore(candidate);
      if (next > score + 1e-8) { best = candidate; score = next; }
    }
    return best!;

    function layerScore(layer: Layer) {
      return layer.fit * 2 - layer.bricks.length * .65 +
        (below ? jointScore(below.top, layer.bottom, below.bricks.length, layer.bricks.length) : 0) +
        (above ? jointScore(layer.top, above.bottom, layer.bricks.length, above.bricks.length) : 0);
    }
  }

  function makeLayer(y: number, scan: number, below?: Layer, above?: Layer): Layer {
    const bricks: Brick[] = [];
    const used = new Uint8Array(size);
    const top = new Int32Array(size).fill(-1);
    const bottom = new Int32Array(size).fill(-1);
    const reverseX = !!((scan & 1) ^ (y % 2));
    const reverseZ = !!((scan >> 1) ^ (y % 2));
    const acrossZ = !!((scan & 1) ^ (y % 2));
    let fit = 0;

    function tileColor(x: number, z: number) { return cells[x + y * nx + z * slab]; }

    function candidate(brick: Brick, best: number, shapeFit = 0) {
      if (brick.x < 0 || brick.z < 0 || brick.x + brick.width > nx || brick.z + brick.depth > nz) return;
      let color = interiorBrickCell, occupied = 0, contacts = 0, canConnectAbove = false;
      const lower = new Set<number>(), upper = new Set<number>();
      for (let z = 0; z < brick.depth; z++) for (let x = 0; x < brick.width; x++) {
        const at = brick.x + x + (brick.z + z) * nx;
        if (used[at]) return;
        const value = tileColor(brick.x + x, brick.z + z);
        if (value === emptyBrickCell) {
          if (!brick.shape || taperPosition(brick.turn ?? 0, x + .5, z + .5) < 1) return;
        } else occupied++;
        if (value >= 0) {
          if (color >= 0 && value !== color) return;
          color = value;
        }
        const neighborBelow = below?.top[at] ?? -1, neighborAbove = above?.bottom[at] ?? -1;
        if (neighborBelow >= 0 && brickConnects(brick, x, z, 'bottom')) { contacts++; lower.add(neighborBelow); }
        if (neighborAbove >= 0 && brickConnects(brick, x, z, 'top')) { contacts++; upper.add(neighborAbove); }
        if (brick.shape && !above && y + 1 < ny && brickConnects(brick, x, z, 'top') &&
            cells[brick.x + x + (y + 1) * nx + (brick.z + z) * slab] !== emptyBrickCell) canConnectAbove = true;
      }
      if (brick.shape && y > 0 && !contacts && !canConnectAbove) return;
      const bridges = Math.max(0, lower.size - 1) + Math.max(0, upper.size - 1);
      const score = occupied * .75 + shapeFit * 6 + contacts * .12 + bridges * .8;
      if (score <= best + 1e-8) return;
      brick.color = color === interiorBrickCell ? fillColor : color;
      return { brick, score, shapeFit };
    }

    for (let row = 0; row < nz; row++) for (let column = 0; column < nx; column++) {
      const x = reverseX ? nx - 1 - column : column, z = reverseZ ? nz - 1 - row : row;
      if (used[x + z * nx] || tileColor(x, z) === emptyBrickCell) continue;
      let choice: ReturnType<typeof candidate>;
      for (const [major, minor] of footprints) {
        const orientations = acrossZ ? [[minor, major], [major, minor]] : [[major, minor], [minor, major]];
        for (const [width, depth] of major === minor ? orientations.slice(0, 1) : orientations) {
          const left = reverseX ? x - width + 1 : x, back = reverseZ ? z - depth + 1 : z;
          choice = candidate({ x: left, y, z: back, width, depth, color: fillColor }, choice?.score ?? -Infinity) ?? choice;
        }
      }
      if (slopeFit && cachedFit) for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
        const left = x - dx, back = z - dz;
        if (left < 0 || back < 0 || left + 2 > nx || back + 2 > nz) continue;
        if (used[left + back * nx] || used[left + 1 + back * nx] ||
            used[left + (back + 1) * nx] || used[left + 1 + (back + 1) * nx]) continue;
        for (const shape of shapes) for (const turn of turns) {
          const index = (left + back * nx + y * size) * 8 + (shape === 'slope' ? 0 : 4) + turn;
          if (Number.isNaN(cachedFit[index])) cachedFit[index] = slopeFit(left, y, back, shape, turn);
          const gain = cachedFit[index];
          if (gain < .4) continue;
          choice = candidate({ x: left, y, z: back, width: 2, depth: 2, color: fillColor, shape, turn },
            choice?.score ?? -Infinity, gain) ?? choice;
        }
      }
      if (!choice) continue;
      const { brick, shapeFit } = choice;
      for (let dz = 0; dz < brick.depth; dz++) for (let dx = 0; dx < brick.width; dx++) {
        const at = brick.x + dx + (brick.z + dz) * nx;
        used[at] = 1;
        if (brickConnects(brick, dx, dz, 'top')) top[at] = bricks.length;
        if (brickConnects(brick, dx, dz, 'bottom')) bottom[at] = bricks.length;
      }
      fit += shapeFit;
      bricks.push(brick);
    }
    return { bricks, fit, top, bottom };
  }

  function jointScore(lower: Int32Array, upper: Int32Array, lowerCount: number, upperCount: number) {
    const lowerLinks: (Set<number> | undefined)[] = new Array(lowerCount);
    const upperLinks: (Set<number> | undefined)[] = new Array(upperCount);
    let quality = 0;
    for (let i = 0; i < size; i++) {
      const a = lower[i], b = upper[i];
      if (a < 0 || b < 0) continue;
      (lowerLinks[a] ??= new Set()).add(b);
      (upperLinks[b] ??= new Set()).add(a);
      quality += .12;
      if (i % nx + 1 < nx) scoreSeam(i + 1);
      if (i + nx < size) scoreSeam(i + nx);
      function scoreSeam(next: number) {
        if (lower[next] >= 0 && upper[next] >= 0 && lower[next] !== a && upper[next] !== b) quality -= .1;
      }
    }
    for (const links of lowerLinks) if (links) quality += .18 + (links.size - 1) * .8;
    for (const links of upperLinks) if (links) quality += .18 + (links.size - 1) * .8;
    return quality;
  }
}
