import {Vector3} from 'three';
import {boolean, clipLines, offset} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import type {Piece, Project} from './model';
import type {Face} from './scoring';

export type FaceGlue = {source: string; sourceFace: Face; target: string; targetFace: Face};

export function canGlue(piece: Piece) {
  return (piece.part.kind === 'panel' || piece.part.kind === 'shelf') && !piece.part.bend;
}

const faceDepth = (piece: Piece, face: Face) => face === 1 ? -piece.part.thickness : 0;

export function glueContact(source: Piece, target: Piece, targetFace: Face) {
  if (source === target || !canGlue(source) || !canGlue(target)) return;
  const relative = target.world.clone().invert().multiply(source.world);
  const alignment = relative.elements[10];
  if (Math.hypot(relative.elements[2], relative.elements[6]) > 1e-6) return;
  // Facing surfaces have opposed outward normals.
  const sourceFace: Face = alignment > 0 ? (targetFace === 1 ? -1 : 1) : targetFace;
  const sourceZ = faceDepth(source, sourceFace);
  if (Math.abs(relative.elements[14] + alignment * sourceZ - faceDepth(target, targetFace)) > 0.01) return;
  const project = (paths: Paths) => paths.map(ring => ring.map(({X, Y}) => {
    const point = new Vector3(X, Y, sourceZ).applyMatrix4(relative);
    return {X: point.x, Y: point.y};
  }));
  if (!boolean(project(source.paths), target.paths, 'intersection').length) return;
  return {sourceFace, project};
}

export function validFaceGlues(project: Project) {
  if (project.faceGlues === undefined) return true;
  if (!Array.isArray(project.faceGlues) ||
    project.faceGlues.length > project.parts.length * (project.parts.length - 1)) return false;
  const panels = new Set(project.parts.filter(p => p?.kind === 'panel' || p?.kind === 'shelf').map(p => p.id));
  const pairs = new Set<string>();
  for (const glue of project.faceGlues) {
    if (!glue || glue.source === glue.target || !panels.has(glue.source) || !panels.has(glue.target) ||
      ![1, -1].includes(glue.sourceFace) || ![1, -1].includes(glue.targetFace)) return false;
    // A linked part can have both an inherited joint and a local attachment.
    const pair = JSON.stringify([glue.source, glue.target]);
    if (pairs.has(pair)) return false;
    pairs.add(pair);
  }
  return true;
}

export function glueScore(source: Piece, target: Piece, glue: FaceGlue) {
  const contact = glueContact(source, target, glue.targetFace);
  if (!contact || contact.sourceFace !== glue.sourceFace) return;
  const outlines = contact.project(source.designPaths).map(ring => [...ring, ring[0]]);
  return clipLines(outlines, offset(target.paths, -0.01));
}
