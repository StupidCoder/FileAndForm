import {Euler, Matrix4, Vector3} from 'three';
import {positionParent, type Part, type Piece, type Scene} from './model';

export const groundFrame = () => new Matrix4().makeRotationX(Math.PI / 2);

export function poseRotation(part: {pose: NonNullable<Part['pose']>; angle: number}) {
  const radians = Math.PI / 180;
  return new Matrix4().makeRotationFromEuler(new Euler(
    part.pose.tiltX * radians, part.pose.tiltY * radians, part.angle * radians, 'ZYX'
  ));
}

export function relativePose(piece: Piece, parent?: Piece): Pick<Part, 'pose' | 'u' | 'v' | 'angle'> {
  const local = (parent?.world ?? groundFrame()).clone().invert().multiply(piece.world);
  const position = new Vector3().setFromMatrixPosition(local);
  const angles = new Euler().setFromRotationMatrix(local, 'ZYX');
  const mm = (value: number) => Number(value.toFixed(8));
  const degrees = (angle: number) => mm(angle * 180 / Math.PI);
  return {
    u: mm(position.x), v: mm(position.y), angle: degrees(angles.z),
    pose: {z: mm(position.z), tiltX: degrees(angles.x), tiltY: degrees(angles.y)},
  };
}

export function canTransformFreely(part: Part) {
  return !part.layer && !part.glue && part.kind !== 'shelf' && part.protrusion === undefined;
}

export function freePosition(part: Part, scene: Scene) {
  const piece = scene.byId.get(part.id);
  if (!piece || part.pose) return part;
  // Upright mounted blanks use a different local origin. Preserve it when
  // switching to explicit coordinates so openings, bends and artwork stay put.
  const stockOffset = part.parent && !part.flat && part.kind === 'panel'
    ? {...(part.stockOffset ?? {x: 0, y: 0}), y: (part.stockOffset?.y ?? 0) - part.height / 2}
    : part.stockOffset;
  return {
    ...part,
    ...relativePose(piece, scene.byId.get(positionParent(part) ?? '')),
    stockOffset,
    bendPlacement: undefined,
  };
}
