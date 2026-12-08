import {bounds, rect, transform} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import type {CutLayout} from './cutPages';
import {compile, makePart, type Part} from './model';
import {markContours} from './scoring';

export function fitAllowances(first: number, step: number) {
  return Array.from({length: 7}, (_, i) => Number((first - i * step).toFixed(2)));
}

// Use the production mounting joint. Held horizontally, its tabbed member is
// the common base. The receiving members stand vertically, one at a time.
export function fitTestSheet(thickness: number, allowances: number[], material: Part['stock'] = 'Birch'): CutLayout {
  const width = 25;
  const wallHeight = Math.max(10, thickness + Math.max(0, ...allowances) + 7);
  const wall = makePart('Wall', [rect(0, 0, width, wallHeight)], width, wallHeight, null);
  const base = makePart('Base', [rect(0, 0, width, 10)], width, 10, wall.id);
  wall.thickness = base.thickness = thickness;
  base.stock = wall.stock = material;
  base.v = 1.5;
  const stock = material + ' · ' + thickness + ' mm';
  const items: CutLayout['sheets'][number]['items'] = [];
  const rowHeight = Math.max(10 + thickness, wallHeight) + 2;
  function place(paths: Paths, name: string, label: string, labelY: number) {
    const box = bounds(paths);
    const x = 1 + (items.length % 4) * (width + 2);
    const y = 1 + Math.floor(items.length / 4) * rowHeight;
    const scores = markContours({kind: 'label', text: label, size: 2, face: 1});
    items.push({
      id: name, section: '', name, stock, kerfs: [],
      paths: transform(paths, {x: x - box.x, y: y - box.y, rotation: 0}),
      scores: [{face: 1, source: name, paths: transform(scores, {x: x + width / 2, y: y + labelY, rotation: 0})}],
    });
  }
  allowances.forEach((allowance, i) => {
    const scene = compile({version: 1, parts: [wall, base], stockFits: [{stock: material, thickness, allowance}]});
    if (i === 0) {
      place(scene.byId.get(base.id)!.paths, 'Base', thickness + ' mm', 7);
      const name = markContours({kind: 'label', text: material, size: 2, face: 1});
      items[0].scores.push({face: 1, source: 'Material', paths: transform(name, {x: 1 + width / 2, y: 4, rotation: 0})});
    }
    const label = (i + 1) + '  ' + allowance.toFixed(2);
    place(scene.byId.get(wall.id)!.paths, label, label, 2);
  });
  const box = bounds(items.flatMap((item) => item.paths));
  return {width: box.w + 2, height: box.h + 2, oversized: [], sheets: [{stock, items}]};
}
