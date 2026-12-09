import {
  scrubValue,
  flatPreview,
  changePanelBend,
  straightInterval,
  gripValue,
  isAngleGrip,
  type BendGrip,
} from './bendControls';
import {MaterialTests} from './MaterialTests';
import {stockKey} from './stockFits';
import {matchingTrials, trialFor} from './bendTrials';
import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import {NumberField} from '../../shared/NumberField';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import {Vector3} from 'three';
import {compile, type Piece, type Scene, type Project} from './model';
import type {AssemblyEdit} from './assemblyResize';
import {
  combineBends,
  panelBends,
  placementAtStation,
  bandLength,
  bendPlacementMatrix,
  bendFits,
  bendRange,
  bendStations,
  foldedPoint,
  hingeCuts,
  type Bend,
} from './bends';
import {t} from './i18n';

const mm = (v: number) => Number(v.toFixed(2));
export function BendEditor({
  piece: original,
  index,
  scene,
  project,
  save,
  close,
}: {
  piece: Piece;
  index: number;
  scene: Scene;
  project: Project;
  save: (fields: AssemblyEdit, project: Project) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [stock, setStock] = useState<Pick<AssemblyEdit, 'width' | 'height' | 'stockOffset'>>({});
  const piece = useMemo(() => {
    if (stock.width === undefined && stock.height === undefined) return original;
    const parts = project.parts.map((p) => (p.id === original.part.id ? {...p, ...stock} : p));
    return compile({...project, parts}).byId.get(original.part.id)!;
  }, [original, project, stock]);
  const box = bounds(piece.designPaths),
    thickness = piece.part.thickness;
  const bands = panelBends(original.part.bend);
  function combined(focus?: Bend) {
    const next = [...bands];
    if (focus) next[index] = focus;
    else next.splice(index, 1);
    return combineBends(next);
  }
  const [b, set] = useState<Bend>(
    () =>
      bands[index] ?? {
        axis: 'X',
        reverse: false,
        start: box.x + box.w / 3,
        radius: mm(Math.max(1, Math.min(25, box.w / 4) - thickness / 2)),
        angle: 90,
        pitch: 2.5,
        slit: 12,
        bridge: 2,
      }
  );
  const [placement, setPlacement] = useState(piece.part.bendPlacement);
  const previewFrame = bendPlacementMatrix(piece.part.bendPlacement)
    .invert()
    .multiply(bendPlacementMatrix(placement));
  const [testedProject, setTestedProject] = useState(project);
  const trials = testedProject.bendTrials ?? [];
  const recipes = trials.filter(
    (v) => v.result === 'pass' && stockKey(v) === stockKey(piece.part) && v.angle === Math.abs(b.angle)
  );
  const tests = matchingTrials(trials, trialFor(piece.part, b));
  const wraps = tests.find((v) => v.radius === b.radius)?.wraps ?? [];
  const minimum = tests.find((v) => v.result === 'pass')?.radius ?? b.testedRadius;
  const [testing, setTesting] = useState(false);
  const alongX = b.axis === 'X',
    low = alongX ? box.x : box.y,
    length = alongX ? box.w : box.h,
    dir = b.reverse ? -1 : 1;
  const from = b.reverse ? low + length : low,
    lead = (b.start - from) * dir,
    arc = bandLength(b, thickness);
  const profile = combined(b)!;
  const interval = bands.length > 1 ? straightInterval(original, bands[index], index) : undefined;
  const [lo, hi] = bendRange(b, thickness);
  const cuts = hingeCuts(piece.paths, profile, thickness).filter(
    (line) => line[0][b.axis] >= lo && line[0][b.axis] <= hi
  );

  const local = bands.length < 2 || (interval && lo >= interval.low - 0.001 && hi <= interval.high + 0.001);
  const fits = local && bendFits(profile, thickness, piece.designPaths),
    hasRows = cuts.length > 0;
  const scale = Math.max(length, 2 * (b.radius + thickness), 10),
    pad = scale * 0.12;
  const stationPoints = [
    from,
    ...bendStations(profile, thickness).sort((a, c) => (a - c) * dir),
    from + dir * length,
  ];
  function sidePoint(s: number, z: number) {
    const v = foldedPoint(alongX ? s : 0, alongX ? 0 : s, z, profile, thickness).applyMatrix4(previewFrame);
    return {X: ((alongX ? v.x : v.y) - from) * dir, Y: -v.z};
  }
  const supports = useMemo(() => {
    const face = scene.supportFor(piece.part);
    const opposite = scene.byId.get(piece.part.opposite ?? '');
    return [face, opposite].flatMap((s) => {
      if (!s) return [];
      const frame = piece.world.clone().invert().multiply(s.world);
      const normal = new Vector3(0, 0, 1).transformDirection(frame);
      if (Math.abs(alongX ? normal.y : normal.x) < 0.999) return [];
      return s.paths.map((r) =>
        r.map((p) => {
          const v = new Vector3(p.X, p.Y, 0).applyMatrix4(frame);
          return {X: ((alongX ? v.x : v.y) - from) * dir, Y: -v.z};
        })
      );
    });
  }, [scene, piece, alongX, from, dir]);
  const front = stationPoints.map((s) => sidePoint(s, -thickness)),
    back = stationPoints.map((s) => sidePoint(s, 0));
  const section = [...front, ...back.reverse()];
  const drag = useRef<{
    grip: BendGrip;
    bend: Bend;
    piece: Piece;
    startX: number;
    at: number;
    value: number;
  } | null>(null);
  const [fixedView, setFixedView] = useState<ReturnType<typeof bounds> | null>(null);
  const blankView = [box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad].join(' ');
  const [fixedBlankView, setFixedBlankView] = useState<string>();
  function blankStation(e: PointerEvent<SVGElement>) {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.ownerSVGElement!.getScreenCTM()!.inverse()
    );
    return alongX ? pt.x : pt.y;
  }
  function grip(e: PointerEvent<SVGElement>, control: BendGrip) {
    if (e.button !== 0) return;
    const initial = {...piece, part: {...piece.part, bend: profile, bendPlacement: placement}};
    drag.current = {
      grip: control,
      bend: b,
      piece: initial,
      startX: e.clientX,
      at: blankStation(e),
      value: gripValue(initial, b, control),
    };
    setFixedView(view);
    setFixedBlankView(blankView);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function applyGrip(initial: Piece, bend: Bend, grip: BendGrip, value: number) {
    const fields = changePanelBend(initial, bend, index, grip, value);
    if (fields.width !== undefined || fields.height !== undefined) {
      setStock({
        width: fields.width ?? initial.part.width,
        height: fields.height ?? initial.part.height,
        stockOffset: fields.stockOffset,
      });
    }
    set(
      panelBends(fields.bend).length < panelBends(initial.part.bend).length
        ? flatPreview(initial, bend, grip)
        : (panelBends(fields.bend)[index] ?? flatPreview(initial, bend, grip))
    );
    setPlacement(fields.bendPlacement);
  }
  function move(e: PointerEvent<SVGElement>) {
    const gesture = drag.current;
    if (!gesture || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - gesture.startX;
    let value = gesture.value;
    if (isAngleGrip(gesture.grip) || gesture.grip === 'radius')
      value = scrubValue(gesture.grip, value, dx, e.altKey);
    else value += (blankStation(e) - gesture.at) * dir * (gesture.grip === 'startLine' ? 1 : -1);
    applyGrip(gesture.piece, gesture.bend, gesture.grip, value);
  }
  const after = b.start + dir * arc;
  const radiusPoint = sidePoint((b.start + after) / 2, -thickness / 2);
  const anglePoints = (
    [
      ['startAngle', b.start - dir * scale * 0.07],
      ['endAngle', after + dir * scale * 0.07],
    ] as const
  ).map(([control, s]) => ({control, point: sidePoint(s, -thickness / 2)}));
  const view = fixedView ?? bounds([section, anglePoints.map((a) => a.point)]);
  function release() {
    drag.current = null;
    setFixedView(null);
    setFixedBlankView(undefined);
  }
  const field = (label: string, value: number, min: number, max: number, apply: (v: number) => void) => (
    <NumberField
      label={t(label)}
      value={mm(value)}
      min={min}
      max={max}
      step={0.1}
      onChange={(v) => {
        if (v >= min && v <= max) apply(v);
      }}
    />
  );
  const patchPattern = (v: Partial<Bend>) => set({...b, ...v, testedRadius: undefined});
  return (
    <dialog
      ref={dialog}
      className="suite-dialog split-editor"
      aria-labelledby="bend-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="bend-heading">
        {t('Bend panel')} · {t(piece.part.name)}
        {bands.length > 1 ? ' · ' + t('Bend {n}', {n: String(index + 1)}) : ''}
      </h2>
      <div className="split-editor-body">
        <div className="split-controls">
          <label>
            {t('Bend along')}
            <select
              disabled={bands.length > 1}
              value={b.axis}
              onChange={(e) => {
                const axis = e.target.value as Bend['axis'],
                  base = axis === 'X' ? box.x : box.y,
                  span = axis === 'X' ? box.w : box.h;
                set({...b, axis, start: base + ((b.start - low) / length) * span});
              }}
            >
              <option value="X">{t('Width')}</option>
              <option value="Y">{t('Height')}</option>
            </select>
          </label>
          <label className="reverse-key">
            <input
              type="checkbox"
              disabled={bands.length > 1}
              checked={b.reverse}
              onChange={(e) => set({...b, reverse: e.target.checked, start: lo + hi - b.start})}
            />
            {t('Anchor opposite end')}
          </label>
          {field('First flat (mm)', lead, 0, 600, (n) =>
            applyGrip(
              {...piece, part: {...piece.part, bend: profile, bendPlacement: placement}},
              b,
              'startLine',
              n
            )
          )}
          {field('Inside radius (mm)', b.radius, 1, 600, (radius) => set({...b, radius}))}
          {field('Bend angle (°)', b.angle, -175, 175, (angle) => {
            set({...b, angle});
          })}
          <details>
            <summary>{t('Kerf pattern')}</summary>
            {!!recipes.length && (
              <label>
                {t('Saved bend settings')}
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value === '') return;
                    const {pitch, slit, bridge} = recipes[Number(e.target.value)];
                    patchPattern({pitch, slit, bridge});
                  }}
                >
                  <option value="">{t('Choose a test…')}</option>
                  {recipes.map((v, i) => (
                    <option value={i} key={i}>
                      R{v.radius} · {v.pitch} / {v.slit} / {v.bridge} mm
                    </option>
                  ))}
                </select>
              </label>
            )}
            {field('Row spacing (mm)', b.pitch, 1, 40, (pitch) => patchPattern({pitch}))}
            {field('Slit length (mm)', b.slit, 2, 100, (slit) => patchPattern({slit}))}
            {field('Bridge (mm)', b.bridge, 1, 30, (bridge) => patchPattern({bridge}))}
            {field('Tested minimum inside radius (mm)', b.testedRadius ?? 0, 0, 600, (radius) => {
              if (radius === 0 || radius >= 1) set({...b, testedRadius: radius || undefined});
            })}
          </details>
          {(['outer', 'inner'] as const).map((side) => {
            const choices = wraps.filter((w) => w.side === side);
            if (!choices.length) return null;
            return (
              <label key={side}>
                {t(side === 'outer' ? 'Outer face' : 'Inner face')} · {t('Length correction')}
                <select
                  value={choices.some((w) => w.facing === b.facing?.[side]) ? b.facing?.[side] : ''}
                  onChange={(e) => set({...b, facing: {...b.facing, [side]: e.target.value || undefined}})}
                >
                  <option value="">{t('Geometric length')}</option>
                  {choices.map((w) => (
                    <option key={w.facing} value={w.facing}>
                      {w.facing} · {w.gap > 0 ? '+' : ''}
                      {w.gap} mm
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <button onClick={() => setTesting(true)}>{t('Material tests')}</button>
          {testing && (
            <MaterialTests
              initialTab="radius"
              initial={piece.part}
              initialBend={b}
              project={testedProject}
              update={setTestedProject}
              close={() => setTesting(false)}
              useFacing={(side, name) => set({...b, facing: {...b.facing, [side]: name}})}
            />
          )}
          <p>
            {t('Bend band')} {mm(arc)} mm · {t('Second flat')} {mm(length - lead - arc)} mm
          </p>
          {!fits && (
            <p role="alert">
              {t(
                local
                  ? 'The bend band extends past the panel.'
                  : 'The bend must fit between the adjacent bends.'
              )}
            </p>
          )}
          {b.angle !== 0 && !hasRows && <p role="alert">{t('The bend band has no room for hinge cuts.')}</p>}
          {!minimum && <p>{t('Minimum radius is untested for this stock and pattern.')}</p>}
          {!!minimum && (
            <p>
              {t('Smallest passing radius')} · {minimum} mm
            </p>
          )}
          {tests.some((v) => v.radius === b.radius && v.result === 'fail') && (
            <p role="alert">{t('This radius failed the bend test.')}</p>
          )}
          {!!minimum && b.radius < minimum && (
            <p role="alert">{t('Inside radius is below the tested minimum.')}</p>
          )}
        </div>
        <div className="bend-views">
          <svg aria-label={t('Bend position on blank')} viewBox={fixedBlankView ?? blankView}>
            <path
              d={pathData(piece.designPaths)}
              fill="#d2af80"
              fillRule="evenodd"
              onPointerDown={(e) => {
                grip(e, 'startLine');
                if (drag.current) {
                  drag.current.at = b.start;
                  move(e);
                }
              }}
              onPointerMove={move}
              onLostPointerCapture={release}
            />
            <path
              d={pathData(cuts, false)}
              fill="none"
              stroke="#75553e"
              pointerEvents="none"
              vectorEffect="non-scaling-stroke"
            />
            <rect
              x={alongX ? lo : box.x}
              y={alongX ? box.y : lo}
              width={alongX ? hi - lo : box.w}
              height={alongX ? box.h : hi - lo}
              fill="var(--accent)"
              opacity=".25"
              pointerEvents="none"
            />
            {(['startLine', 'endLine'] as const).map((control) => {
              const at = control === 'startLine' ? b.start : after;
              return (
                <line
                  key={control}
                  aria-label={t(control === 'startLine' ? 'Move bend start' : 'Move bend end')}
                  x1={alongX ? at : box.x}
                  x2={alongX ? at : box.x + box.w}
                  y1={alongX ? box.y : at}
                  y2={alongX ? box.y + box.h : at}
                  stroke="var(--accent)"
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                  className="bend-grip"
                  onPointerDown={(e) => grip(e, control)}
                  onPointerMove={move}
                  onLostPointerCapture={release}
                />
              );
            })}
          </svg>
          <svg
            aria-label={t('Bend side view')}
            viewBox={`${view.x - pad} ${view.y - pad} ${Math.max(1, view.w) + 2 * pad} ${Math.max(1, view.h) + 2 * pad}`}
          >
            {!!supports.length && (
              <path
                d={pathData(supports)}
                fill="none"
                stroke="#8a8982"
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={pathData([section])}
              fill="#d2af80"
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
            />
            <rect
              aria-label={t('Inside radius (mm)') + ' · ' + t('Bend side view')}
              x={radiusPoint.X - scale * 0.02}
              y={radiusPoint.Y - scale * 0.02}
              width={scale * 0.04}
              height={scale * 0.04}
              fill="var(--accent)"
              className="bend-grip bend-radius"
              onPointerDown={(e) => grip(e, 'radius')}
              onPointerMove={move}
              onLostPointerCapture={release}
            >
              <title>{t('Adjust inside radius')}</title>
            </rect>
            {anglePoints.map(({control, point}) => (
              <circle
                key={control}
                aria-label={t(control === 'startAngle' ? 'Rotate first flat' : 'Rotate last flat')}
                cx={point.X}
                cy={point.Y}
                r={scale * 0.025}
                fill="var(--accent)"
                className="bend-grip bend-endAngle"
                onPointerDown={(e) => grip(e, control)}
                onPointerMove={move}
                onLostPointerCapture={release}
              >
                <title>{t(control === 'startAngle' ? 'Rotate first flat' : 'Rotate last flat')}</title>
              </circle>
            ))}
          </svg>
        </div>
      </div>
      <div className="split-actions">
        {piece.part.bend && (
          <button
            onClick={() =>
              save(
                {
                  ...stock,
                  bend: combined(),
                  bendPlacement: placementAtStation(placement, profile, combined(), thickness, from),
                },
                testedProject
              )
            }
          >
            {t('Remove bend')}
          </button>
        )}
        <button onClick={close}>{t('Cancel')}</button>
        <button
          disabled={!fits || (b.angle !== 0 && !hasRows)}
          onClick={() =>
            save(
              {...stock, bend: combined(b.angle === 0 ? undefined : b), bendPlacement: placement},
              testedProject
            )
          }
        >
          {t('Apply')}
        </button>
      </div>
    </dialog>
  );
}
