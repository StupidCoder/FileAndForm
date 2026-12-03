import { Group, Mesh, MeshStandardMaterial } from 'three';
import { makePrimitive } from './procedural-model';
import { readModel, type PreviewModel } from './model-preview';
import { posedModel } from './model-file';
import { fetchSampleModel } from './sample-models';
import type { ModelFiles, ModelSelection, ModelSource } from './model-recipe';
export * from './model-recipe';
import { smoothModel } from './model-smoothing';
import type { ModelAsset, PosedModel } from './posed-model';

export interface PreparedModel extends ModelSelection {
  /** The receiver owns this model and releases it after replacing the selection. */
  model: PosedModel;
  asset: ModelAsset;
}

export async function readModelSource(source: ModelSource, files: ModelFiles | undefined, signal: AbortSignal): Promise<PreviewModel> {
  signal.throwIfAborted();
  if (source.kind === 'procedural') {
    const scene = new Group();
    scene.add(new Mesh(makePrimitive(source.id, source.parameters), new MeshStandardMaterial({ color: 0xa2b4b1 })));
    return { scene, scenes: [scene], animations: [] };
  }
  const file = source.kind === 'sample' ? files?.file ?? await fetchSampleModel(source.id, signal) : files?.file;
  if (!file) throw Error('Choose the original model file to restore this selection.');
  return readModel(file, files?.materialFiles ?? [], signal);
}

export function sourceUsesMaterials(source: ModelSource) {
  return source.kind === 'file' ? /\.glb$/i.test(source.name) : source.kind === 'sample';
}

export function prepareModel(selection: ModelSelection, model: PosedModel): PreparedModel {
  try {
    const { pose, smoothing } = selection.recipe;
    const sampled = model.sample(pose.index, pose.seconds);
    const asset = smoothing.enabled ? smoothModel(sampled, smoothing.segments, smoothing.strength) : sampled;
    return { ...selection, model, asset };
  } catch (error) {
    model.dispose();
    throw error;
  }
}

export async function loadModelSelection(selection: ModelSelection, signal = new AbortController().signal) {
  const raw = await readModelSource(selection.recipe.source, selection.files, signal);
  const model = posedModel(raw, sourceUsesMaterials(selection.recipe.source));
  if (signal.aborted) {
    model.dispose();
    signal.throwIfAborted();
  }
  return prepareModel(selection, model);
}
