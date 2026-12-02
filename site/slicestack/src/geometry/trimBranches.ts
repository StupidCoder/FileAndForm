import { buildContours, contourGraph } from './contours';
import { repairContours } from './repairContours';
import type { Segment2, SlicePiece, TrimmedBranches } from './types';

/** Remove only short chains from free endpoints to junctions. A short edge on
 * a loop can be genuine detail, so it never qualifies based on length alone. */
export function trimBranches(
  segments: Segment2[], epsilon: number, layer: number, limitMm: number,
): { pieces: SlicePiece[]; trimmedBranches: TrimmedBranches } | undefined {
  const { boundary, graph, point } = contourGraph(segments, epsilon);
  const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
  const removed = new Set<string>();
  let count = 0, longestMm = 0;
  for (const [end, neighbors] of graph) {
    if (neighbors.length !== 1) continue;
    const chain: string[] = [];
    let a = end, b = neighbors[0], length = 0;
    while (length <= limitMm) {
      const [x, y] = point(a), [u, v] = point(b);
      length += Math.hypot(u - x, v - y);
      chain.push(edgeKey(a, b));
      const adjacent = graph.get(b)!;
      if (adjacent.length !== 2) {
        if (adjacent.length > 2 && length <= limitMm) {
          for (const edge of chain) removed.add(edge);
          count++;
          longestMm = Math.max(longestMm, length);
        }
        break;
      }
      [a, b] = [b, adjacent[0] === a ? adjacent[1] : adjacent[0]];
    }
  }
  if (!count) return;
  const kept: Segment2[] = [], trimmed: Segment2[] = [];
  for (const { a, b } of boundary) {
    (removed.has(edgeKey(a, b)) ? trimmed : kept).push([point(a), point(b)]);
  }
  const exact = buildContours(kept, epsilon, layer);
  const combinedContours = exact.code === 'intersecting-contours' || exact.code === 'nested-solids';
  // A branched layer can also contain overlapping closed regions. Apply the
  // existing union with zero seam tolerance after closed paths are verified.
  const pieces = combinedContours ? repairContours(kept, epsilon, layer, 0).pieces : exact.pieces;
  if (pieces.length) return { pieces, trimmedBranches: { count, longestMm, segments: trimmed, combinedContours } };
}
