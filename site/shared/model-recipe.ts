import { isPrimitive, primitiveModels, type Primitive, type PrimitiveParameters } from './procedural-model';
import { isProceduralSolid, proceduralControls } from './procedural-controls';
import type { GeometrySmoothing } from './model-preview';
import { sampleModels, type SampleModelId } from './sample-models';

export type ModelSource =
  | { kind: 'file'; name: string }
  | { kind: 'sample'; id: SampleModelId }
  | { kind: 'procedural'; id: Primitive; parameters: PrimitiveParameters };

export type ModelQuaternion = [number, number, number, number];
export interface ModelRecipe {
  source: ModelSource;
  pose: { index: number; seconds: number };
  smoothing: GeometrySmoothing;
  orientation: ModelQuaternion;
}

export interface ModelFiles {
  file: File;
  materialFiles?: File[];
}
export interface ModelSelection {
  recipe: ModelRecipe;
  files?: ModelFiles;
}
export const defaultSmoothing: GeometrySmoothing = { enabled: false, segments: 4, strength: 1 };
export const defaultPose = { index: -1, seconds: 0 };

export function modelSourceName(source: ModelSource, t: (key: string) => string) {
  if (source.kind === 'file') return source.name;
  if (source.kind === 'sample') return t(sampleModels.find(sample => sample.id === source.id)?.label ?? 'Model');
  return t(primitiveModels.find(model => model.id === source.id)?.label ?? 'Model');
}

export function validModelRecipe(value: ModelRecipe | undefined): value is ModelRecipe {
  const src = value?.source;
  if (!src || !Array.isArray(value.orientation) || value.orientation.length !== 4 ||
      !value.orientation.every(Number.isFinite) || Math.hypot(...value.orientation) < .001 ||
      !value.pose || !Number.isInteger(value.pose.index) || value.pose.index < -1 ||
      !Number.isFinite(value.pose.seconds) || value.pose.seconds < 0 ||
      !value.smoothing || typeof value.smoothing.enabled !== 'boolean' || ![2, 4, 8].includes(value.smoothing.segments) ||
      !Number.isFinite(value.smoothing.strength) || value.smoothing.strength < 0 || value.smoothing.strength > 1) return false;
  switch (src.kind) {
    case 'file': return typeof src.name === 'string' && src.name.length <= 255 && /\.(glb|obj|stl)$/i.test(src.name);
    case 'sample': return sampleModels.some(sample => sample.id === src.id);
    case 'procedural': return isPrimitive(src.id) && !!src.parameters &&
      ['procTube', 'procP', 'procQ', 'procSquash', 'procBoxW', 'procBoxD'].every(key =>
        Number.isFinite(src.parameters[key as keyof PrimitiveParameters])) &&
      (!isProceduralSolid(src.id) || proceduralControls[src.id].every(({ key }) =>
        src.parameters[key] === undefined || Number.isFinite(src.parameters[key])));
    default: return false;
  }
}

