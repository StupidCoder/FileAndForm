import {Vector3} from 'three';
import {boolean, bounds, components, offset} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {bendSolids} from './bends';
import {solidFootprint, solidSection} from './interference';
import type {Piece, Project} from './model';
import type {PanelSide} from './panelInlays';

export const veneerSides = ['front', 'back'] as const;

export type VeneerCover = {panel: string; source: string; opening: number; side: PanelSide};
export type VeneerOpening = {
  source: string;
  index: number;
  paths: Paths;
  faces: Partial<Record<PanelSide, {paths: Paths; covered: boolean; protrudes: boolean}>>;
};
export type PlaceholderCutter = {source: Piece; solids: Piece[]; clearance: number};

export function validVeneerCovers(project: Project) {
  const covers = project.veneerCovers;
  if (covers === undefined) return true;
  if (!Array.isArray(covers) || covers.length > 20000) return false;
  const kinds = new Map(project.parts.filter(p => p?.id).map(p => [p.id, p.kind]));
  const keys = new Set<string>();
  for (const cover of covers) {
    if (!cover || !['panel', 'shelf'].includes(kinds.get(cover.panel) ?? '') ||
      !['box', 'cylinder'].includes(kinds.get(cover.source) ?? '') ||
      !Number.isInteger(cover.opening) || cover.opening < 0 || cover.opening >= 20000 ||
      !veneerSides.includes(cover.side)) return false;
    const key = JSON.stringify([cover.panel, cover.source, cover.opening, cover.side]);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

export function placeholderOpenings(panel: Piece, cutters: PlaceholderCutter[]): VeneerOpening[] {
  const strips = bendSolids(panel).map(strip => ({strip, inverse: strip.world.clone().invert()}));
  return cutters.flatMap(cutter => {
    const paths = boolean(strips.flatMap(({strip, inverse}) => {
      const projected = boolean(cutter.solids.flatMap(solid =>
        solid.paths.length ? solidFootprint(solid, strip, inverse) : []));
      if (!boolean(projected, strip.paths, 'intersection').length) return [];
      // Leave a small margin for polygon rounding even at zero user clearance.
      const cut = offset(projected, cutter.clearance + 0.01, 'miter');
      return panel.part.bend ? boolean(cut, strip.paths, 'intersection') : cut;
    }));
    if (!paths.length) return [];
    // Order disconnected openings in the placeholder's frame so moving the
    // placeholder along the panel preserves the individual face settings.
    const relative = cutter.source.world.clone().invert().multiply(panel.world);
    const openings = components(paths).map(paths => {
      const {x, y, w, h} = bounds(paths);
      const center = new Vector3(x + w / 2, y + h / 2, -panel.part.thickness / 2).applyMatrix4(relative);
      return {paths, center};
    });
    openings.sort((a, b) => a.center.x - b.center.x || a.center.y - b.center.y || a.center.z - b.center.z);
    return openings.map(({paths}, index) => ({source: cutter.source.part.id, index, paths, faces: {}}));
  });
}

export function applyVeneerCovers(panel: Piece, covers: VeneerCover[], cutters: Map<string, PlaceholderCutter>) {
  const openings = panel.veneerOpenings;
  const blank = panel.veneerUncutPaths;
  if (!openings?.length || !blank) return;
  const faces = panel.exposedFaces ?? {front: blank, back: blank};
  for (const side of veneerSides) {
    const available = faces[side];
    const keepOpen = openings.filter(opening => !covers.some(cover =>
      cover.side === side && cover.source === opening.source && cover.opening === opening.index));
    const holes = boolean(keepOpen.flatMap(opening => opening.paths));
    for (const opening of openings) {
      const paths = boolean(available, opening.paths, 'intersection');
      if (!paths.length) continue;
      const covered = !keepOpen.includes(opening);
      const coveredPaths = covered ? boolean(paths, holes, 'difference') : [];
      const protrudes = coveredPaths.length > 0 &&
        protrudesThrough(panel, side, coveredPaths, cutters.get(opening.source)!.solids);
      opening.faces[side] = {paths, covered, protrudes};
    }
    faces[side] = boolean(available, holes, 'difference');
  }
  panel.exposedFaces = faces;
}

function protrudesThrough(panel: Piece, side: PanelSide, cover: Paths, solids: Piece[]) {
  // Probe just outside the veneer plane so flush hardware and rounding noise
  // do not produce a warning.
  const station = side === 'front' ? -panel.part.thickness - 0.01 : 0.01;
  return bendSolids({...panel, paths: cover}).some(strip => {
    const inverse = strip.world.clone().invert();
    return solids.some(solid => solid.paths.length > 0 && boolean(
      solidSection(solid.paths, inverse.clone().multiply(solid.world), solid.part.thickness, station),
      strip.paths, 'intersection',
    ).length > 0);
  });
}
