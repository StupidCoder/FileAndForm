import {SidebarSection} from './SidebarSection';
import {useRef, useState, type PointerEvent} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import {NumberField} from '../../shared/NumberField';
import {t} from './i18n';
import {
  cornerMount,
  outline,
  primitivePaths,
  removeMountCenters,
  setHoleDistance,
  type Part,
  type Primitive,
  type HoleDimension,
  type ScrewMount,
} from './model';

type Point = {x: number; y: number};
type Target = {kind: 'hole' | 'dimension' | 'primitive'; index: number};
type Drag = {target: Target; start: Point; pos: Point; pointer: number; moved: boolean};
const round = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number) => Math.max(-600, Math.min(600, round(n)));
function draggedPoint(center: Point, g: Drag): Point {
  return {x: clamp(center.x + g.pos.x - g.start.x), y: clamp(center.y + g.pos.y - g.start.y)};
}
function dimensionLine(d: HoleDimension, points: Point[]) {
  const a = points[d.a],
    b = points[d.b];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = length ? (a.y - b.y) / length : 0,
    ny = length ? (b.x - a.x) / length : -1;
  const dx = nx * d.offset,
    dy = ny * d.offset;
  return {a, b, length, nx, ny, dx, dy, x: (a.x + b.x) / 2 + dx, y: (a.y + b.y) / 2 + dy};
}

