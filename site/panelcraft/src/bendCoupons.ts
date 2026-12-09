import {boolean, bounds, offset, circle, rect, transform} from '../../cutcharm/src/geometry';
import type {Paths, Point} from '../../cutcharm/src/model';
import {bandLength, hingeCuts, type Bend} from './bends';
import {wrapArcLength, type BendTrial, type WrapSide, type WrapTest} from './bendTrials';
import {pageSvg, type CutLayout} from './cutPages';
import {markContours} from './scoring';

const flat = 24;
const holeAt = 6;
const registrationHole = (x: number, width: number) => circle(2, x, width / 2).reverse();
type CouponPart = {name: string; paths: Paths; kerfs?: Paths; marks?: Paths};
function place(part: CouponPart, x: number, y: number, rotation = 0) {
  const move = (p: Paths) => transform(p, {x, y, rotation});
  return {...part, paths: move(part.paths), marks: move(part.marks ?? []), kerfs: move(part.kerfs ?? [])};
}
function couponSvg(stock: string, rows: CouponPart[][]) {
  let y = 1,
    width = 0;
  const items = rows.flatMap((row) => {
    const box = bounds(row.flatMap((p) => p.paths));
    const parts = row.map((part) => {
      const p = place(part, 1 - box.x, y - box.y);
      return {
        id: p.name,
        section: '',
        name: p.name,
        stock,
        paths: p.paths,
        kerfs: p.kerfs,
        scores: [{face: 1 as const, source: p.name, paths: p.marks}],
      };
    });
    y += box.h + 2;
    width = Math.max(width, box.w + 2);
    return parts;
  });
  const layout: CutLayout = {width, height: y - 1, sheets: [{stock, items}], oversized: []};
  return pageSvg(layout, 0);
}
function label(text: string, x: number, y: number, size = 2) {
  return transform(markContours({kind: 'label', text, size, face: 1}), {x, y, rotation: 0});
}
const tabWidth = 6;
const tabInset = 7; // Near edge of each tab, measured from its square end.
const guideLength = 16;
const stopTabHeight = 4;
const keeperJaw = 3;

function jigDimensions(t: number) {
  const width = fixtureWidth(t);
  const ledge = Math.min(0.8, t);
  const gap = width - 2 * ledge;
  const keeperAt = gap / 4;
  return {width, ledge, gap, keeperAt};
}

