import * as THREE from 'three';
import { fetchSampleModel, type SampleModelId } from '../../../shared/sample-models';
import type { ModelAsset, PosedModel } from '../../../shared/posed-model';
import { loadModelSelection, type ModelFiles, type PreparedModel } from '../../../shared/model-selection';
import type { ModelSettings } from '../state/store';
import { parseModelFile } from '../../../shared/model-file';

/** Loaded source assets and their renderable copies. */
interface ImageAsset {
  image: HTMLImageElement;
  texture: THREE.Texture;
  file: File;
}

const images = new Map<string, ImageAsset>();
const models = new Map<string, { asset: PosedModel; file?: File; materialFiles?: File[]; prepared?: PreparedModel }>();
export const getPreparedModel = (ref: string | null) => ref ? models.get(ref)?.prepared : undefined;

export const getImageAsset = (ref: string | null) => ref ? images.get(ref) : undefined;
export const getModelInput = (ref: string | null) => ref ? models.get(ref) : undefined;
export const getSourceModel = (ref: string | null) => getModelInput(ref)?.asset;

export function registerPreparedModel(ref: string, prepared: PreparedModel) {
  removePreparedModel(ref);
  models.set(ref, { asset: prepared.model, ...prepared.files, prepared });
}

export function removePreparedModel(ref: string | null) {
  if (!ref || !models.has(ref)) return;
  models.get(ref)?.asset.dispose();
  models.delete(ref);
}

export async function restorePreparedModel(settings: ModelSettings, files?: ModelFiles) {
  const { selection: recipe, assetRef } = settings;
  if (!assetRef) return;
  if (!recipe) {
    if (files && !getModelInput(assetRef)) {
      const { file, materialFiles } = files;
      models.set(assetRef, { asset: await parseModelFile(file, materialFiles), ...files });
    }
    return;
  }
  const previous = getPreparedModel(assetRef);
  if (previous && JSON.stringify(previous.recipe) === JSON.stringify(recipe)) return;
  const source = recipe.source;
  const input = files ?? previous?.files;
  if (source.kind === 'file' && input?.file.name !== source.name) return;
  registerPreparedModel(assetRef, await loadModelSelection({ recipe, files: source.kind === 'file' ? input : undefined }));
}

export function setImageAsset(ref: string, image: HTMLImageElement, file: File) {
  images.get(ref)?.texture.dispose();
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  images.set(ref, { image, texture, file });
}

/** Register a parsed model only after it has a valid initial surface. */
export async function loadModelFile(file: File, materialFiles: File[] = [], signal?: AbortSignal) {
  const asset = await parseModelFile(file, materialFiles, signal);
  if (signal?.aborted) {
    asset.dispose();
    signal.throwIfAborted();
  }
  models.get(file.name)?.asset.dispose();
  models.set(file.name, { asset, file, materialFiles });
  return file.name;
}

// Legacy JSON used named built-in meshes. Resolve those names from the shared GLBs.
const legacyModels = new Map<SampleModelId, ModelAsset>();
const attempted = new Set<SampleModelId>();
let onAssetLoaded = () => {};
export function setAssetLoadedCallback(callback: () => void) { onAssetLoaded = callback; }

export function legacySampleModel(id: SampleModelId) {
  const asset = legacyModels.get(id);
  if (!asset && !attempted.has(id)) {
    attempted.add(id);
    void fetchSampleModel(id).then(file => parseModelFile(file))
      .then(asset => {
        const { geometry, radius } = asset.sample();
        legacyModels.set(id, { geometry: geometry.clone(), radius });
        asset.dispose();
        onAssetLoaded();
      })
      .catch(error => console.error(error));
  }
  return asset;
}
