import { boolean, bounds, components, filledShapeOutline, offset, pathData, rect, transform } from '../../cutcharm/src/geometry';
import { singleText } from '../../cutcharm/src/single-line-text';
import type { Paths } from '../../cutcharm/src/model';
import type { InlayProject, Region, Stock } from './model';
import { zipFiles } from '../../slicestack/src/export/zip';

export const stockRect = (stock: Pick<Stock, 'width' | 'height'>) => [rect(0, 0, stock.width, stock.height)];
const shifted = (paths: Paths, amount: number) => Math.abs(amount) < .0001 || !paths.length ? paths : offset(paths, amount);
const geometrySignature = (paths: Paths) => components(paths).map(group => group.length).sort().join(',');

export function toStock(paths: Paths, region: Region, x = region.stockX, y = region.stockY) {
  return transform(transform(paths, { x: -region.shape.x, y: -region.shape.y, rotation: 0 }),
    { x, y, rotation: -region.grain });
}

export interface InlayPart {
  region: Region;
  stock: Stock;
  visible: Paths;
  finished: Paths;
  cut: Paths;
  onStock: Paths;
}
export interface InlayGeometry {
  openings: Paths;
  baseCut: Paths;
  parts: InlayPart[];
  issues: { message: string; name?: string }[];
}

export function compile(project: InlayProject): InlayGeometry {
  const issues: InlayGeometry['issues'] = [];
  if (project.mode === 'cnc' && project.depth >= project.base.thickness)
    issues.push({ message: 'Pocket depth must be less than the base thickness.' });
  let openings: Paths = [];
  const parts: InlayPart[] = [];
  for (const region of [...project.regions].reverse()) {
    const source = filledShapeOutline(region.shape);
    const onPanel = project.panelOutline ? boolean(source, project.panelOutline, 'intersection') : source;
    const visible = boolean(onPanel, openings, 'difference');
    if (!visible.length) continue;
    const stock = project.stocks.find(material => material.id === region.stockId)!;
    const finished = shifted(visible, -project.clearance);
    const cut = shifted(finished, stock.kerf / 2);
    if (!finished.length || !cut.length || geometrySignature(cut) !== geometrySignature(visible) || geometrySignature(finished) !== geometrySignature(visible))
      issues.push({ message: 'Clearance or kerf changes the outline of {name}.', name: region.shape.name });
    parts.unshift({ region, stock, visible, finished, cut, onStock: toStock(cut, region) });
    openings = boolean(openings, visible);
  }
  const panelBase = project.panelOutline && boolean(project.panelOutline, openings, 'difference');
  const baseCut = project.mode === 'cnc' ? openings : panelBase
    ? shifted(panelBase, project.base.kerf / 2) : shifted(openings, -project.base.kerf / 2);
  const inner = [rect(.25, .25, project.base.width - .5, project.base.height - .5)];
  if (!project.panelOutline && openings.length && boolean(openings, inner, 'difference').length)
    issues.push({ message: 'Move the artwork away from the edge of the base.' });
  if (geometrySignature(baseCut) !== geometrySignature(project.mode === 'laser' && panelBase ? panelBase : openings))
    issues.push({ message: 'Base kerf changes the number of openings. Reduce kerf or enlarge the artwork.' });
  const envelopes = parts.map(part => shifted(part.onStock, part.stock.kerf / 2));
  for (const [i, part] of parts.entries()) {
    if (boolean(envelopes[i], stockRect(part.stock), 'difference').length)
      issues.push({ message: '{name} extends past its stock.', name: part.region.shape.name });
    if (parts.slice(0, i).some((earlier, j) => earlier.stock.id === part.stock.id &&
      boolean(envelopes[j], envelopes[i], 'intersection').length)) {
      issues.push({ message: '{name} overlaps another cut on its stock.', name: part.region.shape.name });
    }
  }
  return { openings, baseCut, parts, issues };
}

/** A starting layout that preserves grain direction and keeps the physical
 * stock coordinates. Manual placements remain independent of the artwork. */
export function arrange(project: InlayProject, stockId?: string): InlayProject {
  const { parts } = compile(project);
  const positions = new Map<string, { stockX: number; stockY: number }>();
  for (const stock of project.stocks) {
    if (stockId && stock.id !== stockId) continue;
    let x = 4, y = 4, row = 0;
    for (const { region, cut } of parts.filter(part => part.stock.id === stock.id && part.cut.length)) {
      const b = bounds(toStock(cut, region, 0, 0));
      if (x + b.w > stock.width - 4 && x > 4) {
        x = 4; y += row + 4; row = 0;
      }
      positions.set(region.shape.id, { stockX: x - b.x, stockY: y - b.y });
      x += b.w + 4;
      row = Math.max(row, b.h);
    }
  }
  return { ...project, regions: project.regions.map(region => ({ ...region, ...positions.get(region.shape.id) })) };
}

const xml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
const cut = (paths: Paths, fill = 'none') => `<path d="${pathData(paths)}" fill="${fill}" fill-rule="evenodd" stroke="#ff0000" stroke-width="0.1"/>`;
const mark = (paths: Paths) => `<path d="${pathData(paths, false)}" fill="none" stroke="#0000ff" stroke-width="0.1"/>`;
const guide = (width: number, height: number) => `<g id="guide-do-not-cut" fill="none" stroke="#808080" stroke-width="0.12"><rect width="${width}" height="${height}"/></g>`;
const sheetSvg = (width: number, height: number, title: string, content: string, notes = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}"><title>${xml(title)}</title><desc>${xml(notes)}</desc>${content}</svg>`;

