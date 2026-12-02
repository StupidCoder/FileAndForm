import { MAX_SLICE_LAYERS } from './limits';

/** Center full-thickness slabs around the model; sample offset never moves slabs. */
export function planLayers(min: number, max: number, thickness: number, offset = 0) {
  if (![min, max, thickness, offset].every(Number.isFinite) || max <= min || thickness <= 0 || Math.abs(offset) > thickness / 2) {
    throw new Error('Layer dimensions and sampling offset are invalid.');
  }
  // Absorb floating-point roundoff at exact multiples, not a physical fraction of a layer.
  const count = Math.max(1, Math.ceil((max - min) / thickness - 1e-10));
  if (count > MAX_SLICE_LAYERS) throw new Error(`This setup needs ${count.toLocaleString()} layers. Increase plywood thickness or reduce the model size (limit ${MAX_SLICE_LAYERS}).`);
  const stack = count * thickness;
  const bottom = (min + max - stack) / 2;
  return { count, stack, bottom, firstSample: bottom + thickness / 2 + offset };
}
