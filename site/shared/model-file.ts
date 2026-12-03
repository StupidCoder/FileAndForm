import { Mesh } from 'three';
import { disposeModel, readModel, type PreviewModel } from './model-preview';
import { PosedModel } from './posed-model';

export async function parseModelFile(file: File, materialFiles: File[] = [], signal = new AbortController().signal) {
  const model = await readModel(file, materialFiles, signal);
  const asset = posedModel(model, /\.glb$/i.test(file.name));
  try {
    signal.throwIfAborted();
    asset.sample();
    return asset;
  } catch (error) {
    asset.dispose();
    throw error;
  }
}

export function posedModel(model: PreviewModel, colors: boolean) {
  model.scene.traverse(node => {
    if (node instanceof Mesh && (node.geometry.hasAttribute('color') || Array.isArray(node.material))) colors = true;
  });
  return new PosedModel(model.scene, model.animations, colors, () => disposeModel(model));
}
