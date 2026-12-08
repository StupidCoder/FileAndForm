import {facePaths} from './bends';
import {bounds} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {newProject, type InlayProject} from '../../inlayfit/src/model';
import type {Scene} from './model';

export type PanelSide = 'front' | 'back';

export function boardOutline(paths: Paths, side: PanelSide): Paths {
  const b = bounds(paths);
  return paths.map((ring) => {
    const points = ring.map((p) => ({X: side === 'front' ? p.X - b.x : b.w - (p.X - b.x), Y: p.Y - b.y}));
    return side === 'back' ? points.reverse() : points;
  });
}
export function faceDesign(piece: Scene['pieces'][number], side: PanelSide): InlayProject {
  const paths = facePaths(piece.veneerPaths, piece.part.bend, piece.part.thickness, side === 'front', piece.wrapCorrection?.[side]);
  const b = bounds(paths);
  const old = piece.part.inlays?.[side];
  const design = old ?? newProject();
  const panelOutline = boardOutline(paths, side);
  return {
    ...design,
    name: old?.name ?? piece.part.name.slice(0, 80),
    panelOutline,
    base: {...design.base, width: b.w, height: b.h},
  };
}
