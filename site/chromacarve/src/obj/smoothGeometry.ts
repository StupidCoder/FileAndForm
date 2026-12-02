import type { BufferGeometry } from 'three';
import { smoothGeometry, smoothingSegments as segmentLimit } from '../../../shared/smooth-geometry';
import type { ModelAsset } from '../assets/assetStore';

export { smoothGeometry, MAX_SMOOTH_TRIANGLES } from '../../../shared/smooth-geometry';

export function smoothingSegments(geometry: BufferGeometry, requested = 4) {
  return segmentLimit((geometry.index?.count ?? geometry.getAttribute('position').count) / 3, requested);
}

// Cache one smoothing variant per posed geometry. Animation replacement disposes
// the base geometry, which also releases its subdivision and GPU buffers.
const cache = new WeakMap<BufferGeometry, { key: string; asset: ModelAsset }>();
export function smoothModel(asset: ModelAsset, segments = 4, strength = 1): ModelAsset {
  if (strength <= 0 || smoothingSegments(asset.geometry, segments) === 1) return asset;
  const key = `${segments}:${strength}`;
  const existing = cache.get(asset.geometry);
  if (existing?.key === key) return existing.asset;
  const geometry = smoothGeometry(asset.geometry, segments, strength);
  const result = { ...asset, geometry, radius: geometry.boundingSphere?.radius ?? asset.radius };
  existing?.asset.geometry.dispose();
  if (!existing) asset.geometry.addEventListener('dispose', () => {
    cache.get(asset.geometry)?.asset.geometry.dispose();
    cache.delete(asset.geometry);
  });
  cache.set(asset.geometry, { key, asset: result });
  return result;
}
