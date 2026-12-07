import {boolean, bounds, clipLines, components, solid} from '../../cutcharm/src/geometry';
import {curvedPath} from '../../cutcharm/src/curves';
import type {Paths, Point} from '../../cutcharm/src/model';

export interface PuzzleSeam {
  section: string; // A and B are the two children of each cut; the whole panel is ''.
  axis: 'x' | 'y';
  position: number; // Fraction across the selected section.
  center: number; // Fraction along the uninterrupted material at the seam.
  reversed?: boolean;
  depth: number; // Millimetres.
}
export type WorkArea = {width: number; height: number; allowRotation?: boolean};
export const defaultWorkArea: WorkArea = {width: 300, height: 200};
export const maxSeams = 31;
export function validWorkArea(value: WorkArea) {
  return (
    value &&
    (value.allowRotation === undefined || typeof value.allowRotation === 'boolean') &&
    [value.width, value.height].every((n) => Number.isFinite(n) && n >= 1 && n <= 2400)
  );
}
export function validSeams(value: PuzzleSeam[]) {
  if (!Array.isArray(value) || value.length > maxSeams) return false;
  const leaves = new Set(['']);
  return value.every((s) => {
    if (
      !s ||
      (s.reversed !== undefined && typeof s.reversed !== 'boolean') ||
      !leaves.delete(s.section) ||
      !['x', 'y'].includes(s.axis) ||
      ![s.position, s.center].every((n) => Number.isFinite(n) && n >= 0.01 && n <= 0.99) ||
      !Number.isFinite(s.depth) ||
      s.depth < 1 ||
      s.depth > 100
    )
      return false;
    leaves.add(s.section + 'A');
    leaves.add(s.section + 'B');
    return true;
  });
}
export type Section = {id: string; paths: Paths; guards: Paths};
export type SplitResult = {
  nodes: Map<string, Section>;
  leaves: Section[];
  lines: Map<string, Paths>;
  error?: string;
};
export function defaultSeam(section: Section, axis?: PuzzleSeam['axis']): PuzzleSeam {
  const b = bounds(section.paths);
  return {
    section: section.id,
    axis: axis ?? (b.w >= b.h ? 'x' : 'y'),
    position: 0.5,
    center: 0.5,
    depth: Math.max(1, Math.min(8, Math.floor(Math.min(b.w, b.h) / 5))),
  };
}

function cut(section: Section, seam: PuzzleSeam) {
  const b = bounds(section.paths),
    vertical = seam.axis === 'x';
  const low = vertical ? b.x : b.y,
    length = vertical ? b.w : b.h;
  const start = vertical ? b.y : b.x,
    end = start + (vertical ? b.h : b.w);
  const x = low + length * seam.position;
  const point = (u: number, v: number): Point => (vertical ? {X: u, Y: v} : {X: v, Y: u});
  const baseline = [point(x, start - 1), point(x, end + 1)];
  const runs = clipLines([baseline], section.paths);
  const invalid = 'Move the seam clear of openings, joints and panel edges.';
  if (runs.length !== 1) return {error: invalid};
  const positions = runs[0].map((p) => (vertical ? p.Y : p.X));
  const lo = Math.min(...positions),
    hi = Math.max(...positions);
  const center = lo + (hi - lo) * seam.center,
    depth = seam.depth;
  const at = (u: number, v: number) => point(x + u * depth * (seam.reversed ? -1 : 1), center + v * depth);
  // One curve defines both mating edges. The wider head locks into the narrower neck.
  const key = curvedPath(at(0, -1), [
    [at(0, -0.6), at(0.25, -0.29), at(0.46, -0.44)],
    [at(0.74, -0.7), at(1, -0.53), at(1, 0)],
    [at(1, 0.53), at(0.74, 0.7), at(0.46, 0.44)],
    [at(0.25, 0.29), at(0, 0.6), at(0, 1)],
  ]);
  const line = [baseline[0], ...key, baseline[1]];
  const guard = solid([at(-0.15, -1.1), at(1.15, -1.1), at(1.15, 1.1), at(-0.15, 1.1)]);
  if (
    boolean([guard], section.paths, 'difference').length ||
    (section.guards.length &&
      (clipLines([line], section.guards).length || boolean([guard], section.guards, 'intersection').length))
  )
    return {error: invalid};
  const mask = [[point(low - 1, start - 1), ...line, point(low - 1, end + 1)]];
  const pieces = [boolean(section.paths, mask, 'intersection'), boolean(section.paths, mask, 'difference')];
  if (pieces.some((paths) => components(paths).length !== 1)) return {error: invalid};
  const guards = [...section.guards, guard];
  return {
    children: pieces.map((paths, i) => ({id: section.id + (i ? 'B' : 'A'), paths, guards})),
    line: [point(x, lo), ...key, point(x, hi)],
  };
}

export function partition(paths: Paths, guards: Paths, seams: PuzzleSeam[]): SplitResult {
  const root = {id: '', paths, guards};
  const nodes = new Map([['', root]]),
    lines = new Map<string, Paths>();
  let error: string | undefined;
  for (const seam of seams) {
    const node = nodes.get(seam.section);
    if (!node) continue; // An ancestor may have become invalid after editing a panel.
    const result = cut(node, seam);
    if (!result.children) {
      error = result.error;
      continue;
    }
    lines.set(node.id, [result.line]);
    for (const child of result.children) nodes.set(child.id, child);
  }
  const leaves = [...nodes.values()].filter((n) => !lines.has(n.id)).sort((a, b) => a.id.localeCompare(b.id));
  return {nodes, lines, leaves, error};
}

export function fitsArea(width: number, height: number, area: WorkArea) {
  return width <= area.width + 1e-8 && height <= area.height + 1e-8;
}

export function fitsStock(section: Section, area: WorkArea) {
  const b = bounds(section.paths);
  return fitsArea(b.w, b.h, area) || (area.allowRotation !== false && fitsArea(b.h, b.w, area));
}

// Try balanced cuts first, then move the seam or its head around existing joints and holes.
function findFittingCut(node: Section, area: WorkArea) {
  const b = bounds(node.paths);
  const axes: PuzzleSeam['axis'][] = b.w / area.width >= b.h / area.height ? ['x', 'y'] : ['y', 'x'];
  for (const axis of axes) {
    const length = axis === 'x' ? b.w : b.h,
      limit = axis === 'x' ? area.width : area.height;
    if (length <= limit) continue;
    const seam = defaultSeam(node, axis);
    const middle = (1 - seam.depth / length) / 2;
    for (const position of [
      middle,
      (limit - seam.depth) / length,
      1 - limit / length,
      ...[0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9],
    ]) {
      if (position < 0.01 || position > 0.99) continue;
      for (const center of [0.5, 0.3, 0.7, 0.2, 0.8]) {
        for (const reversed of [false, true]) {
          const candidate = {...seam, position, center, reversed};
          const result = cut(node, candidate);
          if (!result.children) continue;
          return {seam: candidate, children: result.children};
        }
      }
    }
  }
}

export function fitSections(
  plan: SplitResult,
  seams: PuzzleSeam[],
  area: WorkArea
): PuzzleSeam[] | undefined {
  if (plan.error || !validWorkArea(area)) return;
  const next = [...seams],
    queue = [...plan.leaves];
  while (queue.length) {
    const node = queue.shift()!;
    if (fitsStock(node, area)) continue;
    if (next.length >= maxSeams) return;
    const cut = findFittingCut(node, area);
    if (!cut) return;
    next.push(cut.seam);
    queue.push(...cut.children);
  }
  return next;
}
