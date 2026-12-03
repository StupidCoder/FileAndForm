import { makePrimitive, isPrimitive } from '../../../shared/procedural-model';
import { getPreparedModel, getSourceModel, legacySampleModel } from '../assets/assetStore';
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
  'selection' | 'smoothGeometry' | 'smoothingSegments' | 'smoothingStrength' | 'animationIndex' | 'animationTime' | 'source' | 'assetRef' | 'procTube' | 'procP' | 'procQ' | 'procSquash' | 'procBoxW' | 'procBoxD'
>;

/** Stable cache/dependency key for a model's geometry-affecting params. */
function sourceGeometryKey(m: GeoParams): string {
  if (m.selection) return `selected|${m.assetRef ?? ''}`;
  if (m.source === 'obj') return `obj|${m.assetRef ?? ''}|${m.animationIndex ?? -1}|${m.animationTime ?? 0}`;
  if (legacyIds.has(m.source)) return `bundled|${m.source}`;
  return `${m.source}|${m.procTube}|${m.procP}|${m.procQ}|${m.procSquash}|${m.procBoxW}|${m.procBoxD}`;
}

function buildProcedural(m: GeoParams): ModelAsset {
  const geometry = makePrimitive(isPrimitive(m.source) ? m.source : 'cube', m);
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
  if (m.selection) {
    const prepared = getPreparedModel(m.assetRef);
    return prepared && JSON.stringify(prepared.recipe) === JSON.stringify(m.selection) ? prepared.asset : undefined;
  }
  const asset = resolveSourceModel(m);
  return asset && m.smoothGeometry ? smoothModel(asset, m.smoothingSegments, m.smoothingStrength) : asset;
}
