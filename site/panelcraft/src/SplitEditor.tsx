import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import {NumberField} from '../../shared/NumberField';
import {finishes, splitPanel, type Scene} from './model';
import {
  defaultSeam,
  fitSections,
  fitsStock,
  maxSeams,
  partition,
  type PuzzleSeam,
  type WorkArea,
} from './panelSplits';
import {t} from './i18n';

const mm = (value: number) => Number(value.toFixed(2));
export function SplitEditor({
  piece,
  area,
  initialSection,
  save,
  close,
}: {
  piece: Scene['pieces'][number];
  area: WorkArea;
  initialSection: string;
  save: (cuts: PuzzleSeam[], size: WorkArea) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [seams, setSeams] = useState(piece.part.seams ?? []);
  const [stock, setStock] = useState(area),
    [id, select] = useState(initialSection),
    [message, setMessage] = useState('');
  const root = useMemo(() => splitPanel(piece, []).nodes.get('')!, [piece]);
  const plan = useMemo(() => partition(root.paths, root.guards, seams), [root, seams]);
  const seam = seams.find((s) => s.section === id),
    node = plan.nodes.get(id);
  const allIds = [...new Set([...plan.nodes.keys(), ...seams.map((s) => s.section)])].sort();
  const box = bounds(root.paths),
    pad = Math.max(box.w, box.h, 1) * 0.065;
  const at = bounds(node?.paths ?? root.paths);
  const axis = seam?.axis ?? 'x';
  const low = axis === 'x' ? at.x : at.y,
    length = axis === 'x' ? at.w : at.h;
  const drag = useRef<{id: number; start: number; position: number} | null>(null);
  const oversized = plan.leaves.filter((leaf) => !fitsStock(leaf, stock)).length;
  function changeSeam(patch: Partial<PuzzleSeam>) {
    setSeams((cuts) => cuts.map((s) => (s.section === id ? {...s, ...patch} : s)));
    setMessage('');
  }
  function position(e: PointerEvent) {
    const m = svg.current!.getScreenCTM()!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return axis === 'x' ? p.x : p.y;
  }
  function add() {
    if (!node || seam) return;
    setSeams([...seams, defaultSeam(node)]);
    setMessage('');
  }
  function fit() {
    const cuts = fitSections(plan, seams, stock);
    if (!cuts)
      return setMessage('Automatic splitting could not fit these pieces. Adjust a seam or the work area.');
    setSeams(cuts);
    select(cuts[seams.length]?.section ?? id);
    setMessage('');
  }
  function field(label: string, value: number, min: number, max: number, set: (n: number) => void) {
    return (
      <NumberField
        label={t(label)}
        value={mm(value)}
        min={min}
        max={max}
        step={0.1}
        onChange={(n) => {
          if (n >= min && n <= max) set(n);
        }}
      />
    );
  }
  const lines = plan.lines.get(id)?.[0];
  const across = low + length * (seam?.position ?? 0.5);
  const from = lines?.[0],
    to = lines?.at(-1);
  const start = axis === 'x' ? (from?.Y ?? at.y) : (from?.X ?? at.x);
  const end = axis === 'x' ? (to?.Y ?? at.y + at.h) : (to?.X ?? at.x + at.w);
  const keyCenter = seam?.center ?? 0.5;
  const handlePosition = keyCenter >= 0.5 ? keyCenter / 2 : (1 + keyCenter) / 2;
  const along = start + (end - start) * handlePosition;
  return (
    <dialog
      ref={dialog}
      className="suite-dialog split-editor"
      aria-labelledby="split-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="split-heading">
        {t('Split panel')} · {t(piece.part.name)}
      </h2>
      <div className="split-editor-body">
        <div className="split-controls">
          <h3>{t('Usable stock or laser area')}</h3>
          <div className="scene-fields">
            {field('Work width (mm)', stock.width, 1, 2400, (width) => {
              setStock({...stock, width});
              setMessage('');
            })}
            {field('Work height (mm)', stock.height, 1, 2400, (height) => {
              setStock({...stock, height});
              setMessage('');
            })}
          </div>
          <label className="reverse-key">
            <input
              type="checkbox"
              checked={stock.allowRotation !== false}
              onChange={(e) => {
                setStock({...stock, allowRotation: e.target.checked});
                setMessage('');
              }}
            />
            {t('Allow 90° rotation')}
          </label>
          <button disabled={!oversized || !!plan.error} onClick={fit}>
            {t('Split to fit')}
          </button>
          <label>
            {t('Section to edit')}
            <select
              value={id}
              onChange={(e) => {
                select(e.target.value);
                setMessage('');
              }}
            >
              {allIds.map((key) => (
                <option key={key} value={key}>
                  {key ? t('Piece {id}', {id: key}) : t('Whole panel')}
                </option>
              ))}
            </select>
          </label>
          {node && (
            <p>
              {mm(at.w)} × {mm(at.h)} mm
            </p>
          )}
          {seam ? (
            <>
              <label>
                {t('Seam direction')}
                <select
                  value={seam.axis}
                  onChange={(e) => changeSeam({axis: e.target.value as PuzzleSeam['axis']})}
                >
                  <option value="x">{t('Vertical')}</option>
                  <option value="y">{t('Horizontal')}</option>
                </select>
              </label>
              {node &&
                field(
                  axis === 'x' ? 'Distance from left (mm)' : 'Distance from top (mm)',
                  seam.position * length,
                  length * 0.01,
                  length * 0.99,
                  (n) => changeSeam({position: n / length})
                )}
              {field('Key position (%)', seam.center * 100, 1, 99, (n) => changeSeam({center: n / 100}))}
              {field('Key depth (mm)', seam.depth, 1, 100, (depth) => changeSeam({depth}))}
              <label className="reverse-key">
                <input
                  type="checkbox"
                  checked={!!seam.reversed}
                  onChange={(e) => changeSeam({reversed: e.target.checked})}
                />
                {t('Reverse key')}
              </label>
              <button
                onClick={() => {
                  setSeams(seams.filter((s) => !s.section.startsWith(id)));
                  setMessage('');
                }}
              >
                {t(
                  seams.some((s) => s.section !== id && s.section.startsWith(id))
                    ? 'Remove seam and its subdivisions'
                    : 'Remove seam'
                )}
              </button>
            </>
          ) : (
            <button disabled={!node || seams.length >= maxSeams} onClick={add}>
              {t('Add puzzle seam')}
            </button>
          )}
        </div>
        <div className="split-preview">
          <svg
            ref={svg}
            aria-label={t('Panel seam preview')}
            viewBox={[box.x - pad, box.y - pad, box.w + pad * 2, box.h + pad * 2].join(' ')}
          >
            {plan.leaves.map((leaf) => (
              <path
                key={leaf.id}
                d={pathData(leaf.paths)}
                fill={finishes[piece.part.stock]}
                fillRule="evenodd"
                stroke="var(--ink)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                opacity={leaf.id.startsWith(id) ? 1 : 0.55}
                onClick={() => select(leaf.id)}
              />
            ))}
            {piece.scores
              .filter((s) => s.face === 1)
              .map((s, i) => (
                <path
                  key={i}
                  d={pathData(s.paths, false)}
                  fill="none"
                  stroke="var(--score-ink)"
                  pointerEvents="none"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            {Array.from(plan.lines, ([key, path]) => (
              <path
                key={key}
                d={pathData(path, false)}
                fill="none"
                stroke={key === id ? 'var(--accent)' : 'var(--cut)'}
                strokeWidth={key === id ? 3 : 2}
                vectorEffect="non-scaling-stroke"
                onClick={() => select(key)}
              />
            ))}
            {seam && node && (
              <>
                {!lines && (
                  <path
                    d={axis === 'x' ? `M${across} ${at.y}v${at.h}` : `M${at.x} ${across}h${at.w}`}
                    fill="none"
                    stroke="var(--cut)"
                    strokeDasharray="5 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <circle
                  className={'seam-handle ' + axis}
                  cx={axis === 'x' ? across : along}
                  cy={axis === 'x' ? along : across}
                  r={pad * 0.42}
                  fill="var(--surface)"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag.current = {id: e.pointerId, start: position(e), position: seam.position};
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (d?.id === e.pointerId)
                      changeSeam({
                        position: Math.max(
                          0.01,
                          Math.min(0.99, d.position + (position(e) - d.start) / length)
                        ),
                      });
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                  }}
                />
              </>
            )}
          </svg>
          <p role="status">
            {message
              ? t(message)
              : plan.error
                ? t(plan.error)
                : oversized
                  ? t('Pieces outside the work area: {count}', {count: oversized})
                  : plan.leaves.length === 1
                    ? t('This panel fits the work area.')
                    : t('All {count} pieces fit the work area.', {count: plan.leaves.length})}
          </p>
        </div>
      </div>
      <div className="split-actions">
        <button onClick={close}>{t('Cancel')}</button>
        <button className="primary" disabled={!!plan.error} onClick={() => save(seams, stock)}>
          {t('Apply')}
        </button>
      </div>
    </dialog>
  );
}