export function PlaceholderEditor({
  part,
  edit,
  close,
  issues,
}: {
  part: Part;
  edit: (p: Partial<Part>) => void;
  close: () => void;
  issues: string[];
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [primitive, setPrimitive] = useState(-1);
  const [placing, setPlacing] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const gesture = useRef<Drag | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const extras = part.primitives ?? [],
    mount = part.screwMount,
    centers = mount?.centers ?? [],
    dims = mount?.dimensions ?? [];
  const selected = picked.filter((i) => i < centers.length);
  const extra = extras[primitive];
  const points = centers.map((p, i) =>
    drag?.moved && drag.target.kind === 'hole' && drag.target.index === i ? draggedPoint(p, drag) : p
  );
  const base = outline(part);
  const silhouettes = [base, ...extras.map(primitivePaths)];
  const all = silhouettes.flat();
  const anchors = [...centers, ...dims.map((d) => dimensionLine(d, centers))];
  const box = bounds([...all, anchors.map(({x, y}) => ({X: x, Y: y}))].filter((path) => path.length));
  const span = Math.max(box.w, box.h, 20),
    pad = span * 0.16,
    unit = span / 100;
  const viewBox = [box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad].join(' ');
  function updateMount(m: ScrewMount | undefined) {
    edit({screwMount: m});
  }
  function updateExtra(i: number, patch: Partial<Primitive>) {
    edit({primitives: extras.map((p, k) => (i === k ? {...p, ...patch} : p))});
  }
  function chooseHole(i: number) {
    setPrimitive(-1);
    setPicked((prev) =>
      prev.includes(i) ? prev.filter((k) => k !== i) : prev.length === 1 ? [...prev, i] : [i]
    );
  }
  function removeHoles() {
    if (!mount || !selected.length) return;
    updateMount(removeMountCenters(mount, selected));
    setPicked([]);
  }
  function local(e: PointerEvent<SVGElement>) {
    const matrix = svg.current!.getScreenCTM()!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return {x: clamp(p.x), y: clamp(p.y)};
  }
  function start(e: PointerEvent<SVGElement>, target: Target) {
    if (placing || e.button !== 0 || gesture.current) return;
    e.stopPropagation();
    svg.current!.focus();
    const at = local(e);
    gesture.current = {target, start: at, pos: at, pointer: e.pointerId, moved: false};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function track(e: PointerEvent<SVGSVGElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const pos = local(e);
    g.moved ||= Math.hypot(pos.x - g.start.x, pos.y - g.start.y) > unit * 0.45;
    g.pos = pos;
    setDrag({...g});
  }
  function labelOffset(g: Drag, d: HoleDimension) {
    const line = dimensionLine(d, centers);
    return clamp(d.offset + (g.pos.x - g.start.x) * line.nx + (g.pos.y - g.start.y) * line.ny);
  }
  function finish(e: PointerEvent<SVGSVGElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = null;
    setDrag(null);
    const i = g.target.index;
    if (g.target.kind === 'hole' && mount) {
      if (g.moved) {
        updateMount({...mount, centers: centers.map((p, k) => (i === k ? draggedPoint(p, g) : p))});
        setPicked([i]);
      } else chooseHole(i);
    } else if (g.target.kind === 'primitive') {
      setPrimitive(i);
      setPicked([]);
      if (g.moved && i >= 0)
        updateExtra(i, {
          x: clamp(extras[i].x + g.pos.x - g.start.x),
          y: clamp(extras[i].y + g.pos.y - g.start.y),
        });
    } else if (g.moved && mount)
      updateMount({
        ...mount,
        dimensions: dims.map((d, k) => (i === k ? {...d, offset: labelOffset(g, d)} : d)),
      });
  }
  function addPoint(e: PointerEvent<SVGSVGElement>) {
    if (!placing || e.button !== 0 || centers.length >= 64) return;
    const m = mount ?? cornerMount(part.width, part.height);
    updateMount({...m, centers: [...centers, local(e)]});
    setPicked([centers.length]);
    setPlacing(false);
  }
  function addPrimitive(kind: Primitive['kind']) {
    const size = Math.max(2, Math.min(20, part.width / 3));
    const item: Primitive = {
      kind,
      name: t(kind === 'box' ? 'Box' : 'Cylinder'),
      width: size,
      height: size,
      thickness: size,
      x: round(part.width / 2),
      y: 0,
      z: 0,
      angle: 0,
    };
    edit({primitives: [...extras, item]});
    setPrimitive(extras.length);
    setPicked([]);
    setPlacing(false);
  }
  const pair = dims.findIndex(
    (d) => selected.length === 2 && selected.includes(d.a) && selected.includes(d.b)
  );
  function editDimension(i: number) {
    setEditing(i);
    setValue(String(round(dimensionLine(dims[i], centers).length)));
    setError(false);
    setPicked([dims[i].a, dims[i].b]);
    dialog.current?.showModal();
  }
  function field(label: string, n: number, min: number, max: number, change: (n: number) => void) {
    return (
      <NumberField
        key={label}
        label={t(label)}
        value={n}
        min={min}
        max={max}
        step={0.1}
        onChange={(v) => {
          if (v >= min && v <= max) change(v);
        }}
      />
    );
  }
  return (
    <>
      <aside className="scene-sidebar">
        <button onClick={close}>{t('Done')}</button>
        <SidebarSection title="Primitives">
          <label>
            {t('Primitive')}
            <select
              aria-label={t('Primitive')}
              value={extra ? primitive : -1}
              onChange={(e) => {
                setPrimitive(Number(e.target.value));
                setPicked([]);
              }}
            >
              <option value={-1}>{t('Body')}</option>
              {extras.map((p, i) => (
                <option key={i} value={i}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="scene-fields">
            <button disabled={extras.length >= 32} onClick={() => addPrimitive('box')}>
              {t('Add box')}
            </button>
            <button disabled={extras.length >= 32} onClick={() => addPrimitive('cylinder')}>
              {t('Add cylinder')}
            </button>
          </div>
          {extra && (
            <label>
              {t('Name')}
              <input
                maxLength={100}
                value={extra.name}
                onChange={(e) => updateExtra(primitive, {name: e.target.value})}
              />
            </label>
          )}
          <div className="scene-fields" key={primitive}>
            {(['width', 'height', 'thickness'] as const).map((key, i) =>
              field(
                ['Width (mm)', 'Depth (mm)', 'Placeholder height (mm)'][i],
                (extra ?? part)[key],
                key === 'thickness' ? 0.5 : 1,
                600,
                (v) => (extra ? updateExtra(primitive, {[key]: v}) : edit({[key]: v}))
              )
            )}
            {extra &&
              (['x', 'y', 'z', 'angle'] as const).map((key, i) =>
                field(
                  ['X (mm)', 'Y (mm)', 'Elevation (mm)', 'Rotation (°)'][i],
                  extra[key],
                  key === 'angle' ? -360 : -600,
                  key === 'angle' ? 360 : 600,
                  (v) => updateExtra(primitive, {[key]: v})
                )
              )}
          </div>
          {extra && (
            <button
              onClick={() => {
                edit({primitives: extras.filter((_, i) => i !== primitive)});
                setPrimitive(-1);
              }}
            >
              {t('Remove primitive')}
            </button>
          )}
        </SidebarSection>
        <SidebarSection title="Mounting holes">
          <p>{t('Select two hole centers to dimension their spacing. The first center stays fixed.')}</p>
          <div className="scene-fields">
            <button
              aria-pressed={placing}
              disabled={centers.length >= 64}
              onClick={() => setPlacing(!placing)}
            >
              {t(placing ? 'Cancel placement' : 'Place hole')}
            </button>
            <button disabled={!selected.length} onClick={removeHoles}>
              {t('Remove hole')}
            </button>
          </div>
          {!mount && (
            <button onClick={() => updateMount(cornerMount(part.width, part.height))}>
              {t('Add four mounting holes')}
            </button>
          )}
          {mount && (
            <>
              <div className="hole-picks">
                {centers.map((_, i) => (
                  <button key={i} aria-pressed={selected.includes(i)} onClick={() => chooseHole(i)}>
                    #{i + 1}
                  </button>
                ))}
              </div>
              {selected.length === 1 && (
                <div className="scene-fields" key={selected[0]}>
                  {(['x', 'y'] as const).map((axis) =>
                    field(
                      axis === 'x' ? 'X from center (mm)' : 'Y from center (mm)',
                      centers[selected[0]][axis],
                      -600,
                      600,
                      (n) =>
                        updateMount({
                          ...mount,
                          centers: centers.map((p, i) => (i === selected[0] ? {...p, [axis]: n} : p)),
                        })
                    )
                  )}
                </div>
              )}
              {field('Board hole diameter (mm)', mount.bore, 0.1, 100, (bore) =>
                updateMount({...mount, bore})
              )}
              <label className="mount-toggle">
                <input
                  type="checkbox"
                  checked={mount.mounted}
                  onChange={(e) => updateMount({...mount, mounted: e.target.checked})}
                />
                {t('Cut screw holes in support')}
              </label>
              {mount.mounted &&
                field('Support hole diameter (mm)', mount.supportBore, 0.1, 100, (supportBore) =>
                  updateMount({...mount, supportBore})
                )}
              <button
                disabled={selected.length !== 2}
                onClick={() => {
                  if (pair >= 0) {
                    editDimension(pair);
                    return;
                  }
                  updateMount({
                    ...mount,
                    dimensions: [...dims, {a: selected[0], b: selected[1], offset: round(span * 0.09)}],
                  });
                }}
              >
                {t(pair >= 0 ? 'Edit dimension' : 'Add dimension')}
              </button>
            </>
          )}
        </SidebarSection>
        {issues.map((s) => (
          <p className="issue" key={s}>
            {s}
          </p>
        ))}
      </aside>
      <div className="scene-views">
        <div className="scene-tools">
          <strong>{t(part.name)}</strong>
          <span>{t(placing ? 'Click to place a hole' : 'Top')}</span>
        </div>
        <svg
          ref={svg}
          className="flat-preview placeholder-sketch"
          aria-label={t('Placeholder sketch')}
          tabIndex={0}
          viewBox={viewBox}
          onKeyDown={(e) => {
            if (e.key === 'Delete' || e.key === 'Backspace') {
              e.preventDefault();
              removeHoles();
            }
            if (e.key === 'Escape') {
              setPlacing(false);
              setPicked([]);
            }
          }}
          onPointerDown={addPoint}
          onPointerMove={track}
          onPointerUp={finish}
          onPointerCancel={() => {
            gesture.current = null;
            setDrag(null);
          }}
        >
          {silhouettes.map((paths, k) => {
            const moving = drag?.target.kind === 'primitive' && drag.target.index === k - 1 && k > 0;
            const dx = moving ? drag.pos.x - drag.start.x : 0;
            const dy = moving ? drag.pos.y - drag.start.y : 0;
            return (
              <path
                key={k}
                d={pathData(paths)}
                transform={`translate(${dx} ${dy})`}
                fill={k === 0 ? '#99afb6' : '#b7c9be'}
                fillRule="evenodd"
                stroke={primitive === k - 1 ? '#315f60' : '#667c78'}
                strokeWidth={unit * 0.45}
                onPointerDown={(e) => start(e, {kind: 'primitive', index: k - 1})}
              />
            );
          })}
          {dims.map((d, i) => {
            const off =
              drag?.target.kind === 'dimension' && drag.target.index === i ? labelOffset(drag, d) : d.offset;
            const {a, b, x, y, dx, dy, length} = dimensionLine({...d, offset: off}, points);
            return (
              <g key={d.a + '-' + d.b} className="hole-dimension" strokeWidth={unit * 0.32}>
                <path
                  fill="none"
                  stroke="currentColor"
                  pointerEvents="none"
                  d={`M${a.x},${a.y}l${dx},${dy}L${b.x + dx},${b.y + dy}L${b.x},${b.y}`}
                />
                <text
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={unit * 3.1}
                  strokeWidth={unit * 1.25}
                  onPointerDown={(e) => start(e, {kind: 'dimension', index: i})}
                  onDoubleClick={() => editDimension(i)}
                >
                  {round(length)} mm
                </text>
              </g>
            );
          })}
          {points.map((p, i) => (
            <g
              key={i}
              data-hole={i + 1}
              transform={`translate(${p.x} ${p.y})`}
              onPointerDown={(e) => start(e, {kind: 'hole', index: i})}
            >
              <circle r={Math.max(unit * 2.15, (mount?.bore ?? 0) / 2)} fill="transparent" />
              <circle
                r={(mount?.bore ?? 0) / 2}
                fill="var(--canvas)"
                stroke={selected.includes(i) ? '#b54621' : '#3e5b61'}
                strokeWidth={unit * (selected.includes(i) ? 0.8 : 0.35)}
              />
              <text x={unit * 2} y={-unit * 1.6} fontSize={unit * 2.7}>
                {i + 1}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <dialog
        aria-label={t('Edit dimension')}
        className="scene-new"
        ref={dialog}
        onClose={() => setEditing(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!mount || editing === null || !dims[editing]) return;
            const updated = setHoleDistance(mount, dims[editing], Number(value));
            if (!updated) {
              setError(true);
              return;
            }
            updateMount(updated);
            dialog.current?.close();
          }}
        >
          <h2>{t('Edit dimension')}</h2>
          {editing !== null && dims[editing] && (
            <p>
              {t('Fixed center')} #{dims[editing].a + 1} · {t('Moving center')} #{dims[editing].b + 1}
            </p>
          )}
          <label>
            {t('Center distance (mm)')}
            <input
              autoFocus
              type="number"
              step="any"
              min="0.001"
              required
              value={value}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          {error && <p>{t('Choose a distance within the sketch range and two distinct centers.')}</p>}
          <button type="submit">{t('Apply')}</button>
          <button type="button" onClick={() => dialog.current?.close()}>
            {t('Cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (mount) updateMount({...mount, dimensions: dims.filter((_, i) => i !== editing)});
              dialog.current?.close();
            }}
          >
            {t('Remove dimension')}
          </button>
        </form>
      </dialog>
    </>
  );
}
