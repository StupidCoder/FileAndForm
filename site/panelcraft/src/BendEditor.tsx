import {MaterialTests} from './MaterialTests';
import {stockKey} from './stockFits';
import {matchingTrials, trialFor} from './bendTrials';
import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import {NumberField} from '../../shared/NumberField';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import {Vector3} from 'three';
import type {Piece, Scene, Project} from './model';
import {bandLength, bendFits, bendRange, bendStations, foldedPoint, hingeCuts, type Bend} from './bends';
import {t} from './i18n';

const mm = (v: number) => Number(v.toFixed(2));
export function BendEditor({
  piece,
  scene,
  project,
  save,
  close,
}: {
  piece: Piece;
  scene: Scene;
  project: Project;
  save: (bend: Bend | undefined, project: Project) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const box = bounds(piece.designPaths),
    thickness = piece.part.thickness;
  const [b, set] = useState<Bend>(
    () =>
      piece.part.bend ?? {
        axis: 'X',
        reverse: false,
        start: box.x + box.w / 3,
        radius: mm(Math.max(1, Math.min(25, box.w / 4) - thickness / 2)),
        angle: 90,
        pitch: 2.5,
        slit: 12,
        bridge: 2,
      },
  );
  const [testedProject, setTestedProject] = useState(project);
  const trials = testedProject.bendTrials ?? [];
  const recipes = trials.filter(
    (v) => v.result === 'pass' && stockKey(v) === stockKey(piece.part) && v.angle === Math.abs(b.angle),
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
  const cuts = useMemo(() => hingeCuts(piece.paths, b, thickness), [piece, b, thickness]);
  const fits = bendFits(b, thickness, piece.designPaths),
    hasRows = cuts.length > 0;
  const [lo, hi] = bendRange(b, thickness);
  const scale = Math.max(length, 2 * (b.radius + thickness), 10),
    pad = scale * 0.12;
  const stationPoints = [
    from,
    ...bendStations(b, thickness).sort((a, c) => (a - c) * dir),
    from + dir * length,
  ];
  function sidePoint(s: number, z: number) {
    const v = foldedPoint(alongX ? s : 0, alongX ? 0 : s, z, b, thickness);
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
        }),
      );
    });
  }, [scene, piece, alongX, from, dir]);
  const front = stationPoints.map((s) => sidePoint(s, -thickness)),
    back = stationPoints.map((s) => sidePoint(s, 0));
  const section = [...front, ...back.reverse()];
  const drag = useRef<'station' | 'angle' | 'radius' | null>(null);
  const [fixedView, setFixedView] = useState<ReturnType<typeof bounds> | null>(null);
  function point(e: PointerEvent<SVGElement>) {
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.ownerSVGElement!.getScreenCTM()!.inverse(),
    );
  }
  function grip(e: PointerEvent<SVGElement>, what: 'station' | 'angle' | 'radius') {
    if (e.button !== 0) return;
    drag.current = what;
    setFixedView(view);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<SVGElement>) {
    if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const p = point(e);
    if (drag.current === 'station') {
      const v = alongX ? p.x : p.y;
      set({...b, start: mm(Math.max(low, Math.min(low + length, v)))});
    } else if (drag.current === 'radius') {
      const radius = Math.sign(b.angle) * (thickness / 2 - p.y) - thickness / 2;
      set({...b, radius: mm(Math.max(1, Math.min(600, radius)))});
    } else {
      const sign = Math.sign(b.angle),
        r = b.radius + thickness / 2;
      const theta = Math.atan2(Math.max(0, p.x - lead), r - sign * (thickness / 2 - p.y));
      set({...b, angle: sign * Math.max(1, Math.min(175, Math.round((theta * 180) / Math.PI)))});
    }
  }
  const end = sidePoint(b.start + dir * arc, -thickness / 2);
  const center = {X: lead, Y: thickness / 2 - Math.sign(b.angle) * (b.radius + thickness / 2)};
  const view = fixedView ?? bounds([section, [center]]);
  function release() {
    drag.current = null;
    setFixedView(null);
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
      </h2>
      <div className="split-editor-body">
        <div className="split-controls">
          <label>
            {t('Bend along')}
            <select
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
              checked={b.reverse}
              onChange={(e) => set({...b, reverse: e.target.checked, start: lo + hi - b.start})}
            />
            {t('Anchor opposite end')}
          </label>
          {field('First flat (mm)', lead, 0, length, (n) => set({...b, start: from + dir * n}))}
          {field('Inside radius (mm)', b.radius, 1, 600, (radius) => set({...b, radius}))}
          {field('Bend angle (°)', b.angle, -175, 175, (angle) => {
            if (Math.abs(angle) >= 1) set({...b, angle});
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
          {!fits && <p role="alert">{t('The bend band extends past the panel.')}</p>}
          {!hasRows && <p role="alert">{t('The bend band has no room for hinge cuts.')}</p>}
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
          <svg
            aria-label={t('Bend position on blank')}
            viewBox={`${box.x - pad} ${box.y - pad} ${box.w + 2 * pad} ${box.h + 2 * pad}`}
          >
            <path
              d={pathData(piece.designPaths)}
              fill="#d2af80"
              fillRule="evenodd"
              onPointerDown={(e) => {
                grip(e, 'station');
                move(e);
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
            <line
              x1={alongX ? b.start : box.x}
              x2={alongX ? b.start : box.x + box.w}
              y1={alongX ? box.y : b.start}
              y2={alongX ? box.y + box.h : b.start}
              stroke="var(--accent)"
              strokeWidth={4}
              vectorEffect="non-scaling-stroke"
              className="bend-grip"
              onPointerDown={(e) => grip(e, 'station')}
              onPointerMove={move}
              onLostPointerCapture={release}
            />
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
            <line
              x1={center.X}
              y1={center.Y}
              x2={end.X}
              y2={end.Y}
              stroke="var(--accent)"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
            <rect
              aria-label={t('Inside radius (mm)') + ' · ' + t('Bend side view')}
              x={center.X - scale * 0.02}
              y={center.Y - scale * 0.02}
              width={scale * 0.04}
              height={scale * 0.04}
              fill="var(--accent)"
              className="bend-grip"
              onPointerDown={(e) => grip(e, 'radius')}
              onPointerMove={move}
              onLostPointerCapture={release}
            >
              <title>{t('Inside radius (mm)')}</title>
            </rect>
            <circle
              aria-label={t('Bend angle')}
              cx={end.X}
              cy={end.Y}
              r={scale * 0.025}
              fill="var(--accent)"
              className="bend-grip"
              onPointerDown={(e) => grip(e, 'angle')}
              onPointerMove={move}
              onLostPointerCapture={release}
            />
          </svg>
        </div>
      </div>
      <div className="split-actions">
        {piece.part.bend && (
          <button onClick={() => save(undefined, testedProject)}>{t('Remove bend')}</button>
        )}
        <button onClick={close}>{t('Cancel')}</button>
        <button disabled={!fits || !hasRows} onClick={() => save(b, testedProject)}>
          {t('Apply')}
        </button>
      </div>
    </dialog>
  );
}
