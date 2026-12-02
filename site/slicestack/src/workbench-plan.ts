import { Vector3 } from 'three';
import type { ModelAsset } from '../../shared/posed-model';
import { planLayers } from './geometry/layer-plan';
import { physicalModelMatrix } from './geometry/plywood';
import type { Point3, SliceResult, SliceSetup } from './geometry/types';

export type WorkbenchPlan = {
  count: number; stack: number; bottom: number; dimensions: Point3; footprint: [number, number, number, number]; estimated: boolean;
};

export function workbenchPlan(asset: ModelAsset, setup: SliceSetup, result?: SliceResult): WorkbenchPlan | undefined {
  if (result) {
    const { min, max } = result.bounds;
    return { count: result.layers.length, stack: result.plannedStackMm, bottom: result.layers[0].bottomMm,
      dimensions: result.modelSizeMm, footprint: [min[0], max[0], -max[1], -min[1]], estimated: false };
  }
  const matrix = physicalModelMatrix(asset.geometry, setup);
  const box = asset.geometry.boundingBox!.clone().applyMatrix4(matrix);
  const { min, max } = box;
  const size = box.getSize(new Vector3());
  try {
    const plan = planLayers(min.y, max.y, setup.thicknessMm);
    return { ...plan, footprint: [min.x, max.x, min.z, max.z], dimensions: [size.x, size.y, size.z], estimated: true };
  } catch {
    return undefined;
  }
}
