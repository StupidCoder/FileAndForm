import {Vector3} from 'three';
import {mountingContact} from './joinery';
import type {Piece, Scene} from './model';
import type {PanelSide} from './panelInlays';

// Front is the -Z surface in the same panel coordinates used by veneerGeometry.
export function faceNormal(piece: Piece, side: PanelSide) {
  return new Vector3(0, 0, side === 'front' ? -1 : 1).transformDirection(piece.world);
}

export function outwardFace(piece: Piece, scene: Scene): PanelSide | undefined {
  const p = piece.part;
  const support = scene.supportFor(p);
  if (!support || p.kind !== 'panel' || p.flat || p.layer) return;
  const relative = piece.world.clone().invert().multiply(support.world);
  let min = Infinity,
    max = -Infinity;
  for (const ring of support.designPaths) {
    for (const {X, Y} of ring) {
      const z = relative.elements[2] * X + relative.elements[6] * Y + relative.elements[14];
      min = Math.min(min, z);
      max = Math.max(max, z);
    }
  }
  // Infer inward/outward only on a supporting perimeter, with material on
  // one side and a genuine mounting contact. Interior dividers use directions.
  const side =
    Math.abs(min + p.thickness) < 0.02 && max > 0.02
      ? 'front'
      : Math.abs(max) < 0.02 && min < -p.thickness - 0.02
        ? 'back'
        : undefined;
  if (side && mountingContact(piece, support, 0, relative.invert()).available.length) return side;
}
export function faceDirections(piece: Piece, side: PanelSide) {
  const {x, y, z} = faceNormal(piece, side);
  const cutoff = 0.6 * Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  return [
    ...(Math.abs(y) >= cutoff ? [y > 0 ? 'Up' : 'Down'] : []),
    ...(Math.abs(x) >= cutoff ? [x > 0 ? 'Right' : 'Left'] : []),
    ...(Math.abs(z) >= cutoff ? [z > 0 ? 'Forward' : 'Rearward'] : []),
  ];
}
