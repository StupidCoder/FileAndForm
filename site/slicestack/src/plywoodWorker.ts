import { plywoodGeometry } from './geometry/plywood';
import type { SliceResult } from './geometry/types';
self.onmessage = ({ data }: MessageEvent<SliceResult>) => {
  try {
    const geometry = plywoodGeometry(data, true);
    const positions = geometry.getAttribute('position').array as Float32Array;
    const normals = geometry.getAttribute('normal').array as Float32Array;
    const pieceIds = geometry.getAttribute('slicePiece').array as Float32Array;
    const layerIds = geometry.getAttribute('sliceLayer').array as Float32Array;
    const steps = new Map(data.assembly?.steps.map(({ piece }, index) => [piece, index + 1]));
    const pieceSteps = data.layers.flatMap(layer => layer.pieces.map(piece => steps.get(piece.id) ?? 0));
    const stepIds = Uint16Array.from(pieceIds, index => pieceSteps[index]);
    self.postMessage({ positions, normals, pieceIds, layerIds, stepIds },
      { transfer: [positions.buffer, normals.buffer, pieceIds.buffer, layerIds.buffer, stepIds.buffer] });
    geometry.dispose();
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not build the plywood preview.' });
  }
};
