import {transform} from '../../cutcharm/src/geometry';
import type {Point} from '../../cutcharm/src/model';
import type {PanelShape} from './panelDesign';

export type NodeIndex = {ring: number; index: number};

export function vertexSnapTargets(shapes: PanelShape[], selected: PanelShape, node: NodeIndex) {
  const targets: Point[] = [];
  const neighbors: Point[] = [];
  const rings = transform(selected.contours, selected);
  const ring = rings[node.ring];
  const origin = ring[node.index];
  for (const offset of [-1, 1]) {
    const index = node.index + offset;
    const point = selected.open ? ring[index] : ring[(index + ring.length) % ring.length];
    if (point && point !== origin && !neighbors.includes(point)) neighbors.push(point);
  }
  for (const shape of shapes) {
    const contours = shape.id === selected.id ? rings : transform(shape.contours, shape);
    for (const contour of contours) {
      for (const point of contour) if (point !== origin) targets.push(point);
    }
  }
  return {origin, targets, neighbors};
}

export type VertexGuide = {position: Point; references: Point[]; radius: number};

export function snapVertex(
  raw: Point,
  targets: Point[],
  neighbors: Point[],
  reference: Point | undefined,
  unitsPerPixel: number
) {
  const radius = 8 * unitsPerPixel;
  let closest: Point | undefined;
  let distance = radius * radius;
  for (const target of targets) {
    const d = (raw.X - target.X) ** 2 + (raw.Y - target.Y) ** 2;
    if (d <= distance) {
      closest = target;
      distance = d;
    }
  }
  if (closest) {
    return {
      position: closest,
      reference: closest,
      guide: {position: closest, references: [closest], radius},
    };
  }

  // Resolve each coordinate independently so two different vertices can define one corner.
  const axes = reference ? [reference, ...neighbors] : neighbors;
  function nearestAxis(axis: keyof Point) {
    let source: Point | undefined;
    let distance = 6 * unitsPerPixel;
    for (const target of axes) {
      const d = Math.abs(raw[axis] - target[axis]);
      if (d < distance) {
        source = target;
        distance = d;
      }
    }
    return source;
  }
  const vertical = nearestAxis('X');
  const horizontal = nearestAxis('Y');
  const position = {X: vertical?.X ?? raw.X, Y: horizontal?.Y ?? raw.Y};
  const references = [];
  if (vertical) references.push(vertical);
  if (horizontal && horizontal !== vertical) references.push(horizontal);
  return {position, reference, guide: references.length ? {position, references, radius} : null};
}
