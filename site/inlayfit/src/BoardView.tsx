import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { bounds, localOutline, pathData } from '../../cutcharm/src/geometry';
import { useSvgView } from '../../shared/useSvgView';
import { hasResizableAxes, MAX_SHAPE_SIZE, MIN_SHAPE_SIZE, shapeAspect, type Paths, type Point as Vertex, type ShapeLayer } from '../../cutcharm/src/model';
import { toStock, type InlayGeometry, type InlayPart } from './fabrication';
import type { InlayProject, Region, Stock } from './model';
import { stockGrain } from './wood';
import { t } from './i18n';

type Point = { x: number; y: number };
export type Placement = Point & { grain?: number; shape?: Partial<Pick<ShapeLayer, 'size' | 'aspect' | 'rotation'>> };
type DesignHandle = 'resize' | 'rotate';
type Drag = { id: string; pointer: number; start: Point; moved: boolean } & (
  { kind: 'move'; mode: 'design' | 'stock'; origin: Point } |
  { kind: 'rotate'; region: Region; center: Vertex; pivot: Vertex } |
  { kind: 'design-handle'; handle: DesignHandle; shape: ShapeLayer; center: Point }
);

function turn(point: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180;
  const c = Math.cos(radians), s = Math.sin(radians);
  return { x: c * point.x - s * point.y, y: s * point.x + c * point.y };
}

function transformDesign(drag: Extract<Drag, { kind: 'design-handle' }>, point: Point): Placement {
  const { shape, center, start } = drag;
  const offset = turn(center, shape.rotation);
  const pivot = { x: shape.x + offset.x, y: shape.y + offset.y };
  const u = { x: start.x - pivot.x, y: start.y - pivot.y };
  const v = { x: point.x - pivot.x, y: point.y - pivot.y };
  if (drag.handle === 'rotate') {
    const angle = (Math.atan2(v.y, v.x) - Math.atan2(u.y, u.x)) * 180 / Math.PI;
    const rotation = +(((shape.rotation + angle + 900) % 360) - 180).toFixed(2);
    const rotated = turn(center, rotation);
    return { x: pivot.x - rotated.x, y: pivot.y - rotated.y, shape: { rotation } };
  }
  const limitSize = (n: number) => +Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_SIZE, n)).toFixed(2);
  if (hasResizableAxes(shape) && shape.uniformScaling === false) {
    const delta = turn({ x: point.x - start.x, y: point.y - start.y }, -shape.rotation);
    const size = limitSize(shape.size + 2 * delta.x);
    return { x: shape.x, y: shape.y, shape: { size, aspect: shapeAspect(size, shape.size * shape.aspect + 2 * delta.y) } };
  }
  const size = limitSize(shape.size * Math.hypot(v.x, v.y) / Math.max(.001, Math.hypot(u.x, u.y)));
  return { x: pivot.x - offset.x * size / shape.size, y: pivot.y - offset.y * size / shape.size, shape: { size } };
}

function rotationHandle({ region, cut }: InlayPart, gap: number) {
  const { x, y, w, h } = bounds(cut);
  const center = { X: x + w / 2, Y: y + h / 2 };
  const [[pivot, edge, handle]] = toStock([[center, { X: center.X, Y: y }, { X: center.X, Y: y - gap }]], region);
  return { center, pivot, edge, handle };
}

function RotateGrip({ x, y, scale, stock = false }: Point & { scale: number; stock?: boolean }) {
  const title = t(stock ? 'Rotate on stock' : 'Rotate shape');
  return <g data-stock-rotation={stock ? '' : undefined} data-design-handle={stock ? undefined : 'rotate'}
    aria-label={title} transform={`translate(${x} ${y}) scale(${scale})`}>
    <title>{title}</title>
    <path className="inlay-rotation-hit" d="M-.01 0H.01" vectorEffect="non-scaling-stroke"/>
    <circle className="inlay-rotation-grip" r={3.1} vectorEffect="non-scaling-stroke"/>
    <path className="inlay-rotation-icon" d="M1.5 -.65A1.65 1.65 0 1 0 1.5 .75M1.5 -1.65V-.65H.45"
      vectorEffect="non-scaling-stroke" pointerEvents="none"/>
  </g>;
}

