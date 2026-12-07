import {clipLines, transform} from '../../cutcharm/src/geometry';
import {singleText} from '../../cutcharm/src/single-line-text';
import type {Paths} from '../../cutcharm/src/model';

export type Face = 1 | -1;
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
}
export const supportedLabel = /^[a-zA-Z0-9 .-]*$/;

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
