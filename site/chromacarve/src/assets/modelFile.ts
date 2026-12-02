import { Mesh } from 'three';
import { disposeModel, readModel } from '../../../shared/model-preview';
import { PosedModel } from './posedModel';

export async function parseModelFile(file: File, materialFiles: File[] = [], signal = new AbortController().signal) {
  const model = await readModel(file, materialFiles, signal);
  let colors = /\.glb$/i.test(file.name);
  model.scene.traverse(node => {
    if (node instanceof Mesh && (node.geometry.hasAttribute('color') || Array.isArray(node.material))) colors = true;
  });
  const asset = new PosedModel(model.scene, model.animations, colors, () => disposeModel(model));
  try {
    signal.throwIfAborted();
    asset.sample();
    return asset;
  } catch (error) {
    asset.dispose();
    throw error;
  }
}
