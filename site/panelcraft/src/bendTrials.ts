import {finishes, stockKey, type Stock} from './stockFits';
import type {Bend} from './bends';

export type WrapSide = 'inner' | 'outer';
export interface WrapTest {
  side: WrapSide;
  facing: string;
  gap: number;
}
export interface BendTrial extends Stock {
  pitch: number;
  slit: number;
  bridge: number;
  angle: number;
  radius: number;
  result?: 'pass' | 'fail';
  wraps?: WrapTest[];
}

export function trialFor(stock: Stock, bend: Bend, radius = bend.radius): BendTrial {
  return {
    stock: stock.stock,
    thickness: stock.thickness,
    angle: Math.abs(bend.angle),
    radius,
    pitch: bend.pitch,
    slit: bend.slit,
    bridge: bend.bridge,
  };
}
export function patternKey(v: BendTrial) {
  return [stockKey(v), v.pitch, v.slit, v.bridge, v.angle].join('/');
}
export function matchingTrials(trials: BendTrial[], target: BendTrial) {
  const pattern = patternKey(target);
  return trials.filter((v) => patternKey(v) === pattern).sort((a, b) => a.radius - b.radius);
}
export function recordTrial(trials: BendTrial[], target: BendTrial, measured: WrapTest | 'pass' | 'fail') {
  const same = (v: BendTrial) => patternKey(v) === patternKey(target) && v.radius === target.radius;
  const trial = {...target, ...trials.find(same)};
  if (typeof measured === 'string') trial.result = measured;
  else {
    const wraps = [...(trial.wraps ?? [])];
    const index = wraps.findIndex((w) => w.side === measured.side && w.facing === measured.facing);
    if (index < 0) wraps.push(measured);
    else wraps[index] = measured;
    trial.wraps = wraps;
  }
  return [...trials.filter((v) => !same(v)), trial];
}
export function wrapSide(b: Bend, front: boolean): WrapSide {
  return b.angle > 0 === front ? 'outer' : 'inner';
}
export function wrapCorrections(trial: BendTrial | undefined, bend: Bend) {
  function correction(front: boolean) {
    const side = wrapSide(bend, front);
    return trial?.wraps?.find((w) => w.side === side && w.facing === bend.facing?.[side])?.gap ?? 0;
  }
  return {front: correction(true), back: correction(false)};
}
export function wrapArcLength(v: BendTrial, side: WrapSide, correction = 0) {
  const radius = v.radius + (side === 'outer' ? v.thickness : 0);
  return (radius * v.angle * Math.PI) / 180 + correction;
}
export function validWrapCorrection(v: BendTrial, side: WrapSide, correction: number) {
  return Number.isFinite(correction) && Math.abs(correction) <= 100 && wrapArcLength(v, side, correction) > 0;
}
export function validTrials(trials: BendTrial[]) {
  const within = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi;
  return (
    Array.isArray(trials) &&
    trials.every(
      (v) =>
        v &&
        typeof v.stock === 'string' &&
        Object.hasOwn(finishes, v.stock) &&
        within(v.thickness, 0.5, 20) &&
        within(v.radius, 1, 600) &&
        within(v.angle, 1, 175) &&
        within(v.pitch, 1, 40) &&
        within(v.slit, 2, 100) &&
        within(v.bridge, 1, 30) &&
        (v.result === undefined || v.result === 'pass' || v.result === 'fail') &&
        (v.wraps === undefined ||
          (Array.isArray(v.wraps) &&
            v.wraps.every(
              (w) =>
                w &&
                (w.side === 'inner' || w.side === 'outer') &&
                typeof w.facing === 'string' &&
                w.facing.trim().length > 0 &&
                w.facing.length <= 80 &&
                validWrapCorrection(v, w.side, w.gap),
            ) &&
            new Set(v.wraps.map((w) => w.side + ':' + w.facing)).size === v.wraps.length)),
    ) &&
    new Set(trials.map((v) => patternKey(v) + '/' + v.radius)).size === trials.length
  );
}
