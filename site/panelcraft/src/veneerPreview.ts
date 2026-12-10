import type {FaceCorrection} from './bends';
import {bendGeometry} from './bendGeometry';
import {facePaths, type Bend} from './bends';
import * as T from 'three';
import {bounds, components, pathData} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {compile} from '../../inlayfit/src/fabrication';
import type {InlayProject, Stock} from '../../inlayfit/src/model';
import {stockGrain} from '../../inlayfit/src/wood';
import {boardOutline, moveInlayRegions, type PanelSide} from './panelInlays';

async function grain(stock: Stock) {
  const url = stockGrain(stock);
  if (!url) return;
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } catch {
    return;
  }
}

// Composite the same stock samples, grain rotations and clearances as the InlayFit board.
async function paint(design: InlayProject, width: number, height: number, panelOutline: Paths) {
  const canvas = document.createElement('canvas');
  const scale = 1024 / Math.max(width, height);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width / width, canvas.height / height);
  const base = {...design.base, width, height};
  const materials = [base, ...design.stocks];
  const images = await Promise.all(materials.map(grain));
  const samples = new Map(materials.map((stock, i) => [stock.id, images[i]]));
  function fill(stock: Stock, placement = new DOMMatrix()) {
    const image = samples.get(stock.id);
    if (!image) return stock.color;
    const pattern = ctx.createPattern(image, 'repeat');
    pattern?.setTransform(placement.scale(stock.width / image.width, stock.height / image.height));
    return pattern ?? stock.color;
  }
  ctx.fillStyle = fill(base);
  ctx.fillRect(0, 0, width, height);
  const geometry = compile({...design, base, panelOutline});
  ctx.fillStyle = '#362b25';
  ctx.fill(new Path2D(pathData(geometry.openings)), 'evenodd');
  for (const {region, stock, finished, visible} of geometry.parts) {
    const placement = new DOMMatrix()
      .translate(region.shape.x, region.shape.y)
      .rotate(region.grain)
      .translate(-region.stockX, -region.stockY);
    ctx.fillStyle = fill(stock, placement);
    ctx.fill(new Path2D(pathData(finished.length ? finished : visible)), 'evenodd');
  }
  return canvas;
}
const cache = new WeakMap<InlayProject, {outline: string; image: Promise<HTMLCanvasElement>}>();
export function veneerImage(design: InlayProject, paths: Paths, side: PanelSide, offset = {x: 0, y: 0}) {
  const outline = boardOutline(paths, side);
  const signature = JSON.stringify([offset, pathData(outline)]);
  const previous = cache.get(design);
  if (previous?.outline === signature) return previous.image;
  const {w, h} = bounds(paths);
  const image = paint(moveInlayRegions(design, offset), w, h, outline);
  cache.set(design, {outline: signature, image});
  return image;
}
export function veneerGeometry(paths: Paths, side: PanelSide, thickness: number, bend?: Bend, correction: FaceCorrection = 0) {
  const b = bounds(paths);
  const ring = (r: Paths[number]) => r.map((p) => new T.Vector2(p.X, p.Y));
  const shapes = components(paths).map(([outer, ...holes]) => {
    const shape = new T.Shape(ring(outer));
    shape.holes = holes.map((h) => new T.Path(ring(h)));
    return shape;
  });
  const geo = new T.ShapeGeometry(shapes);
  const pos = geo.getAttribute('position'),
    uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - b.x) / b.w,
      y = (pos.getY(i) - b.y) / b.h;
    uv.setXY(i, side === 'front' ? x : 1 - x, 1 - y);
  }
  if (side === 'front') {
    const index = geo.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const first = index.getX(i);
      index.setX(i, index.getX(i + 1));
      index.setX(i + 1, first);
    }
    geo.computeVertexNormals();
  }
  geo.translate(0, 0, side === 'front' ? -thickness - 0.01 : 0.01);
  return bend
    ? bendGeometry(geo, bend, thickness, {
        front: side === 'front',
        paths: facePaths(paths, bend, thickness, side === 'front', correction),
        correction,
      })
    : geo;
}