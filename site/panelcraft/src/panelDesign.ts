import {filletPath, roundCorners} from '../../shared/round-corners';
import {markContours, scoreModes, scoreSpacing, type ScoreMark, type ScoreMode} from './scoring';
import {boolean, bounds, staggeredHoles, stroke, transform} from '../../cutcharm/src/geometry';
import {flattenCubic} from '../../cutcharm/src/curves';
import {HOLE_DIAMETER, HOLE_GAP, type Paths, type Point, type StaggeredHoleOptions} from '../../cutcharm/src/model';

export const operations = {
  add: 'Add material',
  subtract: 'Subtract material',
  score: 'Score outline',
} as const;
export type Operation = keyof typeof operations;
export type Anchor = Point & {
  smooth?: boolean; tangent?: Point; incomingTangent?: Point; filletRadius?: number;
  measured?: true; // An incoming edge in the forward run of measured segments.
};
export interface PanelShape {
  id: string;
  name: string;
  operation: Operation | 'outline'; // Older projects could replace the entire outline.
  face: 1 | -1;
  x: number;
  y: number;
  rotation: number;
  contours: Anchor[][];
  open?: boolean;
  stockContour?: boolean;
  cornerRadius?: number;
  lineWidth?: number;
  scoreMode?: ScoreMode;
  scoreSpacing?: number;
  holePattern?: Pick<StaggeredHoleOptions, 'holeDiameter' | 'holeGap' | 'patternRotation'>;
  annotation?: Pick<ScoreMark, 'kind' | 'text' | 'size'> & {aspect?: number};
}

export function createPanelShape(
  name: string,
  paths: Paths,
  operation: PanelShape['operation'],
  face: 1 | -1 = 1
): PanelShape {
  const b = bounds(paths);
  const x = b.x + b.w / 2,
    y = b.y + b.h / 2;
  return {
    id: crypto.randomUUID(),
    name: name.slice(0, 100),
    operation,
    face,
    x,
    y,
    rotation: 0,
    contours: paths.map((r) => r.map((p) => ({...p, X: p.X - x, Y: p.Y - y}))),
  };
}

// Handles are mirrored by default. Splitting a curve can give the incoming handle a different length.
export function tangentAt(r: Anchor[], i: number, open = false, side = 1): Point {
  const a = r[i];
  if (side < 0 && a.incomingTangent) return a.incomingTangent;
  const prev = r[i - 1] ?? (open ? a : r[r.length - 1]);
  const next = r[i + 1] ?? (open ? a : r[0]);
  return a.tangent ?? {X: (next.X - prev.X) / 6, Y: (next.Y - prev.Y) / 6};
}
export function segmentControls(
  ring: Anchor[],
  index: number,
  open: boolean
): [Point, Point, Point, Point] {
  const next = (index + 1) % ring.length;
  const a = ring[index],
    b = ring[next];
  const outgoing = tangentAt(ring, index, open),
    incoming = tangentAt(ring, next, open, -1);
  return [
    a,
    a.smooth ? {X: a.X + outgoing.X, Y: a.Y + outgoing.Y} : a,
    b.smooth ? {X: b.X - incoming.X, Y: b.Y - incoming.Y} : b,
    b,
  ];
}
export function canFillet(ring: Anchor[], index: number, open = false) {
  if (ring.length < 3 || (open && (index === 0 || index === ring.length - 1))) return false;
  const a = ring[(index + ring.length - 1) % ring.length], b = ring[index], c = ring[(index + 1) % ring.length];
  if (a.smooth || c.smooth) return false;
  const ux = b.X - a.X, uy = b.Y - a.Y, vx = c.X - b.X, vy = c.Y - b.Y;
  return Math.abs(ux * vy - uy * vx) > 1e-8 * Math.hypot(ux, uy) * Math.hypot(vx, vy);
}