export function fabricationNotes(project: InlayProject, geometry: InlayGeometry): string[] {
  const notes: string[] = [];
  if (project.mode === 'laser' && components(geometry.openings).some(group => group.length > 1))
    notes.push('Some openings leave loose islands in the base. Assemble them on a backer or use CNC pockets.');
  const recess = project.mode === 'cnc' ? project.depth : project.base.thickness;
  if (geometry.parts.some(part => Math.abs(part.stock.thickness - recess) > .05))
    notes.push('Some inserts differ in thickness from the recess. Plan to sand or shim them for a flush surface.');
  return notes;
}

export function jobSheets(project: InlayProject, geometry: InlayGeometry) {
  const base = project.base;
  const pocket = project.mode === 'cnc';
  const baseFile = {
    name: pocket ? 'base-pockets.svg' : 'base-openings.svg',
    contents: sheetSvg(base.width, base.height, base.name,
      (pocket && project.panelOutline ? '<g id="panel-outline">'+cut(project.panelOutline)+'</g>' : '') +
      (project.guide ? guide(base.width, base.height) : '') +
      `<g id="${pocket ? 'pocket-boundaries' : 'cut-openings'}">${cut(geometry.baseCut, pocket ? '#dba462' : 'none')}</g>`,
      pocket ? `Nominal pocket boundaries, depth ${project.depth} mm. Set depth and cutter compensation in CAM.`
        : `Laser centerlines. Measured base kerf ${base.kerf} mm. Origin is the top left of the stock.`),
  };
  return [baseFile, ...project.stocks.flatMap((stock, index) => {
    const parts = geometry.parts.filter(part => part.stock.id === stock.id);
    if (!parts.length) return [];
    return [{
      name: `insert-stock-${index + 1}.svg`,
      contents: sheetSvg(stock.width, stock.height, stock.name,
        (project.guide ? guide(stock.width, stock.height) : '') + parts.map(part =>
          `<g><title>${xml(part.region.shape.name)}</title>${cut(part.onStock)}</g>`).join(''),
        `Laser centerlines. Kerf ${stock.kerf} mm. Origin is the top left of the stock.`),
    }];
  })];
}

export function exportJob(project: InlayProject, geometry: InlayGeometry) {
  if ((!geometry.parts.length && !project.panelOutline) || geometry.issues.length) throw Error('Review the cut layout before exporting.');
  const stockSettings = ({ name, thickness, kerf, width, height }: Stock) => ({ name, thickness, kerf, width, height });
  return zipFiles([...jobSheets(project, geometry), { name: 'job-settings.json', contents: JSON.stringify({
    project: project.name, units: 'mm', origin: 'top-left of each stock', clearancePerEdge: project.clearance,
    mode: project.mode, notes: fabricationNotes(project, geometry), pocketDepth: project.mode === 'cnc' ? project.depth : undefined, stockGuide: project.guide,
    base: stockSettings(project.base), inserts: project.stocks.map(stockSettings),
  }, null, 2) }]);
}

export const couponSizes = {
  base: { width: 28, height: 28 },
  inserts: { width: 76, height: 52 },
};
const openingWidth = 16;
export const couponClearances = (start: number, step: number) =>
  Array.from({ length: 6 }, (_, index) => +Math.max(-.3, Math.min(1, start + index * step)).toFixed(3));

export function makeCoupon(project: InlayProject, stock: Stock, clearances: number[]) {
  const labels: Paths = [], inserts: Paths = [];
  const halfWidth = openingWidth / 2;
  const base = shifted([rect(6, 6, openingWidth, openingWidth)], -project.base.kerf / 2);
  for (const [index, clearance] of clearances.entries()) {
    const x = 6 + (index % 3) * 24, y = 6 + Math.floor(index / 3) * 24;
    const outline = [rect(x, y, openingWidth, openingWidth)];
    inserts.push(...shifted(outline, stock.kerf / 2 - clearance));
    // A small score inside the insert keeps the number with the loose part.
    labels.push(...transform(singleText(String(index + 1)), { x: x + halfWidth, y: y + halfWidth, rotation: 0, scale: .23 }));
  }
  return { base, inserts, labels };
}

export function exportCoupon(project: InlayProject, stock: Stock, clearances: number[]) {
  const coupon = makeCoupon(project, stock, clearances);
  return zipFiles([
    { name: 'fit-test-opening.svg', contents: sheetSvg(couponSizes.base.width, couponSizes.base.height, project.base.name,
      cut(coupon.base), 'One opening for all numbered inserts. Red cuts.') },
    { name: 'fit-test-inserts.svg', contents: sheetSvg(couponSizes.inserts.width, couponSizes.inserts.height, stock.name,
      mark(coupon.labels) + cut(coupon.inserts), 'Score the blue numbers first, then cut the red outlines.') },
    { name: 'fit-test-values.json', contents: JSON.stringify({
      openingWidthMm: openingWidth, base: project.base.name, insert: stock.name, clearancesMm: clearances,
    }, null, 2) },
  ]);
}
