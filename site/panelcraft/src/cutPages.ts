import {bounds, clipLines, pathData} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {consume, type Rect} from '../../shared/free-rectangles';
import type {Scene} from './model';
import {clipScore, type ScoreLines} from './scoring';
import {fitsArea, type WorkArea} from './panelSplits';

type PieceRef = {id: string; section: string};
type Item = PieceRef & {name: string; stock: string; paths: Paths; kerfs: Paths; scores: ScoreLines[]};
type Sheet = {stock: string; items: Item[]};
type Oversized = PieceRef & {width: number; height: number};
export type CutLayout = WorkArea & {sheets: Sheet[]; oversized: Oversized[]};
const gap = 2; // Space between neighbouring cut paths in millimetres.

function cutItems(scene: Scene, only?: PieceRef): Item[] {
  return scene.pieces.flatMap(({part, paths, scores, kerfs = []}) => {
    if ((part.kind !== 'panel' && part.kind !== 'shelf') || (only && only.id !== part.id)) return [];
    const leaves = scene.splits.get(part.id)?.leaves ?? [{id: '', paths}];
    return leaves
      .filter((leaf) => (!only || only.section === leaf.id) && leaf.paths.length)
      .map((leaf) => ({
        id: part.id,
        section: leaf.id,
        name: leaf.id ? part.name + ' · ' + leaf.id : part.name,
        stock: part.stock + ' · ' + part.thickness + ' mm',
        paths: leaf.paths,
        kerfs: leaf.id ? clipLines(kerfs, leaf.paths) : kerfs,
        scores: leaf.id
          ? scores.map((score) => ({...score, paths: clipScore(score, leaf.paths)}))
          : scores,
      }));
  });
}
function place(item: Item, b: Rect, x: number, y: number, rotated: boolean): Item {
  const move = (paths: Paths) =>
    paths.map((path) =>
      path.map((p) =>
        rotated ? {X: x + (b.y + b.h - p.Y), Y: y + (p.X - b.x)} : {X: x + (p.X - b.x), Y: y + (p.Y - b.y)}
      )
    );
  return {
    ...item,
    paths: move(item.paths),
    kerfs: move(item.kerfs),
    scores: item.scores.map((s) => ({...s, paths: move(s.paths)})),
  };
}
type PackingSheet = Sheet & {free: Rect[]};
function placement(sheet: PackingSheet, box: Rect, allowRotation: boolean) {
  let best: {space: Rect; rotated: boolean; width: number; height: number; waste: number} | undefined;
  for (const space of sheet.free) {
    for (const rotated of allowRotation ? [false, true] : [false]) {
      const width = (rotated ? box.h : box.w) + gap;
      const height = (rotated ? box.w : box.h) + gap;
      if (!fitsArea(width, height, {width: space.w, height: space.h})) continue;
      const waste = Math.min(space.w - width, space.h - height);
      if (!best || waste < best.waste) best = {space, rotated, width, height, waste};
    }
  }
  return best;
}
export function cutSheets(scene: Scene, only?: PieceRef): CutLayout {
  const items = cutItems(scene, only);
  if (only) {
    const item = items[0];
    if (!item) throw Error('Choose a cut piece.');
    const b = bounds(item.paths);
    return {
      width: b.w,
      height: b.h,
      oversized: [],
      sheets: [{stock: item.stock, items: [place(item, b, 0, 0, false)]}],
    };
  }
  const area = scene.workArea;
  const allowRotation = area.allowRotation !== false;
  const groups = new Map<string, PackingSheet[]>();
  const oversized: Oversized[] = [];
  const parts = items
    .map((item) => ({item, box: bounds(item.paths)}))
    .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  for (const {item, box} of parts) {
    if (!fitsArea(box.w, box.h, area) && !(allowRotation && fitsArea(box.h, box.w, area))) {
      oversized.push({id: item.id, section: item.section, width: box.w, height: box.h});
      continue;
    }
    const group = groups.get(item.stock) ?? [];
    groups.set(item.stock, group);
    let sheet: PackingSheet | undefined;
    let spot: ReturnType<typeof placement>;
    for (const candidate of group) {
      spot = placement(candidate, box, allowRotation);
      if (spot) {
        sheet = candidate;
        break;
      }
    }
    if (!sheet || !spot) {
      // The trailing gap may extend past the edge. An exact stock-sized part therefore fits.
      sheet = {stock: item.stock, items: [], free: [{x: 0, y: 0, w: area.width + gap, h: area.height + gap}]};
      group.push(sheet);
      spot = placement(sheet, box, allowRotation)!;
    }
    const {x, y} = spot.space;
    sheet.items.push(place(item, box, x, y, spot.rotated));
    sheet.free = consume(sheet.free, {x, y, w: spot.width, h: spot.height});
  }
  return {...area, sheets: [...groups.values()].flat().map(({stock, items}) => ({stock, items})), oversized};
}

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]!
  );