export function localContours(shape: PanelShape, report?: (point: Point, radius: number) => void): Paths {
  const raw = rawLocalContours(shape);
  if (shape.annotation) return roundCorners(raw, shape.cornerRadius, !shape.open);
  return raw.map((path, i) => {
    let radii: Map<Point, number> | undefined;
    const ring = shape.contours[i];
    ring.forEach((point, index) => {
      if (point.filletRadius && !point.smooth && canFillet(ring, index, shape.open))
        (radii ??= new Map()).set(point, point.filletRadius);
    });
    const radius = shape.cornerRadius ?? 0;
    return radius || radii ? filletPath(path, radius, !shape.open, radii, report) : path;
  });
}
export function rawLocalContours(shape: PanelShape): Paths {
  if (shape.annotation) {
    return markContours({...shape.annotation, face: shape.face}).map((r) =>
      r.map((p) => ({...p, X: p.X * (shape.annotation!.aspect ?? 1)}))
    );
  }
  return shape.contours.map((r) => {
    if (!r.some((p) => p.smooth)) return r;
    const sampled: Point[] = [r[0]];
    const count = shape.open ? r.length - 1 : r.length;
    for (let i = 0; i < count; i++) {
      const [a, b, c, d] = segmentControls(r, i, !!shape.open);
      flattenCubic(sampled, a, b, c, d, 0.03 ** 2);
    }
    if (!shape.open) sampled.pop();
    return sampled;
  });
}
export function designPaths(shape: PanelShape) {
  return transform(localContours(shape), shape);
}
export function annotationShape(mark: ScoreMark): PanelShape {
  const {id, kind, text, size, x, y, face, angle} = mark;
  return {
    id,
    name: kind === 'arrow' ? 'Arrow' : 'Label',
    annotation: {kind, text, size},
    x,
    y,
    rotation: angle * face,
    face,
    open: true,
    operation: 'score',
    contours: [],
  };
}

function stockShape(id: string, base: Paths): PanelShape {
  const b = bounds(base),
    x = b.x + b.w / 2,
    y = b.y + b.h / 2;
  return {
    id,
    name: 'Panel outline',
    x,
    y,
    face: 1,
    rotation: 0,
    operation: 'add',
    stockContour: true,
    contours: base.map((r) => r.map((p) => ({X: p.X - x, Y: p.Y - y}))),
  };
}

// Existing panels keep following the stock dimensions and measured wall span until their
// stock contour is transformed. An explicitly empty list represents an empty panel.
export function editableShapes(
  part: {id: string; design?: PanelShape[]; orderedDesign?: boolean; marks?: ScoreMark[]},
  base: Paths
) {
  const stock = stockShape(part.id + '-outline', base);
  let result: PanelShape[] = part.orderedDesign ? [] : [stock];
  for (const s of part.design ?? []) {
    if (s.operation === 'outline') {
      result = result.filter((p) => p.operation === 'score');
      result.push({...s, operation: 'add'});
    } else result.push(s.stockContour ? {...s, contours: stock.contours, x: stock.x, y: stock.y} : s);
  }
  return [...result, ...(part.marks ?? []).map(annotationShape)];
}
export function resizeShape(shape: PanelShape, sx: number, sy: number): PanelShape {
  const {annotation} = shape;
  if (annotation)
    return {
      ...shape,
      annotation: {...annotation, size: annotation.size * sy, aspect: ((annotation.aspect ?? 1) * sx) / sy},
    };
  return {
    ...shape,
    stockContour: undefined,
    contours: shape.contours.map((r) =>
      r.map((a) => ({
        ...a,
        X: a.X * sx,
        Y: a.Y * sy,
        ...(a.incomingTangent
          ? {incomingTangent: {X: a.incomingTangent.X * sx, Y: a.incomingTangent.Y * sy}}
          : {}),
        ...(a.tangent ? {tangent: {X: a.tangent.X * sx, Y: a.tangent.Y * sy}} : {}),
      }))
    ),
  };
}

