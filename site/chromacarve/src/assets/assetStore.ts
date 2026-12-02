import * as THREE from 'three';
import { fetchSampleModel, type SampleModelId } from '../../../shared/sample-models';
import type { PosedModel } from './posedModel';
import { parseModelFile } from './modelFile';

/** JSON references loaded images and models by filename. The binary assets stay in memory. */
interface ImageAsset {
  image: HTMLImageElement;
  texture: THREE.Texture;
}

export interface ModelAsset {
  geometry: THREE.BufferGeometry;
  radius: number;
  materials?: THREE.MeshBasicMaterial[];
  studioMaterials?: (THREE.MeshBasicMaterial | THREE.MeshStandardMaterial)[];
}

const images = new Map<string, ImageAsset>();
const models = new Map<string, { asset: PosedModel; file: File; materialFiles: File[] }>();

export const getImageAsset = (ref: string | null) => ref ? images.get(ref) : undefined;
export const getModelInput = (ref: string | null) => ref ? models.get(ref) : undefined;
export const getSourceModel = (ref: string | null) => getModelInput(ref)?.asset;

export function setImageAsset(ref: string, image: HTMLImageElement) {
  images.get(ref)?.texture.dispose();
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  images.set(ref, { image, texture });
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
