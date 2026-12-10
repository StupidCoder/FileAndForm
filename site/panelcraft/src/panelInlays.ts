import {facePaths} from './bends';
import {bounds} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {newProject, type InlayProject} from '../../inlayfit/src/model';
import type {Piece, Scene} from './model';

export type PanelSide = 'front' | 'back';

export function boardOutline(paths: Paths, side: PanelSide): Paths {
  const b = bounds(paths);
  return paths.map((ring) => {
    const points = ring.map((p) => ({X: side === 'front' ? p.X - b.x : b.w - (p.X - b.x), Y: p.Y - b.y}));
    return side === 'back' ? points.reverse() : points;
  });
}
export function panelFacePaths(piece: Piece, side: PanelSide) {
  return piece.exposedFaces?.[side] ?? piece.veneerPaths;
}

function developedFace(piece: Piece, side: PanelSide, paths: Paths) {
  return facePaths(paths, piece.part.bend, piece.part.thickness, side === 'front', piece.wrapCorrection?.[side]);
}

export function faceOrigin(paths: Paths, side: PanelSide) {
  const {x, y, w} = bounds(paths);
  return {x: side === 'front' ? x : -x - w, y};
}

export function faceDesignOffset(piece: Piece, side: PanelSide, paths: Paths) {
  if (!piece.exposedFaces) return {x: 0, y: 0};
  const current = faceOrigin(paths, side);
  const old = piece.part.inlayOrigins?.[side] ?? faceOrigin(developedFace(piece, side, piece.veneerPaths), side);
  return {x: old.x - current.x, y: old.y - current.y};
}

export function moveInlayRegions(design: InlayProject, offset: {x: number; y: number}): InlayProject {
  if (!offset.x && !offset.y) return design;
  return {...design, regions: design.regions.map(region => ({
    ...region, shape: {...region.shape, x: region.shape.x + offset.x, y: region.shape.y + offset.y},
  }))};
}

export function faceDesign(piece: Scene['pieces'][number], side: PanelSide): InlayProject {
  const paths = developedFace(piece, side, panelFacePaths(piece, side));
  const b = bounds(paths);
  const old = piece.part.inlays?.[side];
  const design = old ? moveInlayRegions(old, faceDesignOffset(piece, side, paths)) : newProject();
  return {
    ...design,
    name: old?.name ?? piece.part.name.slice(0, 80),
    panelOutline: boardOutline(paths, side),
    base: {...design.base, width: b.w, height: b.h},
  };
}

export function exposedFaceOrigin(piece: Piece, side: PanelSide) {
  if (piece.exposedFaces && panelFacePaths(piece, side).length)
    return faceOrigin(developedFace(piece, side, panelFacePaths(piece, side)), side);
}