export function composePanel(base: Paths, shapes: PanelShape[] = [], ordered = false) {
  let result = ordered ? [] : base;
  for (const shape of shapes) {
    if (shape.operation === 'score') continue;
    let operand = shape.stockContour ? roundCorners(base, shape.cornerRadius)
      : shape.operation === 'subtract' && !shape.open && shape.holePattern
        ? transform(staggeredHoles(localContours(shape), shape.holePattern), shape)
        : designPaths(shape);
    if (shape.open) operand = boolean(operand.flatMap((line) => stroke(line, shape.lineWidth ?? 1)));
    result =
      shape.operation === 'outline'
        ? boolean(operand)
        : boolean(result, operand, shape.operation === 'add' ? 'union' : 'difference');
  }
  return result;
}

export function validDesign(shapes: PanelShape[]) {
  const coord = (n: number) => Number.isFinite(n) && Math.abs(n) <= 10000;
  const optionalRange = (n: number | undefined, min: number, max: number) =>
    n === undefined || (Number.isFinite(n) && n >= min && n <= max);
  return (
    Array.isArray(shapes) &&
    shapes.length <= 201 &&
    shapes.every(
      (s) =>
        s &&
        typeof s.id === 'string' &&
        s.id.length > 0 &&
        typeof s.name === 'string' &&
        s.name.length <= 100 &&
        (Object.hasOwn(operations, s.operation) || s.operation === 'outline') &&
        (s.open === undefined || (typeof s.open === 'boolean' && !(s.open && s.operation === 'outline'))) &&
        [1, -1].includes(s.face) &&
        [s.x, s.y, s.rotation].every(coord) &&
        (s.cornerRadius === undefined ||
          (Number.isFinite(s.cornerRadius) && s.cornerRadius >= 0 && s.cornerRadius <= 1200)) &&
        Array.isArray(s.contours) &&
        (s.stockContour === undefined || typeof s.stockContour === 'boolean') &&
        (s.lineWidth === undefined ||
          (Number.isFinite(s.lineWidth) && s.lineWidth >= 0.1 && s.lineWidth <= 100)) &&
        (s.scoreMode === undefined || (typeof s.scoreMode === 'string' && Object.hasOwn(scoreModes, s.scoreMode))) &&
        optionalRange(s.scoreSpacing, scoreSpacing.min, scoreSpacing.max) &&
        (s.holePattern === undefined || (
          s.holePattern && typeof s.holePattern === 'object' && !Array.isArray(s.holePattern) &&
          Object.keys(s.holePattern).every(key => ['holeDiameter', 'holeGap', 'patternRotation'].includes(key)) &&
          optionalRange(s.holePattern.holeDiameter, HOLE_DIAMETER.min, HOLE_DIAMETER.max) &&
          optionalRange(s.holePattern.holeGap, HOLE_GAP.min, HOLE_GAP.max) &&
          optionalRange(s.holePattern.patternRotation, -360, 360)
        )) &&
        (s.annotation === undefined ||
          (s.annotation &&
            s.open &&
            ['label', 'arrow'].includes(s.annotation.kind) &&
            typeof s.annotation.text === 'string' &&
            s.annotation.text.length <= 80 &&
            s.annotation.size > 0 &&
            coord(s.annotation.size) &&
            (s.annotation.aspect === undefined ||
              (s.annotation.aspect > 0 && coord(s.annotation.aspect))))) &&
        (!!s.annotation || s.contours.length > 0) &&
        s.contours.flat().length <= 20000 &&
        s.contours.every(
          (r) =>
            Array.isArray(r) &&
            r.length >= (s.open ? 2 : 3) &&
            r.every(
              (p) =>
                p &&
                coord(p.X) &&
                coord(p.Y) &&
                (p.incomingTangent === undefined ||
                  (p.incomingTangent && coord(p.incomingTangent.X) && coord(p.incomingTangent.Y))) &&
                (p.tangent === undefined || (p.tangent && coord(p.tangent.X) && coord(p.tangent.Y))) &&
                (p.smooth === undefined || typeof p.smooth === 'boolean') &&
                (p.measured === undefined || p.measured === true) &&
                (p.filletRadius === undefined ||
                  (Number.isFinite(p.filletRadius) && p.filletRadius > 0 && p.filletRadius <= 1200))
            )
        )
    ) &&
    new Set(shapes.map((s) => s.id)).size === shapes.length
  );
}