// Section coordinates at either end: x runs out along the tangent from the
// square end, y runs radially out from the inside face of the bent strip.
export function formerProfile(v: BendTrial, allowance: number) {
  const a = (v.angle * Math.PI) / 180;
  const t = v.thickness;
  const {gap, keeperAt} = jigDimensions(t);
  const rim = (r: number) => {
    const n = Math.ceil(v.angle / 2);
    return [
      {X: -flat, Y: -r},
      ...Array.from({length: n + 1}, (_, i) => ({
        X: r * Math.sin((a * i) / n),
        Y: -r * Math.cos((a * i) / n),
      })),
      {X: r * Math.sin(a) + flat * Math.cos(a), Y: -r * Math.cos(a) + flat * Math.sin(a)},
    ];
  };
  function endPoint(p: Point, last: boolean): Point {
    const along = flat + p.X,
      r = v.radius + p.Y;
    return last
      ? {X: r * Math.sin(a) + along * Math.cos(a), Y: -r * Math.cos(a) + along * Math.sin(a)}
      : {X: -along, Y: -r};
  }
  const end = (shape: Paths, last: boolean) => shape.map((path) => path.map((p) => endPoint(p, last)));
  const lip = Math.min(7, v.radius * 0.7);
  const stripSection = [[...rim(v.radius + t), ...rim(v.radius).reverse()]];
  let gauge = [[...rim(v.radius), ...rim(v.radius - lip).reverse()]];
  for (const last of [false, true]) {
    const guide = end([rect(-guideLength, -lip, guideLength, lip + t + 3)], last);
    gauge = boolean(gauge, guide, 'union');
    const socket = rect(-tabInset - tabWidth, -allowance / 2, tabWidth, t + allowance);
    gauge = boolean(gauge, end([socket], last), 'difference');
  }
  const tenonY = (t + 2 - stopTabHeight) / 2;
  gauge = boolean(gauge, end([rect(-0.2, tenonY, t + 0.2, stopTabHeight)], true), 'union');

  // The stop shoulders coincide with the MDF end. The offset opening gives
  // the removable clip access to both faces without crossing the gauge hole.
  const pad = 7;
  const stop = [rect(-t - 3, -pad, gap + 2 * t + 6, t + 2 * pad)];
  for (const x of [-t, gap]) {
    stop.push(rect(x - allowance / 2, tenonY, t + allowance, stopTabHeight).reverse());
  }
  stop.push(rect(keeperAt - (t + 0.8) / 2, -pad + 1.5, t + 0.8, t + 2 * (pad - 1.5)).reverse());
  const stopSection = end([rect(0, -pad, t, t + 2 * pad)], true);

  const reach = 14;
  const throat = Math.max(0.15, t - 0.4);
  const keeper = [
    [
      {X: -reach, Y: -keeperJaw},
      {X: t + 5, Y: -keeperJaw},
      {X: t + 5, Y: t + 2.5 + keeperJaw},
      {X: -reach, Y: t + 2.5 + keeperJaw},
      {X: -reach, Y: t + 2.5},
      {X: 0, Y: throat},
      {X: 0, Y: 0},
      {X: -reach, Y: 0},
    ],
  ];
  return {
    gauge,
    lip,
    gap,
    keeperAt,
    stripSection,
    stop,
    stopSection,
    endPoint,
    keeper,
    keeperSection: end(transform(keeper, {x: 2, y: 0, rotation: 0}), true),
  };
}

function markedStrip(v: BendTrial): CouponPart | undefined {
  const bend: Bend = {...v, axis: 'X', start: flat, reverse: false};
  const {width, gap, ledge} = jigDimensions(v.thickness);
  const length = 2 * flat + bandLength(bend, v.thickness);
  // Preserve the full hinge width and its slit pattern. The middle bears on
  // narrow ledges; only the terminal flats are relieved between the cheeks.
  let blank = boolean(
    [rect(0, ledge, length, gap)],
    [rect(guideLength + 0.3, 0, length - 2 * (guideLength + 0.3), width)],
    'union',
  );
  for (const x of [tabInset, length - tabInset - tabWidth]) {
    blank = boolean(blank, [rect(x, ledge - v.thickness, tabWidth, gap + 2 * v.thickness)], 'union');
  }
  blank.push(registrationHole(holeAt, width), registrationHole(length - holeAt, width));
  const kerfs = hingeCuts(blank, bend, v.thickness);
  if (!kerfs.length) return;
  const title = 'R' + v.radius;
  const marks = [
    ...label(title, flat / 2, 4),
    ...label('P' + v.pitch, flat / 2, 8),
    ...label('S' + v.slit, flat / 2, width - 8),
    ...label('B' + v.bridge, flat / 2, width - 4),
    ...label(v.stock, length - flat / 2, 4),
    ...label(v.thickness + ' mm', length - flat / 2, 8),
    ...label(v.angle + ' deg', length - flat / 2, width - 4),
  ];
  for (const x of witnessRows) {
    for (const lane of staircaseLanes(width)) {
      marks.push([
        {X: x, Y: lane.middle - 0.9},
        {X: x, Y: lane.middle + 0.9},
      ]);
    }
  }
  return {name: title + ' tabbed strip', paths: blank, kerfs, marks};
}

