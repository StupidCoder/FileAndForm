import type { MeshData } from './mesh';
import type { RepairMaterialSample, RepairTexture } from './repair-textures';
import { finishAtlas, layoutAtlas, renderBand, type AtlasBand } from './surface-atlas';

// Reconstructed triangles cross the original material boundaries. Bake those
// boundaries inside the triangles of unlit models, where base color is the
// complete surface appearance. Keep the original material charts on exact repairs.
export async function bakeRepairAtlas(source: MeshData, mesh: MeshData, samples: RepairMaterialSample[] | undefined,
    patches: RepairTexture[], material: number, progress?: (fraction: number) => void) {
  if (!source.appearance || !samples?.length || mesh.indices.length / 3 > 40_000) return;
  const used = new Set(source.appearance.materials);
  if ([...used].some(index => !samples[index]?.unlit || samples[index].transparent)) return;
  if (used.size === 1 && !samples[source.appearance.materials[0]].map) return;
  const layout = layoutAtlas(mesh);
  if (!layout) return;
  const { tiles, width, height } = layout;
  const band = { source, mesh: source === mesh ? source : { positions: mesh.positions, indices: mesh.indices }, samples, patches, tiles, width, firstRow: 0, rows: height };
  // Each helper has a private copy of the donor and its texture maps.
  const inputBytes = source.positions.byteLength + source.indices.byteLength + source.appearance.materials.byteLength +
    Object.values(source.appearance.attributes).reduce((sum, attr) => sum + attr.array.byteLength, 0) +
    mesh.positions.byteLength + mesh.indices.byteLength + samples.reduce((sum, sample) => sum + (sample.map?.pixels.byteLength ?? 0), 0) +
    patches.reduce((sum, patch) => sum + patch.pixels.byteLength, 0);
  const lanes = typeof Worker === 'undefined' ? 1 : Math.min(4, navigator.hardwareConcurrency || 1,
    1 + Math.floor(64 * 1024 ** 2 / Math.max(1, inputBytes)), Math.floor(width * height / 200_000));
  const bands: AtlasBand[] = [];
  let start = 0;
  for (let i = 1; i < tiles.length && bands.length + 1 < lanes; i++) {
    if (tiles[i].y === tiles[i - 1].y || tiles[i].y < height * (bands.length + 1) / lanes) continue;
    bands.push({ ...band, tiles: tiles.slice(start, i), firstRow: tiles[start].y, rows: tiles[i].y - tiles[start].y });
    start = i;
  }
  if (!bands.length) return finishAtlas(mesh, material, layout, renderBand(band, progress));
  bands.push({ ...band, tiles: tiles.slice(start), firstRow: tiles[start].y, rows: height - tiles[start].y });
  const workers: Worker[] = [];
  const fractions = bands.map(() => 0);
  let reported = 0;
  function report(lane: number, fraction: number) {
    fractions[lane] = fraction;
    reported = Math.max(reported, fractions.reduce((sum, value, i) => sum + value * bands[i].rows / height, 0));
    progress?.(reported);
  }
  try {
    const pixels = new Uint8ClampedArray(width * height * 4);
    await Promise.all(bands.map(async (part, lane) => {
      let result: Uint8ClampedArray;
      if (lane === bands.length - 1) {
        result = renderBand(part, value => report(lane, value));
      } else {
        const worker = new Worker(new URL('./atlas.worker.ts', import.meta.url), { type: 'module' });
        workers.push(worker);
        result = await new Promise<Uint8ClampedArray>((resolve, reject) => {
          worker.onmessage = ({ data }) => typeof data === 'number' ? report(lane, data) : resolve(data);
          worker.onerror = event => { event.preventDefault(); reject(event.error ?? Error(event.message)); };
          worker.onmessageerror = reject;
          worker.postMessage(part);
        });
      }
      pixels.set(result, part.firstRow * width * 4);
      report(lane, 1);
    }));
    return finishAtlas(mesh, material, layout, pixels);
  } catch {
    // Browsers can deny nested workers or run out of worker threads.
  } finally { workers.forEach(worker => worker.terminate()); }
  return finishAtlas(mesh, material, layout, renderBand(band, value => progress?.(Math.max(reported, value))));
}
