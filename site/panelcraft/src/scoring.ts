import {boolean, bounds, clipLines, shapeScores, stroke, transform} from '../../cutcharm/src/geometry';
import {singleText} from '../../cutcharm/src/single-line-text';
import type {Paths} from '../../cutcharm/src/model';
import type {PanelShape} from './panelDesign';

export type Face = 1 | -1;
export const scoreModes = {outline: 'Outline', filled: 'Filled', crosshatch: 'Crosshatch'} as const;
export type ScoreMode = keyof typeof scoreModes;
export const scoreSpacing = {min: 0.25, max: 12, initial: 1};
export interface ScoreMark {
  id: string;
  kind: 'label' | 'arrow';
  text: string;
  x: number;
  y: number;
  angle: number;
  size: number;
  face: Face;
}
export interface ScoreLines {
  source: string;
  face: Face;
  paths: Paths;
  filled?: true;
}
export const supportedLabel = /^[a-zA-Z0-9 .-]*$/;

export function clipScore(mark: ScoreLines, material: Paths): Paths {
  return mark.filled ? boolean(mark.paths, material, 'intersection') : clipLines(mark.paths, material);
}

export function scoreShape(shape: PanelShape, source: Paths, material: Paths): ScoreLines {
  const mark = {source: shape.id, face: shape.face};
  if (!shape.scoreMode || shape.scoreMode === 'outline') {
    const lines = source.map(ring => shape.open ? ring : [...ring, ring[0]]);
    return {...mark, paths: clipLines(lines, material)};
  }
  const regions = shape.open ? boolean(source.flatMap(line => stroke(line, shape.lineWidth ?? 1))) : source;
  const filled = boolean(regions, material, 'intersection');
  if (shape.scoreMode === 'filled') return {...mark, paths: filled, filled: true};
  if (!filled.length) return {...mark, paths: []};
  const {x, y, w, h} = bounds(filled);
  const origin = {x: x + w / 2, y: y + h / 2, rotation: 0};
  const local = transform(filled, {x: -origin.x, y: -origin.y, rotation: 0});
  const lines = shapeScores({scoreStyle: 'crosshatch', scoreAngle: 45,
    scoreSpacing: shape.scoreSpacing ?? scoreSpacing.initial}, local);
  return {...mark, paths: transform(lines, origin)};
}

export function markContours(mark: Pick<ScoreMark, 'size' | 'text' | 'kind' | 'face'>): Paths {
  const size = mark.size;
  let paths: Paths;
  if (mark.kind === 'label') {
    if (!supportedLabel.test(mark.text)) return [];
    paths = singleText(mark.text).map((line) =>
      line.map(({X, Y}) => ({X: (X * size) / 9.6, Y: (Y * size) / 9.6}))
    );
  } else {
    const tip = {X: size / 2, Y: 0};
    paths = [
      [{X: -size / 2, Y: 0}, tip],
      [{X: size / 4, Y: -size / 6}, tip, {X: size / 4, Y: size / 6}],
    ];
  }
  // Coordinates stored in the support's front view. Readable from the marked face.
  if (mark.face === -1) paths = paths.map((line) => line.map(({X, Y}) => ({X: -X, Y})));
  return paths;
}

export function scoreMarkPaths(mark: ScoreMark, material: Paths): Paths {
  return clipLines(
    transform(markContours(mark), {x: mark.x, y: mark.y, rotation: mark.angle * mark.face}),
    material
  );
}

export function validMarks(value: ScoreMark[]) {
  const inRange = (v: number, max: number) => Number.isFinite(v) && Math.abs(v) <= max;
  return (
    Array.isArray(value) &&
    value.length <= 100 &&
    value.every(
      (m) =>
        m &&
        typeof m.id === 'string' &&
        m.id &&
        (m.kind === 'label' || m.kind === 'arrow') &&
        typeof m.text === 'string' &&
        m.text.length <= 80 &&
        [1, -1].includes(m.face) &&
        inRange(m.x, 1200) &&
        inRange(m.y, 1200) &&
        inRange(m.angle, 360) &&
        inRange(m.size, 300) &&
        m.size >= 0.5
    ) &&
    new Set(value.map((m) => m.id)).size === value.length
  );
}
