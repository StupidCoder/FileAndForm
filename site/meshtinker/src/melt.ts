import { bounds, type MeshData } from './mesh';
import { defaultSubdivision, subdivide, subdivideAppearance } from './subdivision';
import { recalculateNormals } from './recalculate-normals';

export type MeltSettings = { amount: number; spread: number };
export const defaultMelt: MeltSettings = { amount: 0, spread: 65 };

// A rounded hinge with slope zero below the transition and one above it.
function softHinge(value: number, width: number) {
  if (value <= -width) return 0;
  if (value >= width) return value;
  return (value + width) ** 2 / (4 * width);
}

function refineLongFaces(input: MeshData, span: number) {
  let longestSquared = 0;
  const { indices, positions } = input;
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i] * 3, b = indices[i % 3 === 2 ? i - 2 : i + 1] * 3;
    longestSquared = Math.max(longestSquared, (positions[a] - positions[b]) ** 2 +
      (positions[a + 1] - positions[b + 1]) ** 2 + (positions[a + 2] - positions[b + 2]) ** 2);
  }
  let mesh = input;
  // Linear subdivision samples the deformation between corners, including on
  // a twelve-triangle cube. Bound the extra work on already detailed imports.
  for (let length = Math.sqrt(longestSquared); length > span / 10 && mesh.indices.length / 3 <= 16000; length /= 2) {
    const refined = subdivide(mesh, { ...defaultSubdivision, strength: 0 }, false).mesh;
    const appearance = mesh.appearance && subdivideAppearance(mesh.appearance, mesh.indices.length / 3);
    mesh = { ...refined, appearance };
  }
  return mesh;
}

export function meltSurface(input: MeshData, settings: MeltSettings): MeshData {
  const amount = Math.max(0, Math.min(1, settings.amount / 100));
  const spread = Math.max(0, Math.min(1, settings.spread / 100));
  if (!amount) return input;
  const { min, max } = bounds(input);
  const height = max.y - min.y;
  if (!(height > 0)) throw Error('Melt needs a model with some height.');
  const cx = (min.x + max.x) / 2, cz = (min.z + max.z) / 2;
  const width = Math.max(max.x - min.x, max.z - min.z, height * .05);
  const mesh = refineLongFaces(input, Math.max(height, width));
  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = mesh.positions[i] - cx, z = mesh.positions[i + 2] - cz;
    const h = (mesh.positions[i + 1] - min.y) / height;
    // The heat front rises from the floor. Above it the model settles almost
    // rigidly, while softened layers retain a small, positive thickness.
    const heat = 1.02 + .1 * Math.sin((4 * x + 2 * z) / width) + .07 * Math.sin((3 * z - 5 * x) / width);
    const front = amount * heat, blend = .18 * amount;
    const y = .14 * h + .86 * softHinge(h - front, blend);
    // Spread only the material near the floor. Broad lobes give the puddle an
    // uneven rim. Along each horizontal ray the radial map stays increasing.
    const angle = Math.atan2(z, x);
    const lobes = 1 + .21 * Math.sin(3 * angle + .6) + .13 * Math.sin(5 * angle - .9);
    const pool = 1 / (1 + (y / (.055 + .105 * amount)) ** 2);
    const scale = 1 + 2.25 * spread * amount * lobes * pool;
    positions[i] = cx + x * scale;
    positions[i + 1] = min.y + height * y;
    positions[i + 2] = cz + z * scale;
  }
  return recalculateNormals({ ...mesh, positions }, 65);
}