export function bendCoupon(v: BendTrial, allowance = 0) {
  const strip = markedStrip(v);
  if (!strip) return;
  const {gauge, lip, stop, keeper} = formerProfile(v, allowance);
  const title = 'R' + v.radius;
  // Cut both cheeks score-side up. Reflect only the cut contours and label
  // position so the lettering reads normally on both outside faces.
  function cheek(mirrored: boolean) {
    const sign = mirrored ? -1 : 1;
    const paths = mirrored ? gauge.map((ring) => ring.map(({X, Y}) => ({X: -X, Y})).reverse()) : gauge;
    return place(
      {
        name: title + ' former',
        paths,
        marks: lip >= 3 ? label(title, (-sign * flat) / 2, -v.radius + lip / 2) : [],
      },
      0,
      0,
      (-sign * v.angle) / 2,
    );
  }
  const former = cheek(false);
  const opposite = cheek(true);
  const box = bounds(former.paths);
  const clearance = offset(former.paths, 2);
  let shift = Math.min(box.h + 2, (lip + v.thickness + 6) / Math.cos((v.angle * Math.PI) / 360));
  let second = place(opposite, 0, shift);
  while (shift < box.h + 2 && boolean(clearance, second.paths, 'intersection').length) {
    shift = Math.min(box.h + 2, shift + 1);
    second = place(opposite, 0, shift);
  }
  const backstop = {name: title + ' backstop', paths: stop};
  const clip = place(
    {name: 'Removable keeper', paths: keeper},
    bounds(stop).x + bounds(stop).w + 2 - bounds(keeper).x,
    bounds(stop).y - bounds(keeper).y,
  );
  return couponSvg(v.stock + ' ' + v.thickness + ' mm', [[strip], [former, second], [backstop, clip]]);
}

export function fixtureWidth(thickness: number) {
  return Math.max(37, 2 * thickness + 16);
}

const witnessX = 19; // On the first flat, clear of the hole, labels and hinge.
const lanePitch = 3.5;
const stairCount = 10;
const stairRise = 0.1;
// One full staircase separates the rows, so each dash crosses the edge at a distinct threshold.
const witnessRows = Array.from({length: 4}, (_, i) => witnessX + i * stairCount * stairRise);
export const witnessCount = witnessRows.length * stairCount;

function staircaseLanes(width: number) {
  const margin = (width - stairCount * lanePitch) / 2;
  return Array.from({length: stairCount}, (_, i) => ({
    middle: margin + (i + 0.5) * lanePitch,
    start: i === 0 ? 0 : margin + i * lanePitch,
    end: i === stairCount - 1 ? width : margin + (i + 1) * lanePitch,
    offset: (i + 0.5 - stairCount / 2) * stairRise,
  }));
}

// With all or none showing the reading is unbounded on one side.
export function staircaseCorrection(count: number) {
  if (!Number.isInteger(count) || count <= 0 || count >= witnessCount) return NaN;
  return Number(((count - stairCount / 2) * stairRise).toFixed(2));
}

export function staircaseWrapCoupon(v: BendTrial, side: WrapSide) {
  const {gap: width} = jigDimensions(v.thickness);
  const length = 2 * flat + wrapArcLength(v, side);
  // With the far hole registered, excess wrap length shifts the stepped edge toward +X.
  // Half-step thresholds keep the witness strokes clear of the edge at each nominal reading.
  const steps = staircaseLanes(width).flatMap((lane) => {
    const x = witnessX + lane.offset;
    return [
      {X: x, Y: lane.start},
      {X: x, Y: lane.end},
    ];
  });
  const outline = [{X: length, Y: 0}, {X: length, Y: width}, ...steps.reverse()];
  const name = side + ' staircase R' + v.radius;
  const wrap = {name, paths: [outline, registrationHole(length - holeAt, width)]};
  return couponSvg(name, [[wrap]]);
}

export function verificationWrapCoupon(v: BendTrial, wrap: WrapTest) {
  const {gap: width} = jigDimensions(v.thickness);
  const length = 2 * flat + wrapArcLength(v, wrap.side, wrap.gap);
  const paths = [
    rect(0, 0, length, width),
    registrationHole(holeAt, width),
    registrationHole(length - holeAt, width),
  ];
  const name = wrap.facing + ' · ' + wrap.side + ' verification R' + v.radius + ' · ' + wrap.gap + ' mm';
  return couponSvg(name, [[{name, paths}]]);
}
