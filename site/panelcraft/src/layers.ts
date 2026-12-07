import {circle} from '../../cutcharm/src/geometry';
import type {Part, Project} from './model';

export interface StackPattern {
  originY: number;
  centers: {x: number; y: number}[];
  bore: number;
  acrossFlats: number;
}
export interface PanelLayer {
  fastener: 'round' | 'hex' | 'none';
  opening?: {x: number; y: number; width: number; height: number};
}
export function orderedLayers(project: Project, stackId: string): Part[] {
  const members = project.parts.filter((p) => p.owner === stackId && p.layer);
  const layers: Part[] = [];
  let parent = stackId;
  while (layers.length < members.length) {
    const next = members.find((p) => p.parent === parent);
    if (!next) break;
    layers.push(next);
    parent = next.id;
  }
  return layers;
}

// The backing plate keeps its external joint. Each following sheet lies on the
// front of the previous one, so stock thickness sets the actual stack elevation.
export function arrangeLayers(project: Project, stack: Part, order: Part[]): Project {
  const aligned = order.map((part, index) =>
    index === 0
      ? part
      : {...part, parent: order[index - 1].id, u: 0, v: index === 1 ? stack.stack!.originY : 0}
  );
  let nextLayer = 0;
  return {
    ...project,
    parts: project.parts.map((p) => (p.owner === stack.id && p.layer ? aligned[nextLayer++] : p)),
  };
}

export function validPattern(s: StackPattern) {
  return (
    s &&
    Number.isFinite(s.originY) &&
    Math.abs(s.originY) <= 1200 &&
    Array.isArray(s.centers) &&
    s.centers.length <= 64 &&
    s.centers.every((c) => c && [c.x, c.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1200)) &&
    [s.bore, s.acrossFlats].every((n) => Number.isFinite(n) && n >= 0.1 && n <= 100)
  );
}
export function validLayer(l: PanelLayer) {
  const o = l?.opening;
  return (
    l &&
    ['round', 'hex', 'none'].includes(l.fastener) &&
    (o === undefined ||
      (o &&
        [o.x, o.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1200) &&
        [o.width, o.height].every((n) => Number.isFinite(n) && n >= 0.1 && n <= 1200)))
  );
}
export function fastenerOutline(type: 'round' | 'hex', x: number, y: number, pattern: StackPattern) {
  if (type === 'round') return circle(pattern.bore / 2, x, y);
  const radius = pattern.acrossFlats / Math.sqrt(3);
  return Array.from({length: 6}, (_, i) => ({
    X: x + radius * Math.cos((i * Math.PI) / 3),
    Y: y + radius * Math.sin((i * Math.PI) / 3),
  }));
}