function layer(name: string, paths: string, attrs = '') {
  return paths
    ? '<g inkscape:groupmode="layer" inkscape:label="' + escape(name) + '" ' + attrs + '>' + paths + '</g>'
    : '';
}
export function pageSvg(layout: CutLayout, index: number, pass: 'front' | 'back' = 'front') {
  const {width, height} = layout;
  const page = layout.sheets[index];
  if (!page) throw Error('Choose a stock page.');
  const taggedPath = (paths: Paths, name: string, closed: boolean, attrs = '') =>
    paths.length
      ? '<path d="' + pathData(paths, closed) + '"' + attrs + '><title>' + escape(name) + '</title></path>'
      : '';
  const scores = page.items
    .map((item) => {
      const marks = item.scores.filter((s) => s.face === (pass === 'back' ? -1 : 1));
      const lines = marks.filter(mark => !mark.filled).flatMap(mark => mark.paths);
      const fills = marks.filter(mark => mark.filled).map(mark =>
        taggedPath(mark.paths, item.name, true, ' fill="#0000ff" fill-rule="evenodd" stroke="none"')).join('');
      return taggedPath(lines, item.name, false) + fills;
    })
    .join('');
  const cuts =
    pass === 'front' ? page.items.map((item) => taggedPath(item.paths, item.name, true)).join('') : '';
  const scoreLayer = layer(
    pass === 'front' ? 'Score front' : 'Score back',
    scores,
    'stroke="#0000ff"' + (pass === 'back' ? ' transform="translate(' + width + ' 0) scale(-1 1)"' : '')
  );
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="' +
    width +
    'mm" height="' +
    height +
    'mm" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" fill="none" stroke="#ff0000" stroke-width="0.01">' +
    layer(
      page.stock,
      scoreLayer +
        (pass === 'front'
          ? layer('Kerf bends', page.items.map((item) => taggedPath(item.kerfs, item.name, false)).join(''))
          : '') +
        layer('Cut', cuts)
    ) +
    '</svg>'
  );
}
export function exportSvg(scene: Scene, pass: 'front' | 'back' = 'front', only?: PieceRef | {page: number}) {
  const blocking = scene.issues.find((i) => !i.clearance);
  if (blocking) throw Error(blocking.message);
  return pageSvg(
    cutSheets(scene, only && 'id' in only ? only : undefined),
    only && 'page' in only ? only.page : 0,
    pass
  );
}
export function sheetFilename(layout: CutLayout, page: number, pass: 'front' | 'back') {
  return (
    'panelcraft-' +
    String(page + 1).padStart(2, '0') +
    '-' +
    layout.sheets[page].stock.replace(' · ', '-').replace(/ mm$/, 'mm') +
    (pass === 'back' ? '-back-scores' : '') +
    '.svg'
  );
}
export function hasScores(sheet: Sheet, face: 1 | -1) {
  return sheet.items.some((item) => item.scores.some((mark) => mark.face === face && mark.paths.length));
}
