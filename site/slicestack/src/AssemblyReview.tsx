import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { ModelAsset } from '../../shared/posed-model';
import { NumberField } from '../../shared/NumberField';
import type { AssemblyAnalysis } from './geometry/assembly';
import type { MarkingResult } from './geometry/markings';
import { DEFAULT_MARKINGS } from './geometry/markingSettings';
import { suggestedOmissions } from './geometry/omissions';
import { polygonBoolean } from './geometry/polygonBoolean';
import type { SliceResult, SliceSetup } from './geometry/types';
import { LayerInspector } from './LayerInspector';
import { mm } from './PhysicalSetup';
import { StackViewport, type StackCamera } from './StackViewport';
import type { SlicesDocument } from './storage';
import { setMarkingSettings, setOmittedPieces } from './store';
import { t } from './i18n';

export function AssemblyReview({ asset, setup, document, original, result, analysis, piece, onPiece, camera }: {
  asset: ModelAsset; setup: SliceSetup; document: SlicesDocument; original: SliceResult; result: SliceResult;
  analysis: AssemblyAnalysis; piece?: string; onPiece: (id: string) => void; camera: RefObject<StackCamera | undefined>;
}) {
  const { steps } = analysis;
  const [lastStep, setLastStep] = useState(1);
  const [groupsBeforeSkip, setGroupsBeforeSkip] = useState<number>();
  const [showMarks, setShowMarks] = useState(false);
  const [markData, setMarkData] = useState<{ source: SliceResult; settings: typeof DEFAULT_MARKINGS; result?: MarkingResult; error?: string }>();
  const markingSettings = document.markingSettings ?? DEFAULT_MARKINGS;
  const stepIndex = useMemo(() => new Map(steps.map(({ piece }, index) => [piece, index + 1])), [steps]);
  const shapes = useMemo(() => new Map(result.layers.flatMap(layer => layer.pieces.map(shape => [shape.id, shape] as const))), [result.layers]);
  const reviews = useMemo(() => new Map(analysis.pieces.map(part => [part.id, part])), [analysis.pieces]);
  const issues = useMemo(() => steps.flatMap(({ piece }, index) => reviews.get(piece)!.warnings.length ? [index + 1] : []), [steps, reviews]);
  const step = Math.min(stepIndex.get(piece ?? '') ?? lastStep, steps.length);
  const current = steps[step - 1];
  const assessment = current && reviews.get(current.piece);
  const layer = assessment && result.layers[assessment.layer];
  const omitted = document.omittedPieceIds ?? [];
  const suggestions = useMemo(() => suggestedOmissions(original).filter(id => !omitted.includes(id)), [original, omitted]);
  const newGroups = Math.max(0, analysis.groups - (groupsBeforeSkip ?? analysis.groups));
  const glueFaces = useMemo(() => {
    if (!current?.connections.length) return [];
    const epsilon = Math.max(1e-8, ...result.modelSizeMm.map(size => size * 1e-7));
    const clip = polygonBoolean(epsilon);
    const shape = shapes.get(current.piece)!;
    return current.connections.map(connection => {
      const neighbor = shapes.get(connection.piece)!;
      return { ...connection, area: clip.intersection([shape.outer, ...shape.holes], [neighbor.outer, ...neighbor.holes]) };
    });
  }, [current, shapes, result.modelSizeMm]);

  useEffect(() => {
    if (!showMarks || !result.pieceCount) return;
    const worker = new Worker(new URL('./markingsWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      setMarkData({ source: result, settings: markingSettings, result: data.result, error: data.error });
      worker.terminate();
    };
    worker.onerror = () => {
      setMarkData({ source: result, settings: markingSettings, error: 'Could not generate assembly markings.' });
      worker.terminate();
    };
    worker.postMessage({ result, settings: markingSettings });
    return () => worker.terminate();
  }, [showMarks, result, markingSettings]);

  function inspect(next: number) {
    const selected = steps[next - 1];
    if (!selected) return;
    setLastStep(next);
    onPiece(selected.piece);
  }

  function skip(ids: string[]) {
    setLastStep(step);
    setGroupsBeforeSkip(analysis.groups);
    setOmittedPieces([...omitted, ...ids]);
  }

  const activeMarks = markData?.source === result && markData.settings === markingSettings ? markData : undefined;
  const marks = showMarks && layer ? activeMarks?.result?.contacts.filter(mark => mark.layer === layer.index) ?? [] : [];
  return <>
    <aside className="slices-sidebar" aria-label={t('Stack controls')}>
      <section className="workbench-panel">
        <h2>{t('Assembly order')}</h2>
        <div className={issues.length ? 'stack-status stack-status--check' : 'stack-status'} role="status">
          <strong>{steps.length ? t('{count} pieces', { count: steps.length }) : t('No pieces to stack')}</strong>
          {!!steps.length && <span>{t(analysis.groups === 1 ? 'One connected group' : '{count} connected groups', { count: analysis.groups })}
            {issues.length > 0 && <> · {t(issues.length === 1 ? 'One piece to review' : '{count} pieces to review', { count: issues.length })}</>}</span>}
        </div>
        {!!steps.length && <>
          <label className="field"><span>{t('Assembly step')} <output>{step} / {steps.length}</output></span>
            <input type="range" min={1} max={steps.length} value={step} aria-label={t('Assembly step')}
              aria-valuetext={t('Step {step} of {total}, piece {piece}', { step, total: steps.length, piece: current.piece })}
              onChange={event => inspect(event.currentTarget.valueAsNumber)}/></label>
          <div className="workbench-segmented">
            <button type="button" disabled={step <= 1} onClick={() => inspect(step - 1)}>{t('Previous step')}</button>
            <button type="button" disabled={step >= steps.length} onClick={() => inspect(step + 1)}>{t('Next step')}</button>
          </div>
          {!!issues.length && <div className="workbench-segmented">
            <button type="button" onClick={() => inspect([...issues].reverse().find(index => index < step) ?? issues[issues.length - 1])}>{t('Previous issue')}</button>
            <button type="button" onClick={() => inspect(issues.find(index => index > step) ?? issues[0])}>{t('Next issue')}</button>
          </div>}
        </>}
        {!!suggestions.length && <button type="button" onClick={() => skip(suggestions)}>{t('Skip suggested pieces')}</button>}
        {!!omitted.length && <button type="button" onClick={() => { setGroupsBeforeSkip(undefined); setOmittedPieces([]); }}>
          {t('Restore all pieces')}</button>}
        {!!newGroups && <p className="warn" role="status">{t(newGroups === 1 ?
          'Skipping pieces created one additional separate group.' : 'Skipping pieces created {count} additional separate groups.',
          { count: newGroups })}</p>}
      </section>
      {!!steps.length && <section className="workbench-panel">
        <label className="toggle"><input type="checkbox" checked={showMarks} onChange={event => setShowMarks(event.target.checked)}/>
          {t('Show hidden markings')}</label>
        {showMarks && <>
          <NumberField label={t('Hidden margin (mm)')} value={markingSettings.clearanceMm} min={.1} max={5} step={.1}
            onChange={clearanceMm => setMarkingSettings({ ...markingSettings, clearanceMm })}/>
          <NumberField label={t('Number height (mm)')} value={markingSettings.labelHeightMm} min={1} max={8} step={.5}
            onChange={labelHeightMm => setMarkingSettings({ ...markingSettings, labelHeightMm })}/>
          {activeMarks?.error && <p className="warn">{t(activeMarks.error)}</p>}
        </>}
      </section>}
    </aside>
    <section className="slices-preview stack-stage" aria-label={t('Stack preview')}>
      {!!steps.length && <div className="stack-split">
        <div className="stack-scene">
          <StackViewport asset={asset} setup={setup} result={result} sourceView={document.viewQuaternion} cameraState={camera}
            inspection={{ source: false, gap: 0, through: result.layers.length, piece: current.piece, step,
              onLayer: () => {}, onPiece: id => inspect(stepIndex.get(id)!) }}/>
        </div>
        {layer && assessment && <div className="stack-inspector">
          <section className="workbench-panel piece-review" aria-label={t('Assembly step')}>
            <h2>{t('Piece')} {current.piece}</h2>
            {current.connections.length ? <ul className="assembly-connections">
              {current.connections.map(connection => <li key={connection.piece} data-face={connection.face}>
                <span>{t(connection.face === 'top' ? 'Glue to the underside of piece {id}' : 'Glue on top of piece {id}', { id: connection.piece })}</span>
                <small className="muted">{t('{area} mm² contact', { area: mm(connection.areaMm2) })}</small>
              </li>)}
            </ul> : <p>{t(assessment.grounded ? 'Place this piece as the base of its group.' : 'Start a separate group here.')}</p>}
            {current.connections.length > 0 && current.connections.every(connection => connection.face === 'top') &&
              <p className="muted">{t('Support this piece while the glue sets.')}</p>}
            {assessment.warnings.map(warning => <p className="warn" key={warning}>{t(warning)}</p>)}
            <button type="button" onClick={() => skip([current.piece])}>{t('Skip piece')}</button>
          </section>
          <LayerInspector key={layer.index} result={result} index={layer.index} piece={current.piece} markings={marks}
            glueFaces={glueFaces} onPiece={id => { const next = stepIndex.get(id); if (next !== undefined) inspect(next); }}/>
        </div>}
      </div>}
    </section>
  </>;
}
