import * as THREE from 'three';
import { getSourceModel, legacySampleModel } from '../assets/assetStore';
import type { ModelAsset } from '../../../shared/posed-model';
import type { ModelSettings } from '../state/store';
import { smoothModel } from '../../../shared/model-smoothing';
import { sampleModels, type SampleModelId } from '../../../shared/sample-models';

const legacyIds = new Map(sampleModels.map(({ id }) => [id.replaceAll('-', '_'), id]));

/** Procedural primitives are built on demand and cached by their parameters. */
const cache = new Map<string, ModelAsset>();
const MAX_CACHE = 16;

/** Only the fields that affect the resolved geometry. */
type GeoParams = Pick<
  ModelSettings,
  'smoothGeometry' | 'smoothingSegments' | 'smoothingStrength' | 'animationIndex' | 'animationTime' | 'source' | 'assetRef' | 'procTube' | 'procP' | 'procQ' | 'procSquash' | 'procBoxW' | 'procBoxD'
>;

const clampNum = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Stable cache/dependency key for a model's geometry-affecting params. */
function sourceGeometryKey(m: GeoParams): string {
  if (m.source === 'obj') return `obj|${m.assetRef ?? ''}|${m.animationIndex ?? -1}|${m.animationTime ?? 0}`;
  if (legacyIds.has(m.source)) return `bundled|${m.source}`;
  return `${m.source}|${m.procTube}|${m.procP}|${m.procQ}|${m.procSquash}|${m.procBoxW}|${m.procBoxD}`;
}

function buildProcedural(m: GeoParams): ModelAsset {
  // Sanitize params so a stray value can never produce NaN vertices.
  const tube = clampNum(m.procTube, 0.01, 0.49, 0.18);
  const p = Math.round(clampNum(m.procP, 1, 32, 2));
  const q = Math.round(clampNum(m.procQ, 1, 32, 3));
  const squash = clampNum(m.procSquash, 0.1, 5, 1);
  const boxW = clampNum(m.procBoxW, 0.1, 5, 1);
  const boxD = clampNum(m.procBoxD, 0.1, 5, 1);

  let geometry: THREE.BufferGeometry;
  if (m.source === 'sphere') {
    geometry = new THREE.SphereGeometry(0.5, 64, 48);
    geometry.scale(1, squash, 1); // squash the footprint -> oblate/prolate ellipsoid
  } else if (m.source === 'torus') {
    geometry = new THREE.TorusGeometry(0.5, tube, 32, 96);
  } else if (m.source === 'torusknot') {
    geometry = new THREE.TorusKnotGeometry(0.36, tube, 220, 32, p, q);
  } else {
    geometry = new THREE.BoxGeometry(boxW, 1, boxD);
  }
  geometry.computeBoundingSphere();
  return { geometry, radius: geometry.boundingSphere?.radius ?? 1 };
}

/** Resolve a model's geometry: the loaded OBJ, or a procedural primitive. */
function resolveSourceModel(m: GeoParams): ModelAsset | undefined {
  if (m.source === 'obj') return getSourceModel(m.assetRef)?.sample(m.animationIndex, m.animationTime);
  const bundled: SampleModelId | undefined = legacyIds.get(m.source);
  if (bundled) return legacySampleModel(bundled);

  const key = sourceGeometryKey(m);
  const existing = cache.get(key);
  if (existing) {
    cache.delete(key); // LRU bump
    cache.set(key, existing);
    return existing;
  }
  const asset = buildProcedural(m);
  cache.set(key, asset);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value as string;
    cache.get(oldest)?.geometry.dispose();
    cache.delete(oldest);
  }
  return asset;
}

/** Includes subdivision settings so the gizmo and relief worker invalidate together. */
export function geometryKey(m: GeoParams): string {
  return sourceGeometryKey(m) + (m.smoothGeometry
    ? `|smooth:${m.smoothingSegments ?? 4}:${m.smoothingStrength ?? 1}` : '');
}

export function resolveModel(m: GeoParams): ModelAsset | undefined {
  const asset = resolveSourceModel(m);
  return asset && m.smoothGeometry ? smoothModel(asset, m.smoothingSegments, m.smoothingStrength) : asset;
}
