import {SidebarSection} from './SidebarSection';
import {TrashButton} from '../../shared/TrashButton';
import {lazy, Suspense, useState, useRef, useMemo, type ReactNode, type PointerEvent} from 'react';
import type {ScoreLines} from './scoring';
import {artworkShape} from '../../shared/artwork-shape';
import type {TracedArtwork} from '../../shared/TraceDialog';
import {NumberField} from '../../shared/NumberField';
import {bounds, boolean, clipLines, filledShapeOutline, pathData} from '../../cutcharm/src/geometry';
import type {Paths, Point} from '../../cutcharm/src/model';
import {
  createPanelShape,
  annotationShape,
  resizeShape,
  composePanel,
  designPaths,
  localContours,
  rawLocalContours,
  canFillet,
  tangentAt,
  validDesign,
  operations,
  type PanelShape,
  type Operation,
  type Anchor,
} from './panelDesign';
import {t} from './i18n';
import {insertVertex} from './insertVertex';
import {snapVertex, vertexSnapTargets, type NodeIndex, type VertexGuide} from './vertexSnap';

const ShapePicker = lazy(() => import('../../shared/ShapePicker'));
function local(e: PointerEvent<SVGElement>, g: SVGGElement) {
  const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(g.getScreenCTM()!.inverse());
  return {X: pos.x, Y: pos.y};
}
function replacePoint(shape: PanelShape, node: NodeIndex, ...points: Anchor[]) {
  return {
    ...shape,
    stockContour: undefined,
    contours: shape.contours.map((r, i) =>
      i === node.ring ? [...r.slice(0, node.index), ...points, ...r.slice(node.index + 1)] : r
    ),
  };
}
type Grip = 'rotate' | {x: -1 | 0 | 1; y: -1 | 0 | 1};
function isPanelOutline(shape: PanelShape) {
  // The generated ID is retained when the editable outline leaves the stock dimensions.
  return shape.stockContour === true || shape.id.endsWith('-outline');
}
function rowName(s: PanelShape) {
  return s.annotation?.kind === 'label' && s.name === 'Label' ? s.annotation.text || t('Label') : t(s.name);
}
function turn(p: Point, angle: number) {
  const rad = (angle * Math.PI) / 180;
  return {X: p.X * Math.cos(rad) - p.Y * Math.sin(rad), Y: p.X * Math.sin(rad) + p.Y * Math.cos(rad)};
}
function shapeCenter(shape: PanelShape): Point {
  const box = bounds(rawLocalContours(shape));
  const offset = turn({X: box.x + box.w / 2, Y: box.y + box.h / 2}, shape.rotation);
  return {X: shape.x + offset.X, Y: shape.y + offset.Y};
}
function ShapeHandles({
  shape,
  chosen,
  locked = false,
  editNodes,
  snapCenters,
  snapShapes,
  node,
  pick,
  commit,
  preview,
  unit,
}: {
  shape: PanelShape;
  chosen: boolean;
  locked?: boolean;
  editNodes: boolean;
  snapCenters: boolean;
  snapShapes: PanelShape[];
  node: NodeIndex;
  pick: (node?: NodeIndex) => void;
  commit: (s: PanelShape) => void;
  preview: (s: PanelShape | null) => void;
  unit: number;
}) {
  const group = useRef<SVGGElement>(null);
  const [guide, setGuide] = useState<VertexGuide | null>(null);
  const drag = useRef<{
    start: Point;
    shape: PanelShape;
    node?: NodeIndex;
    handle?: number;
    pointer: number;
    grip?: Grip;
    snap?: ReturnType<typeof vertexSnapTargets>;
    centers?: {origin: Point; targets: Point[]};
    reference?: Point;
  } | null>(null);
  const shown = shape;
  const box = bounds(rawLocalContours(shown));
  function start(e: PointerEvent<SVGElement>, at?: NodeIndex, handle?: number, grip?: Grip) {
    if (e.button !== 0 || !e.isPrimary || e.shiftKey || drag.current) return;
    e.stopPropagation();
    pick(at);
    if (locked && !at) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const snap = at && !handle ? vertexSnapTargets(snapShapes, shape, at) : undefined;
    const centers = !at && !grip && snapCenters ? {
      origin: shapeCenter(shape),
      targets: snapShapes.filter(other => other.id !== shape.id).map(shapeCenter),
    } : undefined;
    drag.current = {
      start: local(e, group.current!),
      shape,
      node: at,
      handle,
      grip,
      pointer: e.pointerId,
      snap,
      centers,
    };
  }
  function moved(e: PointerEvent<SVGElement>) {
    const d = drag.current!;
    const p = local(e, group.current!);
    const dx = p.X - d.start.X,
      dy = p.Y - d.start.Y;
    if (d.grip) {
      const b = bounds(rawLocalContours(d.shape)),
        center = {X: b.x + b.w / 2, Y: b.y + b.h / 2};
      const world = turn(center, d.shape.rotation);
      const cx = d.shape.x + world.X,
        cy = d.shape.y + world.Y;
      if (d.grip === 'rotate') {
        const a = Math.atan2(p.Y - cy, p.X - cx) - Math.atan2(d.start.Y - cy, d.start.X - cx);
        const rotation = ((d.shape.rotation + (a * 180) / Math.PI + 540) % 360) - 180;
        const offset = turn(center, rotation);
        return {...d.shape, stockContour: undefined, rotation, x: cx - offset.X, y: cy - offset.Y};
      }
      const g = d.grip,
        delta = turn({X: dx, Y: dy}, -d.shape.rotation);
      const ax = g.x * b.w,
        ay = g.y * b.h;
      const ratio = Math.max(0.01, 1 + (ax * delta.X + ay * delta.Y) / (ax * ax + ay * ay || 1));
      const sx = g.x ? ratio : 1,
        sy = g.y ? ratio : 1;
      const fixed = {X: center.X - ax / 2, Y: center.Y - ay / 2};
      const offset = turn({X: fixed.X * (1 - sx), Y: fixed.Y * (1 - sy)}, d.shape.rotation);
      return {...resizeShape(d.shape, sx, sy), x: d.shape.x + offset.X, y: d.shape.y + offset.Y};
    }
    if (d.node) {
      const a = d.shape.contours[d.node.ring][d.node.index];
      let delta = {X: dx, Y: dy};
      if (d.snap) {
        const {origin, targets, neighbors} = d.snap;
        const matrix = group.current!.getScreenCTM()!;
        const snapped = snapVertex(
          {X: origin.X + dx, Y: origin.Y + dy},
          targets,
          neighbors,
          d.reference,
          1 / Math.hypot(matrix.a, matrix.b)
        );
        d.reference = snapped.reference;
        setGuide(snapped.guide);
        delta = {X: snapped.position.X - origin.X, Y: snapped.position.Y - origin.Y};
      }
      const offset = turn(delta, -d.shape.rotation);
      if (d.handle) {
        const ring = d.shape.contours[d.node.ring];
        const old = tangentAt(ring, d.node.index, d.shape.open, d.handle);
        const tangent = {X: old.X + offset.X * d.handle, Y: old.Y + offset.Y * d.handle};
        if (!a.incomingTangent) return replacePoint(d.shape, d.node, {...a, tangent});
        const other = tangentAt(ring, d.node.index, d.shape.open, -d.handle);
        const length = Math.hypot(old.X, old.Y);
        const ratio = length ? Math.hypot(other.X, other.Y) / length : 1;
        const linked = {X: tangent.X * ratio, Y: tangent.Y * ratio};
        return replacePoint(d.shape, d.node, {
          ...a,
          tangent: d.handle > 0 ? tangent : linked,
          incomingTangent: d.handle < 0 ? tangent : linked,
        });
      }
      return replacePoint(d.shape, d.node, {...a, X: a.X + offset.X, Y: a.Y + offset.Y});
    }
    if (d.centers && !e.altKey) {
      const {origin, targets} = d.centers;
      const matrix = group.current!.getScreenCTM()!;
      const {position, guide} = snapVertex(
        {X: origin.X + dx, Y: origin.Y + dy}, targets, [], undefined,
        1 / Math.hypot(matrix.a, matrix.b)
      );
      setGuide(guide);
      return {...d.shape, stockContour: undefined,
        x: d.shape.x + position.X - origin.X, y: d.shape.y + position.Y - origin.Y};
    }
    setGuide(null);
    return {...d.shape, stockContour: undefined, x: d.shape.x + dx, y: d.shape.y + dy};
  }
  const editingContour = chosen && editNodes;
  const outline = pathData(editingContour ? rawLocalContours(shown) : localContours(shown), !shown.open);
  const fillets = editingContour && shown.contours.some(ring => ring.some(point => point.filletRadius));
  const selectedAnchor = shown.contours[node.ring]?.[node.index];
  return (
    <g
      ref={group}
      onPointerMove={(e) => {
        if (drag.current?.pointer === e.pointerId) preview(moved(e));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (d?.pointer !== e.pointerId) return;
        const end = local(e, group.current!);
        if (Math.hypot(end.X - d.start.X, end.Y - d.start.Y) > 0.01) commit(moved(e));
        drag.current = null;
        setGuide(null);
        preview(null);
      }}
      onPointerCancel={(e) => {
        if (drag.current?.pointer !== e.pointerId) return;
        drag.current = null;
        setGuide(null);
        preview(null);
      }}
    >
      <g transform={`translate(${shown.x} ${shown.y}) rotate(${shown.rotation})`}>
        <path
          d={outline}
          className={chosen ? 'panel-selected-outline' : 'panel-shape-handle'}
          data-shape={shape.id}
          data-locked={locked || undefined}
          fill="transparent"
          fillRule="evenodd"
          stroke={chosen ? 'var(--accent)' : 'transparent'}
          vectorEffect="non-scaling-stroke"
          strokeWidth={chosen ? 2 : 8}
          strokeDasharray={chosen ? '6 3' : undefined}
          pointerEvents={chosen ? 'none' : shape.open || shape.operation === 'score' ? 'stroke' : 'all'}
          onPointerDown={(e) => start(e)}
        >
          <title>{t(shape.name)}</title>
        </path>
        {fillets && (
          <path
            d={pathData(localContours(shown), !shown.open)}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        )}
        {editingContour && (
          <path
            d={outline}
            fill="none"
            stroke="transparent"
            strokeWidth={14}
            pointerEvents="stroke"
            vectorEffect="non-scaling-stroke"
            onPointerDown={(e) => {
              if (e.button === 0 && !e.shiftKey) e.stopPropagation();
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const matrix = e.currentTarget.getScreenCTM()!;
              const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
              const result = insertVertex(shape, {X: p.x, Y: p.y}, 7 / Math.hypot(matrix.a, matrix.b));
              if (result && validDesign([result.shape])) {
                commit(result.shape);
                pick(result.node);
              }
            }}
          />
        )}
        {chosen && !editNodes && !locked && (
          <g className="shape-transforms">
            <rect
              x={box.x}
              y={box.y}
              width={box.w}
              height={box.h}
              fill="none"
              stroke="var(--accent)"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
            <line
              x1={box.x + box.w / 2}
              x2={box.x + box.w / 2}
              y1={box.y}
              y2={box.y - unit * 9}
              stroke="var(--accent)"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
            <circle
              className="rotate-handle"
              aria-label={t('Rotate shape')}
              cx={box.x + box.w / 2}
              cy={box.y - unit * 9}
              r={unit * 2.6}
              onPointerDown={(e) => start(e, undefined, undefined, 'rotate')}
            />
            {(
              [
                {x: -1, y: -1},
                {x: 1, y: -1},
                {x: -1, y: 1},
                {x: 1, y: 1},
                {x: 1, y: 0},
                {x: 0, y: 1},
              ] as const
            )
              .filter((g) => (!g.x || box.w > 0.001) && (!g.y || box.h > 0.001))
              .map((g) => (
                <rect
                  key={g.x + ',' + g.y}
                  data-scale={g.x + ',' + g.y}
                  className="scale-handle"
                  x={box.x + ((g.x + 1) * box.w) / 2 - unit * 2.1}
                  y={box.y + ((g.y + 1) * box.h) / 2 - unit * 2.1}
                  width={unit * 4.2}
                  height={unit * 4.2}
                  style={{
                    cursor: !g.x
                      ? 'ns-resize'
                      : !g.y
                        ? 'ew-resize'
                        : g.x === g.y
                          ? 'nwse-resize'
                          : 'nesw-resize',
                  }}
                  onPointerDown={(e) => start(e, undefined, undefined, g)}
                />
              ))}
          </g>
        )}
        {editingContour &&
          selectedAnchor?.smooth &&
          [-1, 1].map((sign) => {
            const v = tangentAt(shown.contours[node.ring], node.index, shown.open, sign);
            const x = selectedAnchor.X + sign * v.X,
              y = selectedAnchor.Y + sign * v.Y;
            return (
              <g key={sign}>
                <line
                  x1={selectedAnchor.X}
                  y1={selectedAnchor.Y}
                  x2={x}
                  y2={y}
                  stroke="var(--accent)"
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
                <circle
                  className="panel-tangent"
                  cx={x}
                  cy={y}
                  r={1.4}
                  fill="var(--canvas)"
                  stroke="var(--accent)"
                  vectorEffect="non-scaling-stroke"
                  onPointerDown={(e) => start(e, node, sign)}
                />
              </g>
            );
          })}
        {editingContour &&
          shown.contours.map((r, ri) =>
            r.map((a, i) => (
              <circle
                key={ri + '-' + i}
                className="panel-anchor"
                cx={a.X}
                cy={a.Y}
                r={1.6}
                strokeWidth={1.3}
                vectorEffect="non-scaling-stroke"
                fill={node.ring === ri && node.index === i ? 'var(--accent)' : 'var(--canvas)'}
                stroke="var(--ink)"
                onPointerDown={(e) => start(e, {ring: ri, index: i})}
              />
            ))
          )}
      </g>
      {guide && (
        <g className="vertex-snap-guide" pointerEvents="none" fill="none" stroke="var(--accent)">
          {guide.references.map((p, index) => (
            <g key={index}>
              <line
                x1={p.X}
                y1={p.Y}
                x2={guide.position.X}
                y2={guide.position.Y}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="4 3"
              />
              <circle cx={p.X} cy={p.Y} r={guide.radius} vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </g>
      )}
    </g>
  );
}

export type PanelDesignPreview = {
  material: Paths;
  scores: ScoreLines[];
  draft: PanelShape | null;
  highlight: Paths;
};

export function PanelDesigner({
  shapes,
  base,
  face,
  snap,
  setFace,
  update,
  panelPicker,
  singleOutline = false,
  draw,
}: {
  shapes: PanelShape[];
  base: Paths;
  face: 1 | -1;
  snap: boolean;
  setFace: (f: 1 | -1) => void;
  update: (s: PanelShape[]) => void;
  panelPicker?: ReactNode;
  singleOutline?: boolean;
  draw: (
    overlay: (zoom: number) => ReactNode,
    extent: Paths,
    preview: PanelDesignPreview
  ) => ReactNode;
}) {
  const [selection, setSelection] = useState<string | null>(null);
  const [unlockedOutline, setUnlockedOutline] = useState<string | null>(null);
  const [node, setNode] = useState<NodeIndex>({ring: 0, index: 0});
  const [nodes, setNodes] = useState(false);
  const [sketchOp, setSketchOp] = useState<Operation>('add');
  const [draft, setDraft] = useState<PanelShape | null>(null);
  const [over, setOver] = useState('');
  const reorder = useRef<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [sketch, setSketch] = useState<Point[] | null>(singleOutline ? [] : null);
  const [error, setError] = useState('');
  const sketchGroup = useRef<SVGGElement>(null);
  const current = useMemo(
    () => draft ? shapes.map(shape => shape.id === draft.id ? draft : shape) : shapes,
    [shapes, draft]
  );
  const shape = current.find((s) => s.id === selection) ?? current[0];
  const active = shape ? current.indexOf(shape) : -1;
  const material = useMemo(() => composePanel(base, current, true), [base, current]);
  const scores = useMemo(() => current
    .filter((s) => s.operation === 'score')
    .map((s) => ({
      source: s.id,
      face: s.face,
      paths: clipLines(
        designPaths(s).map((r) => (s.open ? r : [...r, r[0]])),
        material
      ),
    })), [current, material]);
  const highlight = useMemo(() => {
    if (!shape) return [];
    if (shape.operation === 'score') {
      return shape.face === face ? scores.find(score => score.source === shape.id)?.paths ?? [] : [];
    }
    return designPaths(shape).filter(ring => ring.length > 1).map(ring => [...ring, ring[0]]);
  }, [shape, face, scores]);
  const extent = useMemo(() => [...base, ...shapes.flatMap(designPaths)], [shapes, base]);
  const framing = bounds(extent);
  const unit = Math.max(framing.w, framing.h, 10) / 240;

  const annotationContours = useMemo(() => shape?.annotation ? rawLocalContours(shape) : undefined, [shape]);
  const pointShape: PanelShape | undefined = shape && annotationContours?.length
    ? {...shape, name: rowName(shape).slice(0, 100), annotation: undefined, contours: annotationContours}
    : shape;
  const ring = pointShape?.contours[node.ring],
    anchor = ring?.[node.index];
  const filletAvailable = !!ring && canFillet(ring, node.index, shape?.open);
  const filletHint = t('A fillet needs two straight segments meeting at a corner.');
  let appliedFillet: number | undefined;
  if (nodes && shape && anchor?.filletRadius) {
    localContours(shape, (point, radius) => {
      if (point === anchor) appliedFillet = radius;
    });
  }
  const baseBox = bounds(base);
  function choose(s?: PanelShape) {
    setSelection(s?.id ?? '');
    setNodes(false);
    setNode({ring: 0, index: 0});
    setSketch(null);
    if (s?.operation === 'score') setFace(s.face);
  }
  function isLocked(s: PanelShape) {
    return isPanelOutline(s) && s.id !== unlockedOutline;
  }
  function toggleOutlineLock(s: PanelShape) {
    setUnlockedOutline(isLocked(s) ? s.id : null);
    choose(s);
    setDraft(null);
  }
  function commit(s: PanelShape) {
    if (!isLocked(s)) commitPoints(s);
  }
  function commitPoints(s: PanelShape) {
    if (!validDesign([s])) return;
    update(shapes.map((other) => (other.id === s.id ? s : other)));
  }
  function insert(s: PanelShape) {
    update([...shapes, s]);
    choose(s);
    setError('');
  }
  function picked(name: string, paths: Paths) {
    setPicking(false);
    if (!paths.length || paths.flat().length > 20000 || !bounds(paths).w || !bounds(paths).h) {
      setError('Choose a simpler closed outline.');
      return;
    }
    const s = createPanelShape(name, paths, 'add', face);
    s.x = baseBox.x + baseBox.w / 2;
    s.y = baseBox.y + baseBox.h / 2;
    insert(s);
  }
  function artwork(art: TracedArtwork) {
    picked(
      art.regions[0]?.name ?? t('Shape'),
      boolean(art.regions.flatMap((r) => filledShapeOutline(artworkShape(art, r))))
    );
  }
  function finish(open = false) {
    if (!sketch || sketch.length < (open ? 2 : 3)) return;
    if (!open && !boolean([sketch]).length) {
      setError('Draw a closed area with at least three points.');
      return;
    }
    const s = createPanelShape(t(singleOutline ? 'Custom shape' : 'Custom contour'), [sketch], sketchOp, face);
    if (open) s.open = true;
    insert(s);
    setNodes(true);
  }
  function canMoveShape(from: number, to: number) {
    return from >= 0 && to >= 0 && to < shapes.length && from !== to &&
      !shapes.slice(Math.min(from, to), Math.max(from, to) + 1).some(isLocked);
  }
  function moveShape(from: number, to: number) {
    if (!canMoveShape(from, to)) return;
    const next = [...shapes];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    update(next);
  }
  function cycle(s: PanelShape) {
    const modes = Object.keys(operations) as Operation[];
    const operation = modes[(modes.indexOf(s.operation as Operation) + 1) % modes.length];
    const next = {...s, operation, face: operation === 'score' ? face : s.face};
    commit(next);
    choose(next);
  }
  function number(label: string, value: number, min: number, max: number, onChange: (n: number) => void) {
    return (
      <NumberField
        label={t(label)}
        value={Number(value.toFixed(3))}
        min={min}
        max={max}
        step={0.1}
        onChange={(n) => {
          if (n >= min && n <= max) onChange(n);
        }}
      />
    );
  }
  const b = shape ? bounds(rawLocalContours(shape)) : baseBox;
  function resize(axis: 'X' | 'Y', value: number) {
    if (!shape) return;
    const size = axis === 'X' ? b.w : b.h;
    if (size > 0)
      commit(resizeShape(shape, axis === 'X' ? value / size : 1, axis === 'Y' ? value / size : 1));
  }
  const full = shapes.length >= 201;
  function addMark(kind: 'label' | 'arrow') {
    insert(
      annotationShape({
        id: crypto.randomUUID(),
        kind,
        text: t('Label'),
        size: kind === 'arrow' ? 12 : 4,
        x: baseBox.x + baseBox.w / 2,
        y: baseBox.y + baseBox.h / 2,
        angle: 0,
        face,
      })
    );
  }
  const controls = (
    <>
      {panelPicker}
      {singleOutline ? (
        <div className="design-shape-properties">
          {sketch ? <>
            <p>{t('Click to place contour points.')}</p>
            <div className="scene-fields">
              <button disabled={!sketch.length} onClick={() => setSketch(sketch.slice(0, -1))}>
                {t('Remove last point')}
              </button>
              <button disabled={sketch.length < 3} onClick={() => finish()}>
                {t('Close contour')}
              </button>
            </div>
          </> : <button onClick={() => {
            update([]);
            setNodes(false);
            setSketch([]);
            setError('');
          }}>{t('Redraw outline')}</button>}
        </div>
      ) : <SidebarSection title="Shapes" initiallyOpen>
        <ol className="design-shapes" aria-label={t('Shapes')}>
          {shapes.map((s, i) => (
            <li
              key={s.id}
              data-row={s.id}
              data-selected={shape?.id === s.id}
              data-over={over === s.id}
              data-locked={isLocked(s) || undefined}
              draggable={!sketch && !isLocked(s)}
              onDragStart={(e) => {
                reorder.current = s.id;
                e.dataTransfer.setData('text/plain', s.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (reorder.current) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setOver(s.id);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                moveShape(
                  shapes.findIndex((p) => p.id === reorder.current),
                  i
                );
                reorder.current = null;
                setOver('');
              }}
              onDragEnd={() => {
                reorder.current = null;
                setOver('');
              }}
            >
              <button
                type="button"
                className={'shape-mode ' + s.operation}
                aria-label={t(operations[s.operation as Operation]) + ' · ' + rowName(s)}
                title={t(operations[s.operation as Operation]) + ' · ' + t('Cycle operation')}
                disabled={isLocked(s)}
                onClick={() => cycle(s)}
              >
                {s.operation === 'score' ? (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="m4 20 4-1 12-12-3-3L5 16zM14 7l3 3" />
                  </svg>
                ) : s.operation === 'add' ? (
                  '+'
                ) : (
                  '−'
                )}
              </button>
              <button
                className="shape-row-name"
                aria-pressed={shape?.id === s.id}
                onClick={() => choose(s)}
                onKeyDown={(e) => {
                  if (e.altKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                    e.preventDefault();
                    moveShape(i, i + (e.key === 'ArrowDown' ? 1 : -1));
                  }
                }}
              >
                {rowName(s)}
              </button>
              {isPanelOutline(s) && (
                <button type="button" className="outline-lock"
                  aria-label={t(isLocked(s) ? 'Unlock panel outline' : 'Lock panel outline')}
                  title={t(isLocked(s) ? 'Unlock panel outline' : 'Lock panel outline')}
                  onClick={() => toggleOutlineLock(s)}>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"
                    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="5" y="10" width="14" height="11" rx="2" />
                    <path d={isLocked(s) ? 'M8 10V7a4 4 0 0 1 8 0v3' : 'M8 10V7a4 4 0 0 1 8 0M12 14v3'} />
                  </svg>
                </button>
              )}
              {!isLocked(s) && (
                <TrashButton
                  label={t('Delete {name}', {name: rowName(s)})}
                  onClick={() => {
                    update(shapes.filter((item) => item.id !== s.id));
                    if (shape?.id === s.id) choose(shapes[i - 1] ?? shapes[i + 1]);
                  }}
                />
              )}
              <span
                className="shape-grip"
                aria-hidden="true"
                onPointerDown={(e) => {
                  if (e.button !== 0 || sketch || isLocked(s)) return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  reorder.current = s.id;
                }}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const target = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>('[data-row]');
                  setOver(target?.dataset.row ?? '');
                }}
                onPointerCancel={() => {
                  reorder.current = null;
                  setOver('');
                }}
                onPointerUp={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const target = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>('[data-row]');
                  moveShape(
                    i,
                    shapes.findIndex((p) => p.id === target?.dataset.row)
                  );
                  reorder.current = null;
                  setOver('');
                }}
              >
                ⠿
              </span>
            </li>
          ))}
        </ol>
        <div className="scene-fields">
          <button disabled={full || !!sketch} onClick={() => setPicking(true)}>
            {t('Insert shape…')}
          </button>
          <button
            disabled={full || !!sketch}
            onClick={() => {
              setSketch([]);
              setError('');
            }}
          >
            {t('Draw contour')}
          </button>
          <button disabled={full || !!sketch} onClick={() => addMark('label')}>
            {t('Add label')}
          </button>
          <button disabled={full || !!sketch} onClick={() => addMark('arrow')}>
            {t('Add arrow')}
          </button>
        </div>
        {sketch && (
          <>
            <label>
              {t('Shape operation')}
              <select
                aria-label={t('Shape operation')}
                value={sketchOp}
                onChange={(e) => setSketchOp(e.target.value as Operation)}
              >
                {Object.entries(operations).map(([v, label]) => (
                  <option key={v} value={v}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <p>{t('Click to place contour points.')}</p>
            <div className="scene-fields">
              <button disabled={sketch.length < 3} onClick={() => finish()}>
                {t('Close contour')}
              </button>
              {sketchOp === 'score' && (
                <button disabled={sketch.length < 2} onClick={() => finish(true)}>
                  {t('Finish open line')}
                </button>
              )}
              <button
                onClick={() => {
                  setSketch(null);
                  setError('');
                }}
              >
                {t('Cancel')}
              </button>
            </div>
          </>
        )}
      </SidebarSection>}
      {!sketch && shapes.length > 0 && (
        <SidebarSection title={singleOutline ? 'Outline properties' : 'Shape properties'} initiallyOpen={singleOutline}>
          {shape && (
            <div key={shape.id} className="design-shape-properties">
              <fieldset className="design-shape-properties" disabled={isLocked(shape)}>
                <label>
                  {t('Shape name')}
                  <input
                    maxLength={100}
                    value={shape.name}
                    onChange={(e) => commit({...shape, name: e.target.value})}
                  />
                </label>
                {shape.annotation?.kind === 'label' && (
                  <label>
                    {t('Score text')}
                    <input
                      maxLength={80}
                      value={shape.annotation.text}
                      onChange={(e) =>
                        commit({...shape, annotation: {...shape.annotation!, text: e.target.value}})
                      }
                    />
                  </label>
                )}
                {shape.open &&
                  shape.operation !== 'score' &&
                  number('Line width (mm)', shape.lineWidth ?? 1, 0.1, 100, (lineWidth) =>
                    commit({...shape, lineWidth})
                  )}
                {shape.operation === 'score' && (
                  <label>
                    {t('Shape score face')}
                    <select
                      aria-label={t('Shape score face')}
                      value={shape.face}
                      onChange={(e) => {
                        const f = Number(e.target.value) as 1 | -1;
                        commit({...shape, face: f});
                        setFace(f);
                      }}
                    >
                      <option value={1}>{t('Front face')}</option>
                      <option value={-1}>{t('Back face')}</option>
                    </select>
                  </label>
                )}
                <div className="scene-fields">
                  {number('Shape X (mm)', shape.x, -5000, 5000, (x) =>
                    commit({...shape, stockContour: undefined, x})
                  )}
                  {number('Shape Y (mm)', shape.y, -5000, 5000, (y) =>
                    commit({...shape, stockContour: undefined, y})
                  )}
                  {number('Shape width (mm)', b.w, 0.1, 2400, (n) => resize('X', n))}
                  {number('Shape height (mm)', b.h, 0.1, 2400, (n) => resize('Y', n))}
                  {number('Corner radius (mm)', shape.cornerRadius ?? 0, 0, 1200, (cornerRadius) =>
                    commit({...shape, cornerRadius})
                  )}
                  {number('Shape rotation (°)', shape.rotation, -360, 360, (rotation) =>
                    commit({...shape, stockContour: undefined, rotation})
                  )}
                </div>
                {!singleOutline && <div className="scene-fields">
                  <button disabled={!canMoveShape(active, active - 1)} onClick={() => moveShape(active, active - 1)}>
                    {t('Apply earlier')}
                  </button>
                  <button
                    disabled={!canMoveShape(active, active + 1)}
                    onClick={() => moveShape(active, active + 1)}
                  >
                    {t('Apply later')}
                  </button>
                </div>}
              </fieldset>
              <button disabled={!pointShape?.contours.length} aria-pressed={nodes} onClick={() => setNodes(!nodes)}>
                {t('Edit points')}
              </button>
              {nodes && shape.annotation && <p>{t('Editing a point converts this score mark to paths.')}</p>}
              {nodes && pointShape && anchor && ring && (
                <>
                  <p>
                    {t('Double-click an edge to add a point.')}{' '}
                    {t(
                      'Drag to straighten either adjoining edge. Touch another point to align with it horizontally or vertically.'
                    )}
                  </p>
                  <label className="mount-toggle">
                    <input
                      type="checkbox"
                      checked={!!anchor.smooth}
                      onChange={(e) =>
                        commitPoints(replacePoint(pointShape, node, {...anchor, smooth: e.target.checked,
                          filletRadius: e.target.checked ? undefined : anchor.filletRadius}))
                      }
                    />
                    {t('Smooth point')}
                  </label>
                  <label className="mount-toggle" title={filletAvailable ? undefined : filletHint}>
                    <input
                      type="checkbox"
                      checked={anchor.filletRadius !== undefined}
                      disabled={!filletAvailable && anchor.filletRadius === undefined}
                      aria-description={filletAvailable ? undefined : filletHint}
                      onChange={(e) => commitPoints(replacePoint(pointShape, node, {...anchor, smooth: false,
                        filletRadius: e.target.checked ? (shape.cornerRadius || 5) : undefined}))}
                    />
                    {t('Fillet corner')}
                  </label>
                  {anchor.filletRadius !== undefined && (
                    <div className="scene-fields">
                      {number('Fillet radius (mm)', anchor.filletRadius, 0.1, 1200, (filletRadius) =>
                        commitPoints(replacePoint(pointShape, node, {...anchor, filletRadius}))
                      )}
                      {appliedFillet === undefined
                        ? <p role="status">{filletHint}</p>
                        : appliedFillet < anchor.filletRadius - 0.001 && (
                          <p role="status">{t('Radius limited by the edges to {radius} mm.', {
                            radius: Number(appliedFillet.toFixed(3)),
                          })}</p>
                        )}
                    </div>
                  )}
                  <div className="scene-fields">
                    {number('Point X (mm)', anchor.X, -5000, 5000, (X) =>
                      commitPoints(replacePoint(pointShape, node, {...anchor, X}))
                    )}
                    {number('Point Y (mm)', anchor.Y, -5000, 5000, (Y) =>
                      commitPoints(replacePoint(pointShape, node, {...anchor, Y}))
                    )}
                    <button
                      disabled={pointShape.contours.flat().length >= 20000}
                      onClick={() => {
                        const next =
                          ring[node.index + 1] ??
                          (shape.open
                            ? {
                                X: 2 * anchor.X - ring[node.index - 1].X,
                                Y: 2 * anchor.Y - ring[node.index - 1].Y,
                              }
                            : ring[0]);
                        commitPoints(
                          replacePoint(pointShape, node, anchor, {
                            X: (anchor.X + next.X) / 2,
                            Y: (anchor.Y + next.Y) / 2,
                          })
                        );
                        setNode({...node, index: node.index + 1});
                      }}
                    >
                      {t('Insert point after')}
                    </button>
                    <button
                      disabled={ring.length <= (shape.open ? 2 : 3)}
                      onClick={() => {
                        commitPoints(replacePoint(pointShape, node));
                        setNode({...node, index: Math.max(0, node.index - 1)});
                      }}
                    >
                      {t('Remove point')}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </SidebarSection>
      )}
      {error && <p role="status">{t(error)}</p>}
    </>
  );
  const snapShapes = shapes.filter(s => s.operation !== 'score' || s.face === face);
  const overlay = (zoom: number) =>
    sketch ? (
      <g ref={sketchGroup} className="panel-sketch">
        <rect
          x={-20000}
          y={-20000}
          width={40000}
          height={40000}
          fill="transparent"
          onPointerDown={(e) => {
            if (e.button !== 0 || sketch.length >= 20000 || (singleOutline && (!e.isPrimary || e.shiftKey))) return;
            e.stopPropagation();
            const point = local(e, sketchGroup.current!);
            const next = singleOutline && snap && !e.altKey
              ? {X: Math.round(point.X), Y: Math.round(point.Y)}
              : point;
            const previous = sketch.at(-1);
            if (!singleOutline || !previous || next.X !== previous.X || next.Y !== previous.Y)
              setSketch([...sketch, next]);
          }}
        />
        <path
          d={pathData([sketch], false)}
          fill="none"
          stroke="var(--accent)"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        {sketch.map((p, i) => (
          <circle
            key={i}
            cx={p.X}
            cy={p.Y}
            r={1.4}
            fill="var(--accent)"
            pointerEvents={i === 0 ? 'auto' : 'none'}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (i === 0) finish();
            }}
          />
        ))}
      </g>
    ) : (
      <>
        {current
          .filter((s) => s.operation !== 'score' || s.face === face)
          .map((s) => (
            <ShapeHandles
              key={s.id}
              shape={s}
              chosen={false}
              locked={isLocked(s)}
              editNodes={false}
              snapCenters={snap}
              snapShapes={snapShapes}
              node={node}
              pick={() => {
                if (s.id !== shape?.id) choose(s);
              }}
              commit={commit}
              preview={setDraft}
              unit={unit / zoom}
            />
          ))}
        {shape && (shape.operation !== 'score' || shape.face === face) && (
          <ShapeHandles
            key={'selected-' + shape.id}
            shape={nodes && pointShape ? pointShape : shape}
            chosen
            locked={isLocked(shape)}
            editNodes={nodes}
            snapCenters={snap}
            snapShapes={snapShapes}
            node={node}
            pick={(at) => {
              if (at) setNode(at);
            }}
            commit={nodes ? commitPoints : commit}
            preview={setDraft}
            unit={unit / zoom}
          />
        )}
      </>
    );
  return (
    <>
      <div className="viewport-design-editor">
        <aside className="scene-sidebar design-sidebar viewport-design-tools">{controls}</aside>
        {draw(overlay, extent, {material, scores, draft, highlight})}
      </div>
      {picking && (
        <Suspense>
          <ShapePicker
            t={t}
            output="inlays"
            slots={100}
            onClose={() => setPicking(false)}
            onShape={(s) => picked(s.name, filledShapeOutline(s))}
            customOutline={{
              apply: (outline, paths) => {
                const box = bounds(paths);
                setPicking(false);
                insert({...outline, face,
                  x: outline.x + baseBox.x + baseBox.w / 2 - box.x - box.w / 2,
                  y: outline.y + baseBox.y + baseBox.h / 2 - box.y - box.h / 2,
                });
              },
              maxSize: 600,
            }}
            onArtwork={artwork}
            onModel={(_, art) => artwork(art)}
          />
        </Suspense>
      )}
    </>
  );
}
