import { signedArea } from './contours';
import { polygonBoolean } from './polygonBoolean';
import type { SlicePiece } from './types';

/** A piece is the union of disks of the chosen diameter that can fit within
 * it. Intersect with the input to keep rounding error from adding stock. */
export function filterMinimumFeature(pieces: SlicePiece[], widthMm: number, epsilon: number, layer: number) {
  if (widthMm <= 2 * epsilon || !pieces.length) return { pieces };
  const boolean = polygonBoolean(epsilon);
  const radius = widthMm / 2;
  let changed = false;
  const retained = pieces.flatMap(piece => {
    const original = [piece.outer, ...piece.holes];
    const core = boolean.offset(original, -radius);
    const opened = boolean.intersection(boolean.offset(core, radius), original);
    const replacements = opened.map(([outer, ...holes]) => ({
      id: piece.id,
      outer: outer.slice(0, -1), holes: holes.map(hole => hole.slice(0, -1)),
      areaMm2: Math.abs(signedArea(outer)) - holes.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0),
    }));
    // Permit numerical noise when a section already fits this width everywhere.
    if (replacements.length === 1 && replacements[0].holes.length === piece.holes.length &&
        Math.abs(piece.areaMm2 - replacements[0].areaMm2) <= epsilon * widthMm) return [piece];
    changed = true;
    return replacements;
  });
  if (!changed) return { pieces };
  return {
    pieces: retained.map((piece, i) => ({ ...piece, id: `${layer + 1}.${i + 1}` })),
    beforeWidthFilter: pieces,
  };
}
