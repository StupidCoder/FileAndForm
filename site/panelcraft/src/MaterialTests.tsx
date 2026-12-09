import {useEffect, useMemo, useState} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import type {Paths, Point} from '../../cutcharm/src/model';
import {NumberField} from '../../shared/NumberField';
import {downloadFile} from '../../slicestack/src/export/download';
import {
  bendCoupon,
  formerProfile,
  staircaseCorrection,
  staircaseWrapCoupon,
  verificationWrapCoupon,
  witnessCount,
} from './bendCoupons';
import {
  matchingTrials,
  recordTrial,
  trialFor,
  validWrapCorrection,
  type BendTrial,
  type WrapSide,
} from './bendTrials';
import type {Bend} from './bends';
import {finishes, stockAllowance, stockKey, projectStocks, withStockFit, type Stock} from './stockFits';
import {t} from './i18n';
import {language} from '../../shared/locale';
import {WorkspaceTabs} from '../../shared/WorkspaceTabs';
import {ImportDialog} from '../../shared/ImportDialog';
import {FitTest, JointGuide, useJointFitSheet} from './JointFitTest';
import {WrapGuide} from './WrapGuide';
import type {Project} from './model';

function FormerGuide({trial, allowance}: {trial: BendTrial; allowance: number}) {
  const {gauge, stripSection, stopSection, stop, endPoint, keeperSection, gap, keeperAt} = formerProfile(
    trial,
    allowance,
  );
  const tStock = trial.thickness;
  const project = (point: Point, depth: number) => ({X: point.X + 0.6 * depth, Y: point.Y - 0.45 * depth});
  const section = (paths: Paths, depth: number) => paths.map((ring) => ring.map((p) => project(p, depth)));
  const solid = (paths: Paths, near: number, far: number, color: string) => {
    const faces = paths[0].map((p, i, ring) => {
      const q = ring[(i + 1) % ring.length];
      return [project(p, near), project(q, near), project(q, far), project(p, far)];
    });
    return (
      <g fill={color}>
        <path d={pathData(section(paths, far))} fillRule="evenodd" />
        {faces.map((face, i) => (
          <path key={i} d={pathData([face])} strokeWidth="0.12" />
        ))}
        <path d={pathData(section(paths, near))} fillRule="evenodd" />
      </g>
    );
  };
  const stopFace = (along: number) =>
    stop.map((ring) => ring.map((p) => project(endPoint({X: along, Y: p.Y}, true), p.X)));
  const extent = [...gauge, ...stopSection, ...keeperSection];
  const box = bounds([...section(extent, -tStock - 3), ...section(extent, gap + tStock + 3)]);
  return (
    <svg
      className="former-guide"
      role="img"
      aria-label={t('Assembled former')}
      viewBox={[box.x - 2, box.y - 2, box.w + 4, box.h + 4].join(' ')}
      stroke="#685544"
      strokeWidth="0.35"
    >
      {solid(gauge, gap, gap + tStock, '#d1ac7f')}
      {solid(stripSection, 0, gap, '#e5c798')}
      {solid(gauge, -tStock, 0, '#d1ac7f')}
      {solid(stopSection, -tStock - 3, -tStock, '#9bb2af')}
      <path d={pathData(stopFace(0))} fill="#8da7a4" fillRule="evenodd" />
      <path d={pathData(stopFace(tStock))} fill="#b0c7c4" fillRule="evenodd" />
      {solid(keeperSection, keeperAt - tStock / 2, keeperAt + tStock / 2, '#b8784e')}
    </svg>
  );
}

export type TestTab = 'joint' | 'radius' | 'wrap';
const testTabs = [
  {id: 'joint', label: 'Joint fit'},
  {id: 'radius', label: 'Bend radius'},
  {id: 'wrap', label: 'Veneer length'},
] as const;
const defaultTestBend: Bend = {
  start: 0,
  axis: 'X',
  reverse: false,
  angle: 90,
  radius: 25,
  pitch: 1.5,
  slit: 12,
  bridge: 2,
};

function recallPattern(trials: BendTrial[], stock: Stock, bend: Bend): Bend {
  const passed = trials.filter(
    (v) => stockKey(v) === stockKey(stock) && v.angle === bend.angle && v.result === 'pass',
  );
  const recipe = passed.filter((v) => v.radius === bend.radius).at(-1) ?? passed.at(-1);
  if (!recipe) return bend;
  const {radius, pitch, slit, bridge} = recipe;
  return {...bend, radius, pitch, slit, bridge};
}

