import ClipperLib, { type ClipType } from '../../../shared/vendor/clipper.js';
import type { Point2 } from './types';
import { signedArea } from './contours';

export type Polygon = Point2[][];
export type MultiPolygon = Polygon[];
type Geometry = Polygon | MultiPolygon;

/** Integer grid is the numerical welding tolerance, not a fabrication-sized
 * smoothing operation. Nonzero fill unions solids without XOR cancellation. */
export function polygonBoolean(epsilon: number) {
  const multi = (geometry: Geometry): MultiPolygon => !geometry.length ? []
    : typeof geometry[0][0][0] === 'number' ? [geometry as Polygon] : geometry as MultiPolygon;
  const paths = (geometry: Geometry) => multi(geometry).flatMap((polygon) => polygon.map((ring, i) => {
    const oriented = (signedArea(ring) > 0) === (i === 0) ? ring : [...ring].reverse();
    return oriented.map(([x, y]) => ({ X: Math.round(x / epsilon), Y: Math.round(y / epsilon) }));
  }));
  const fromTree = (tree: InstanceType<typeof ClipperLib.PolyTree>): MultiPolygon =>
    ClipperLib.JS.PolyTreeToExPolygons(tree).map(({ outer, holes }) => [outer, ...holes].map((ring) => {
      const points: Point2[] = ring.map(({ X, Y }) => [X * epsilon, Y * epsilon]);
      points.push(points[0]); return points;
    }));
  const execute = (subjects: Geometry[], clips: Geometry[], type: ClipType): MultiPolygon => {
    const clipper = new ClipperLib.Clipper();
    clipper.StrictlySimple = true;
    clipper.AddPaths(subjects.flatMap(paths), ClipperLib.PolyType.ptSubject, true);
    clipper.AddPaths(clips.flatMap(paths), ClipperLib.PolyType.ptClip, true);
    const tree = new ClipperLib.PolyTree();
    if (!subjects.some((geometry) => geometry.length)) return [];
    if (!clipper.Execute(type, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)) throw new Error('Could not resolve polygon boundaries. Change the sampling offset or repair the source mesh.');
    return fromTree(tree);
  };
  const offset = (geometry: Geometry, deltaMm: number): MultiPolygon => {
    if (!geometry.length) return [];
    // Bound round-join detail in millimetres rather than in tiny integer grid units.
    const arcTolerance = Math.max(epsilon, Math.abs(deltaMm) * .02);
    const offsetter = new ClipperLib.ClipperOffset(2, arcTolerance / epsilon);
    offsetter.AddPaths(paths(geometry), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    const tree = new ClipperLib.PolyTree();
    offsetter.Execute(tree, deltaMm / epsilon);
    return fromTree(tree);
  };
  return {
    offset,
    union: (...geometry: Geometry[]) => execute(geometry, [], ClipperLib.ClipType.ctUnion),
    intersection: (subject: Geometry, clip: Geometry) => execute([subject], [clip], ClipperLib.ClipType.ctIntersection),
    difference: (subject: Geometry, clip: Geometry) => execute([subject], [clip], ClipperLib.ClipType.ctDifference),
  };
}