function Grain({ stock, id, transform, stockTexture }: {
  stock: Stock; id: string; transform?: string; stockTexture?: string;
}) {
  return <pattern id={id} width={stock.width} height={stock.height} patternUnits="userSpaceOnUse" patternTransform={transform}>
    <rect width={stock.width} height={stock.height} fill={stock.color}/>
    {stockTexture && <image href={stockTexture} width={stock.width} height={stock.height} preserveAspectRatio="none"/>}
  </pattern>;
}

export function BoardView({ project, geometry, stock, mode, selected, onSelect, onPlace, onFinish }: {
  project: InlayProject; geometry: InlayGeometry; stock: Stock; mode: 'design' | 'stock' | 'cut';
  selected?: string; onSelect: (id: string) => void;
  onPlace: (id: string, mode: 'design' | 'stock', point: Placement, draft: boolean) => void;
  onFinish: (save: boolean) => void;
}) {
  const view = useSvgView();
  const drag = useRef<Drag | undefined>(undefined);
  const [grain, setGrain] = useState<Record<string, string | undefined>>({});
  const { base, stocks } = project;
  useEffect(() => {
    if (mode === 'cut') return;
    const frame = window.requestAnimationFrame(() => setGrain(Object.fromEntries(
      (mode === 'design' ? [base, ...stocks] : [stock]).map(item => [item.id, stockGrain(item)]),
    )));
    return () => window.cancelAnimationFrame(frame);
  }, [base, stocks, stock, mode]);
  const material = mode === 'design' ? base : stock;
  const isBase = material.id === base.id;
  const span = Math.max(material.width, material.height);
  const pad = span * .11;
  const w = material.width + pad * 2, h = material.height + pad * 2;
  const camera = view.camera;
  const step = span > 185 ? 25 : span > 85 ? 20 : 10;
  const horizontal = Array.from({ length: Math.floor(material.width / step) + 1 }, (_, index) => index * step);
  const vertical = Array.from({ length: Math.floor(material.height / step) }, (_, index) => (index + 1) * step);
  const labelSize = span * .019;
  const handleScale = span / (180 * camera.zoom);
  const selectedCut = mode === 'stock' && geometry.parts.find(part =>
    part.stock.id === stock.id && part.region.shape.id === selected && part.cut.length);
  const rotation = selectedCut ? rotationHandle(selectedCut, handleScale * 9) : undefined;

  const designShape = mode === 'design' ? project.regions.find(r => r.shape.id === selected)?.shape : undefined;
  const selection = useMemo(() => {
    if (!designShape) return;
    const outline = localOutline(designShape);
    if (!outline.length) return;
    const box = bounds(outline);
    return { box, path: pathData(outline), center: { x: box.x + box.w / 2, y: box.y + box.h / 2 },
      transform: `translate(${designShape.x} ${designShape.y}) rotate(${designShape.rotation})` };
  }, [designShape]);

  function svgPoint(event: PointerEvent<SVGSVGElement>): Point {
    const matrix = event.currentTarget.getScreenCTM();
    const point = new DOMPoint(event.clientX, event.clientY);
    return matrix ? point.matrixTransform(matrix.inverse()) : point;
  }

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    const target = event.target as Element;
    const hitRotation = target.closest('[data-stock-rotation]');
    const designHandle = target.closest('[data-design-handle]')?.getAttribute('data-design-handle');
    const id = hitRotation || designHandle ? selected : target.closest('[data-region]')?.getAttribute('data-region');
    const region = project.regions.find(item => item.shape.id === id);
    if (!region || mode === 'cut' || event.button !== 0 || !event.isPrimary || drag.current || event.shiftKey) {
      if (!drag.current) view.svgProps.onPointerDown(event);
      return;
    }
    const gesture = { id: region.shape.id, pointer: event.pointerId, start: svgPoint(event), moved: false };
    if (selection && (designHandle === 'resize' || designHandle === 'rotate')) {
      drag.current = { ...gesture, kind: 'design-handle', handle: designHandle, shape: region.shape, center: selection.center };
    } else if (hitRotation && rotation) {
      drag.current = { ...gesture, kind: 'rotate', region, center: rotation.center, pivot: rotation.pivot };
    } else {
      const origin = mode === 'design' ? { x: region.shape.x, y: region.shape.y } : { x: region.stockX, y: region.stockY };
      onSelect(region.shape.id);
      drag.current = { ...gesture, kind: 'move', mode, origin };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (!active) { view.svgProps.onPointerMove(event); return; }
    if (active.pointer !== event.pointerId) return;
    const position = svgPoint(event);
    const dx = position.x - active.start.x, dy = position.y - active.start.y;
    if (!active.moved && Math.hypot(dx, dy) < .3 / camera.zoom) return;
    if (active.kind === 'design-handle') {
      onPlace(active.id, 'design', transformDesign(active, position), true);
    } else if (active.kind === 'rotate') {
      const { pivot, region } = active;
      const x = position.x - pivot.X, y = position.y - pivot.Y;
      if (Math.hypot(x, y) < handleScale * 2) return;
      const start = Math.atan2(active.start.y - pivot.Y, active.start.x - pivot.X);
      const turn = (Math.atan2(y, x) - start) * 180 / Math.PI;
      // The stock transform uses the inverse of the finished grain angle.
      const grain = +(((region.grain - turn + 540) % 360) - 180).toFixed(2);
      const [[offset]] = toStock([[active.center]], { ...region, grain }, 0, 0);
      onPlace(active.id, 'stock', { x: pivot.X - offset.X, y: pivot.Y - offset.Y, grain }, true);
    } else {
      onPlace(active.id, active.mode, { x: active.origin.x + dx, y: active.origin.y + dy }, true);
    }
    active.moved = true;
  }
  function finish(event: PointerEvent<SVGSVGElement>, save: boolean) {
    if (drag.current?.pointer === event.pointerId) {
      const moved = drag.current.moved;
      drag.current = undefined;
      if (moved) onFinish(save);
    } else view.svgProps.onPointerUp(event);
  }

  function drawPart(id: string, paths: Paths, fill: string, name: string) {
    return <path key={id} className={`inlay-part ${id === selected ? 'is-selected' : ''}`}
      data-region={id} aria-label={name} d={pathData(paths)} fill={fill} fillRule="evenodd" vectorEffect="non-scaling-stroke"
      onClick={mode === 'cut' ? () => onSelect(id) : undefined}><title>{name}</title></path>;
  }

  return <section className={`inlay-stage inlay-stage--${mode}`} aria-label={t('Artwork workspace')}>
    <div className="inlay-stage-bar">
      <div><strong>{mode === 'design' ? t('Finished inlay') : material.name}</strong>
        <span>{material.width} × {material.height} mm</span></div>
      <div className="inlay-zoom">
        <button type="button" className="suite-button" aria-label={t('Zoom out')} disabled={!view.canZoomOut} onClick={() => view.move(1 / 1.5)}>−</button>
        <button type="button" className="suite-button" onClick={view.fit}>{t('Fit')}</button>
        <button type="button" className="suite-button" aria-label={t('Zoom in')} disabled={!view.canZoomIn} onClick={() => view.move(1.5)}>+</button>
      </div>
    </div>
    <div className="inlay-canvas">
      <svg {...view.svgProps} viewBox={`${-pad + camera.x * w} ${-pad + camera.y * h} ${w / camera.zoom} ${h / camera.zoom}`}
        role="img" aria-label={t(mode === 'design' ? 'Inlay design preview' : mode === 'stock' ? 'Stock placement preview' : 'Cut layout preview')}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event => finish(event, true)}
        onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}
        onKeyDown={event => {
          const region = project.regions.find(item => item.shape.id === selected);
          const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
          if (!movement || !region || mode === 'cut' || (mode === 'stock' && region.stockId !== stock.id) || event.altKey) {
            view.svgProps.onKeyDown(event); return;
          }
          event.preventDefault();
          const scale = event.shiftKey ? 5 : .5;
          onPlace(region.shape.id, mode, { x: (mode === 'design' ? region.shape.x : region.stockX) + movement[0] * scale,
            y: (mode === 'design' ? region.shape.y : region.stockY) + movement[1] * scale }, false);
        }}>
        <defs>
          {project.panelOutline && <clipPath id="inlay-panel-clip"><path d={pathData(project.panelOutline)} clipRule="evenodd"/></clipPath>}
          {mode !== 'cut' && <Grain stock={material} id="inlay-board-grain" stockTexture={grain[material.id]}/>}
          {mode === 'design' && geometry.parts.map(({ region, stock }) => <Grain key={region.shape.id} stock={stock}
            id={`inlay-grain-${region.shape.id}`} stockTexture={grain[stock.id]}
            transform={`translate(${region.shape.x} ${region.shape.y}) rotate(${region.grain}) translate(${-region.stockX} ${-region.stockY})`}/>)}
        </defs>
        {isBase && project.panelOutline ?
          <path className="inlay-board" d={pathData(project.panelOutline)} fillRule="evenodd"
            fill={mode === 'cut' ? 'var(--sheet)' : 'url(#inlay-board-grain)'}/> :
        <rect className="inlay-board" width={material.width} height={material.height}
          fill={mode === 'cut' ? 'var(--sheet)' : 'url(#inlay-board-grain)'}/>}
        <g className="inlay-dimensions" fontSize={labelSize} pointerEvents="none">
          {horizontal.map(value => <g key={value}><path d={`M${value} 0v${-1.6}`}/><text x={value} y={-3} textAnchor="middle">{value}</text></g>)}
          {vertical.map(value => <g key={value}><path d={`M0 ${value}h-1.6`}/><text x={-3} y={value} dominantBaseline="middle" textAnchor="end">{value}</text></g>)}
          <text x={-3} y={-3} textAnchor="end">mm</text>
        </g>
        {/* Catch a drag inside an empty opening while leaving visible regions above it selectable. */}
        {selection && <path transform={selection.transform} d={selection.path} data-region={selected}
          fill="transparent" fillRule="evenodd" className="inlay-selection-hit"/>}
        {mode === 'design' ? <g clipPath={project.panelOutline ? 'url(#inlay-panel-clip)' : undefined}>
          <path d={pathData(geometry.openings)} fill="#362b25" fillRule="evenodd" pointerEvents="none"/>
          {geometry.parts.map(({ region, finished, visible }) =>
            drawPart(region.shape.id, finished.length ? finished : visible, `url(#inlay-grain-${region.shape.id})`, region.shape.name))}
        </g> : isBase ?
          <path className="inlay-cut" d={pathData(mode === 'cut' ? geometry.baseCut : geometry.openings)} fillRule="evenodd"
            fill={mode === 'cut' && project.mode === 'cnc' ? '#dba46255' : 'none'} vectorEffect="non-scaling-stroke"/> :
          geometry.parts.filter(part => part.stock.id === stock.id).map(({ region, onStock }) =>
            drawPart(region.shape.id, onStock, mode === 'cut' ? 'transparent' : '#f3e7d526', region.shape.name))}
        <path className="inlay-origin" d={`M0 ${labelSize * 2}V0H${labelSize * 2}`} vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        {selection && <g transform={selection.transform} className="inlay-design-selection">
          <rect x={selection.box.x} y={selection.box.y} width={selection.box.w} height={selection.box.h}
            className="inlay-selection-box" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
          <path d={selection.path} className="inlay-selection-outline" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
          <path d={selection.path} data-region={selected} className="inlay-selection-edge" vectorEffect="non-scaling-stroke"/>
          <line x1={selection.center.x} y1={selection.box.y} x2={selection.center.x} y2={selection.box.y - handleScale * 9}
            className="inlay-rotation-stem" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
          <RotateGrip x={selection.center.x} y={selection.box.y - handleScale * 9} scale={handleScale}/>
          <g data-design-handle="resize" aria-label={t('Resize shape')}
            transform={`translate(${selection.box.x + selection.box.w} ${selection.box.y + selection.box.h}) scale(${handleScale})`}>
            <title>{t('Resize shape')}</title>
            <path className="inlay-resize-hit" d="M-.01 0H.01" vectorEffect="non-scaling-stroke"/>
            <rect x={-2.6} y={-2.6} width={5.2} height={5.2} className="inlay-rotation-grip" vectorEffect="non-scaling-stroke"/>
          </g>
        </g>}
        {rotation && <g>
          <line x1={rotation.edge.X} y1={rotation.edge.Y} x2={rotation.handle.X} y2={rotation.handle.Y}
            className="inlay-rotation-stem" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
          <RotateGrip x={rotation.handle.X} y={rotation.handle.Y} scale={handleScale} stock/>
        </g>}
      </svg>
    </div>
    <div className="inlay-stage-footer">{t(mode === 'design' ? 'Drag the shape to move it, the square to resize, or the round handle to rotate.' :
      mode === 'stock' && !isBase ? 'Drag an insert to move it. Drag its round handle to rotate it over the grain.' : 'Stock origin is top left. Dimensions are in millimetres.')}</div>
  </section>;
}