export function MaterialTests({
  initial,
  initialBend,
  initialTab = 'joint',
  project,
  update,
  close,
  useFacing,
}: {
  initial: Stock;
  initialBend?: Bend;
  initialTab?: TestTab;
  project: Project;
  update: (next: Project) => void;
  close: () => void;
  useFacing?: (side: WrapSide, name: string) => void;
}) {
  const [tab, setTab] = useState<TestTab>(initialTab);
  const [stock, setStock] = useState<Stock>({stock: initial.stock, thickness: initial.thickness});
  const fit = useJointFitSheet(stock);
  const trials = project.bendTrials ?? [];
  const [bend, setBend] = useState<Bend>(() => {
    if (initialBend) return {...initialBend, angle: Math.abs(initialBend.angle)};
    return recallPattern(trials, initial, defaultTestBend);
  });
  const [side, setSide] = useState<WrapSide>('outer');
  const [facing, setFacing] = useState('Paper');
  const [dashInput, setDashInput] = useState('');
  const target = trialFor(stock, bend);
  useEffect(
    () => setDashInput(''),
    [
      stock.stock,
      stock.thickness,
      bend.angle,
      bend.radius,
      bend.pitch,
      bend.slit,
      bend.bridge,
      side,
      facing,
      tab,
    ],
  );
  const stockId = stockKey(stock);
  const stocks = new Map([...projectStocks(project), ...trials].map((v) => [stockKey(v), v]));
  const allowance = stockAllowance(project, stock);
  const sheet = useMemo(
    () => (tab === 'joint' ? undefined : bendCoupon(trialFor(stock, bend), allowance)),
    [tab, stock, bend, allowance],
  );
  function selectStock(next: Stock) {
    setStock({stock: next.stock, thickness: next.thickness});
    setBend(recallPattern(trials, next, bend));
  }
  const stockFields = (
    <>
      {stocks.size > 0 && (
        <label>
          {t('Project stock')}
          <select
            aria-label={t('Project stock')}
            value={stocks.has(stockId) ? stockId : ''}
            onChange={(e) => {
              const next = stocks.get(e.target.value);
              if (next) selectStock(next);
            }}
          >
            <option value="">{t('Choose a stock…')}</option>
            {[...stocks].map(([key, v]) => (
              <option key={key} value={key}>
                {t(v.stock)} · {v.thickness} mm
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t('Material')}
        <select
          aria-label={t('Material')}
          value={stock.stock}
          onChange={(e) => selectStock({...stock, stock: e.target.value as Stock['stock']})}
        >
          {Object.keys(finishes).map((name) => (
            <option key={name} value={name}>
              {t(name)}
            </option>
          ))}
        </select>
      </label>
      <NumberField
        label={t('Stock thickness (mm)')}
        value={stock.thickness}
        min={0.5}
        max={20}
        step={0.01}
        onChange={(n) => {
          if (n >= 0.5 && n <= 20) selectStock({...stock, thickness: n});
        }}
      />
    </>
  );
  const matches = matchingTrials(trials, target);
  const exact = matches.find((v) => v.radius === target.radius);
  const recipes = trials.filter((v) => stockKey(v) === stockId && v.angle === target.angle);
  const previous = exact?.wraps?.filter((w) => w.side === side) ?? [];
  const filename = [
    stock.stock,
    stock.thickness + 'mm',
    'R' + target.radius,
    target.angle + 'deg',
    'pitch' + bend.pitch,
    'slit' + bend.slit,
    'bridge' + bend.bridge,
  ].join('-');
  const field = (
    key: 'radius' | 'angle' | 'pitch' | 'slit' | 'bridge',
    label: string,
    min: number,
    max: number,
  ) => (
    <NumberField
      label={t(label)}
      value={bend[key]}
      min={min}
      max={max}
      step={0.1}
      onChange={(n) => {
        if (n >= min && n <= max) {
          const next = {...bend, [key]: n};
          setBend(key === 'angle' ? recallPattern(trials, stock, next) : next);
        }
      }}
    />
  );
  const save = (value: Parameters<typeof recordTrial>[2]) =>
    update({...project, bendTrials: recordTrial(trials, target, value)});
  const count = dashInput === '' ? NaN : Number(dashInput);
  const delta = staircaseCorrection(count);
  const canRecord = !!sheet && !!facing.trim() && validWrapCorrection(target, side, delta);
  const mm = (value: number) =>
    value.toLocaleString(language(), {
      signDisplay: 'exceptZero',
      minimumFractionDigits: 1,
      maximumFractionDigits: 2,
    }) + ' mm';
  let reading = '—';
  if (Number.isFinite(delta)) reading = mm(delta);
  if (count === 0) reading = '≤ ' + mm(staircaseCorrection(1) - 0.05);
  if (count === witnessCount) reading = '≥ ' + mm(staircaseCorrection(witnessCount - 1) + 0.05);
  const canUse =
    useFacing &&
    initialBend &&
    stockId === stockKey(initial) &&
    initialBend.radius === bend.radius &&
    Math.abs(initialBend.angle) === bend.angle &&
    initialBend.pitch === bend.pitch &&
    initialBend.slit === bend.slit &&
    initialBend.bridge === bend.bridge;
  function downloadPattern() {
    if (tab === 'joint') return fit.download();
    if (!sheet) return;
    if (tab === 'radius') downloadFile(sheet, 'tabbed-jig-' + filename + '.svg', 'image/svg+xml');
    else
      downloadFile(
        staircaseWrapCoupon(target, side),
        'wrap-' + side + '-' + filename + '-staircase.svg',
        'image/svg+xml',
      );
  }
  return (
    <ImportDialog
      title={t('Material tests')}
      fileName=""
      className="material-tests"
      closeLabel={t('Close')}
      onClose={close}
      headerAction={
        <button
          type="button"
          className="suite-button test-download"
          disabled={tab === 'joint' ? !fit.sheet : !sheet}
          onClick={downloadPattern}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />
          </svg>
          {t('Download SVG')}
        </button>
      }
      body={
        <>
          <WorkspaceTabs
            prefix="material-tests"
            label={t('Material tests')}
            active={tab}
            onSelect={setTab}
            tabs={testTabs.map((item) => ({...item, label: t(item.label)}))}
          />
          <div
            key={tab}
            role="tabpanel"
            id="material-tests-panel"
            aria-labelledby={'material-tests-tab-' + tab}
          >
            {tab === 'joint' ? (
              <JointGuide />
            ) : tab === 'wrap' ? (
              <WrapGuide side={side} />
            ) : (
              <div className="material-guide">
                <FormerGuide trial={target} allowance={allowance} />
                <div>
                  <p>
                    {t(
                      'Cut the jig and its marked strip. Bend the strip with the dashes on the face you want to measure. Seat the tabs in both profiles and slide the backstop onto their ends.',
                    )}
                  </p>
                  <p>
                    {t(
                      'Try smaller radii with fresh strips. Save the settings when the bend seats cleanly. Keep the assembled jig for the veneer length test.',
                    )}
                  </p>
                </div>
              </div>
            )}
            {tab === 'joint' ? (
              <FitTest
                fit={fit}
                stock={stock}
                project={project}
                stockFields={stockFields}
                apply={(v, n) => {
                  const next = withStockFit(project, v, n);
                  if (next !== project) update(next);
                }}
              />
            ) : (
              <div className="material-test-body">
                <div className="split-controls">
                  <h3>{t('Test settings')}</h3>
                  {stockFields}
                  {field('angle', 'Bend angle (°)', 1, 175)}
                  {!!recipes.length && (
                    <label>
                      {t('Saved jig settings')}
                      <select
                        aria-label={t('Saved jig settings')}
                        value=""
                        onChange={(e) => {
                          if (e.target.value === '') return;
                          const v = recipes[Number(e.target.value)];
                          setBend({
                            ...bend,
                            radius: v.radius,
                            pitch: v.pitch,
                            slit: v.slit,
                            bridge: v.bridge,
                          });
                        }}
                      >
                        <option value="">{t('Choose a test…')}</option>
                        {recipes.map((v, i) => (
                          <option key={i} value={i}>
                            R{v.radius} · {v.pitch} / {v.slit} / {v.bridge} mm
                            {v.result ? ' · ' + t(v.result === 'pass' ? 'Passed' : 'Failed') : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {field(
                    'radius',
                    tab === 'radius' ? 'Trial inside radius (mm)' : 'Jig inside radius (mm)',
                    1,
                    600,
                  )}
                  {field('pitch', 'Row spacing (mm)', 1, 40)}
                  {field('slit', 'Slit length (mm)', 2, 100)}
                  {field('bridge', 'Bridge (mm)', 1, 30)}
                  {tab === 'wrap' && (
                    <label>
                      {t('Wrap face')}
                      <select
                        aria-label={t('Wrap face')}
                        value={side}
                        onChange={(e) => setSide(e.target.value as WrapSide)}
                      >
                        <option value="outer">{t('Outer face')}</option>
                        <option value="inner">{t('Inner face')}</option>
                      </select>
                    </label>
                  )}
                  {!sheet && <p role="alert">{t('The test strip has no hinge cuts at these settings.')}</p>}
                </div>
                <div className="split-controls test-results">
                  <h3>{t('Test result')}</h3>
                  {tab === 'radius' ? (
                    <>
                      <p>
                        {t(
                          'Save the row spacing, slit length and bridge for this stock, angle and tested radius.',
                        )}
                      </p>
                      <button className="primary" disabled={!sheet} onClick={() => save('pass')}>
                        {t('Save passing bend settings')}
                      </button>
                      <button disabled={!sheet} onClick={() => save('fail')}>
                        {t('Record failure')}
                      </button>
                      {matches
                        .filter((v) => v.result)
                        .map((v) => (
                          <p role="status" key={v.radius}>
                            R{v.radius} · {t(v.result === 'pass' ? 'Passed' : 'Failed')} · {v.pitch} /{' '}
                            {v.slit} / {v.bridge} mm
                          </p>
                        ))}
                    </>
                  ) : (
                    <>
                      <label>
                        {t('Tested facing (material and thickness)')}
                        <input value={facing} maxLength={80} onChange={(e) => setFacing(e.target.value)} />
                      </label>
                      <div className="wrap-reading">
                        <label>
                          {t('Visible dashes')}
                          <input
                            type="number"
                            min={0}
                            max={witnessCount}
                            step={1}
                            value={dashInput}
                            onChange={(e) => setDashInput(e.target.value)}
                          />
                        </label>
                        <output aria-label={t('Length correction')} aria-live="polite">
                          {reading}
                        </output>
                      </div>
                      <button
                        className="primary"
                        disabled={!canRecord}
                        onClick={() => {
                          const material = facing.trim();
                          save({side, facing: material, gap: delta});
                          setDashInput('');
                          if (canUse) useFacing(side, material);
                        }}
                      >
                        {t(canUse ? 'Record and use measurement' : 'Record measurement')}
                      </button>
                      {previous.length > 0 && (
                        <p>
                          {t(
                            'Seat the verification strip against the backstop and align the first hole. Wrap it smoothly. If the far hole stops short of the jig hole, lengthen the strip. If it passes the hole, shorten it.',
                          )}
                        </p>
                      )}
                      {previous.map((w) => (
                        <div className="wrap-verification" role="group" aria-label={w.facing} key={w.facing}>
                          <p role="status">
                            {w.facing} · {mm(w.gap)}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              const material = w.facing.replace(/[^\p{L}\p{N}._-]+/gu, '-');
                              downloadFile(
                                verificationWrapCoupon(target, w),
                                'verify-' + material + '-' + w.side + '-' + filename + '-' + w.gap + 'mm.svg',
                                'image/svg+xml',
                              );
                            }}
                          >
                            {t('Download verification strip (SVG)')}
                          </button>
                          <details>
                            <summary>{t('Fine-tune saved correction')}</summary>
                            <div className="wrap-nudges">
                              {[-0.05, 0.05].map((step) => {
                                const gap = Math.round((w.gap + step) * 100) / 100;
                                return (
                                  <button
                                    type="button"
                                    key={step}
                                    disabled={!validWrapCorrection(target, w.side, gap)}
                                    onClick={() => save({...w, gap})}
                                  >
                                    {step < 0 ? t('Shorten by 0.05 mm') : t('Lengthen by 0.05 mm')}
                                  </button>
                                );
                              })}
                            </div>
                          </details>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      }
    />
  );
}
