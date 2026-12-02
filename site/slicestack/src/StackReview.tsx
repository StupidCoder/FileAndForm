import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { ModelAsset } from '../../shared/posed-model';
import { NumberField } from '../../shared/NumberField';
import { suggestedOmissions } from './geometry/omissions';
import type { MarkingResult } from './geometry/markings';
import { DEFAULT_MARKINGS } from './geometry/markingSettings';
import { MAX_MIN_FEATURE_MM, type SliceResult, type SliceSetup } from './geometry/types';
import { LayerInspector } from './LayerInspector';
import { mm, SliceOptions } from './PhysicalSetup';
import { StackViewport, type StackCamera } from './StackViewport';
import type { SlicesDocument } from './storage';
import { setLayerRepair, setMarkingSettings, setOmittedPieces, setSliceSetup } from './store';
import { t } from './i18n';

export type Selection = { layer: number; piece?: string };

export function StackReview({
  asset, document, setup, original, result, selection, select, camera, updating, computationError, onRetry, onModel, onCut,
}: {
  asset: ModelAsset; document: SlicesDocument; setup: SliceSetup; original: SliceResult; result: SliceResult;
  selection?: Selection; select: (value: Selection | undefined) => void; camera: RefObject<StackCamera | undefined>;
  updating: boolean; computationError?: string; onRetry: () => void; onModel: () => void; onCut: () => void;
}) {
  const [source, setSource] = useState(false);
  const [visibleLayers, setVisibleLayers] = useState<number>();
  const [gap, setGap] = useState(0);
  const [showMarks, setShowMarks] = useState(false);
  const [markData, setMarkData] = useState<{ source: SliceResult; settings: typeof DEFAULT_MARKINGS; result?: MarkingResult; error?: string }>();
  const markingSettings = document.markingSettings ?? DEFAULT_MARKINGS;
  const canCut = !updating && !computationError && result.valid && !!result.pieceCount && !!result.assembly && !result.assembly.error;
  useEffect(() => {
    if (!showMarks || !canCut) return;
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
  }, [showMarks, result, markingSettings, canCut]);

  const layer = selection && result.layers[selection.layer];
  const selectedPiece = layer?.pieces.find(part => part.id === selection?.piece);
  const contacts = selectedPiece && result.assembly?.contacts.filter(c => c.below === selectedPiece.id || c.above === selectedPiece.id);
  const assessment = selectedPiece && result.assembly?.pieces.find(p => p.id === selectedPiece.id);
  const activeMarks = markData?.source === result && markData.settings === markingSettings ? markData : undefined;
  const marks = showMarks && layer ? activeMarks?.result?.contacts.filter(mark => mark.layer === layer.index) ?? [] : [];
  const outlineNotes = result.issues.filter(issue => issue.layer === undefined);
  const failures = result.layers.filter(layer => !layer.valid);
  const repairs = result.layers.filter(layer => layer.valid && layer.repair &&
    (layer.repair.shortGaps || layer.repair.attachedPaths || layer.repair.trimmedBranches || layer.repair.separatedContacts || setup.repairMode === 'assisted'));
  const empty = result.layers.filter(layer => layer.valid && !layer.pieces.length).length;
  const count = result.layers.length;
  const readyPieces = result.layers.reduce((total, layer) => total + (layer.valid ? layer.pieces.length : 0), 0);
  const through = Math.min(visibleLayers ?? count, count);
  const suggestions = useMemo(() => suggestedOmissions(original), [original]);
  const omitted = document.omittedPieceIds ?? [];
  const omissions = new Set(omitted);
  const assembly = result.assembly;
  const warnings = assembly?.pieces.filter(p => p.warnings.length) ?? [];

  function inspectIssue(index: number) {
    setVisibleLayers(undefined);
    setSource(false);
    select({ layer: index });
  }

  return <>
    <aside className="slices-sidebar" aria-label={t('Stack controls')}>
      <section className="workbench-panel">
        <h2>{t('Stack review')}</h2>
        <div className={failures.length || !result.valid || computationError || assembly?.error ? 'stack-status stack-status--check' : 'stack-status'} role="status">
          <strong>{t('{ready} of {total} layers ready', { ready: count - failures.length, total: count })}</strong>
          {computationError ? <span>{t(computationError)}</span> : updating ? <span>{t('Updating stack…')}</span> : <span>{t('{count} pieces', { count: readyPieces })} · {mm(result.plannedStackMm)} mm</span>}
          {!!repairs.length && <span>{t('{count} layers repaired', { count: repairs.length })}</span>}
          {!!empty && <span>{t('{count} layers without material', { count: empty })}</span>}
        </div>
        {computationError && <button type="button" onClick={onRetry}>{t('Retry slicing')}</button>}
        {assembly?.error && <p className="warn">{t(assembly.error)}</p>}
        {!!failures.length && <button className="suite-button" onClick={() => inspectIssue(failures[0].index)}>{t('Review issues ({count})', { count: failures.length })}</button>}
        {!!repairs.length && <button type="button" onClick={() => {
          const next = repairs.find(item => item.index > (selection?.layer ?? -1)) ?? repairs[0];
          inspectIssue(next.index);
        }}>{t('Inspect repaired layers')}</button>}
        {outlineNotes.some(issue => issue.severity === 'error') && <p className="warn">
          {t(outlineNotes.find(issue => issue.severity === 'error')!.message)}</p>}
        {!!outlineNotes.length && <details className="workbench-details">
          <summary>{t('Model notes')}</summary>
          {outlineNotes.map(issue => <p className={issue.severity === 'error' ? 'warn' : 'muted'} key={issue.code}>{t(issue.message)}</p>)}
        </details>}
        <div className="workbench-segmented" role="group" aria-label={t('Stack display')}>
          <button type="button" aria-pressed={!source} onClick={() => setSource(false)}>{t('Plywood')}</button>
          <button type="button" aria-pressed={source} onClick={() => setSource(true)}>{t('Source model')}</button>
        </div>
        <label className="field"><span>{t('Layers shown')} <output>{through} / {count}</output></span>
          <input type="range" min={1} max={count} value={through} aria-label={t('Layers shown')} onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            setSource(false); setVisibleLayers(value); select({ layer: value - 1 });
          }}/></label>
        {through < count && <button type="button" onClick={() => setVisibleLayers(undefined)}>{t('Show full stack')}</button>}
        <label className="field"><span>{t('Exploded gap')} <output>{mm(gap)} mm</output></span>
          <input type="range" min={0} max={setup.thicknessMm * 3} step={setup.thicknessMm / 10}
            value={Math.min(gap, setup.thicknessMm * 3)} aria-label={t('Exploded gap')}
            onChange={event => { setSource(false); setGap(event.currentTarget.valueAsNumber); }}/></label>
        <NumberField label={t('Minimum cut feature (mm)')} value={document.setup?.minimumFeatureMm ?? 0}
          min={0} max={MAX_MIN_FEATURE_MM} step={.1} onChange={minimumFeatureMm => setSliceSetup({ minimumFeatureMm })}/>
        <p className="muted">{t('Removes thin material and tiny pieces. Set to 0 to keep all details.')}</p>
        <button type="button" className="suite-button workbench-primary" disabled={!canCut} onClick={onCut}>{t('Arrange cut layout')}</button>
        <button type="button" className="suite-button" onClick={onModel}>{t('Adjust model setup')}</button>
        <SliceOptions setup={document.setup ?? setup}/>
      </section>
      {assembly && !assembly.error && <details className="workbench-details">
        <summary>{t('Assembly')} · {t('{count} warnings', { count: warnings.length })}</summary>
        <div className="workbench-panel">
          <p className="muted">{t('{count} connected groups', { count: assembly.groups })}</p>
          {!!warnings.length && <button type="button" onClick={() => {
            const next = warnings.findIndex(p => p.id === selection?.piece) + 1;
            const candidate = warnings[next % warnings.length];
            setVisibleLayers(undefined); select({ layer: candidate.layer, piece: candidate.id });
          }}>{t('Next review piece')}</button>}
          {suggestions.some(id => !omissions.has(id)) && <button type="button" disabled={updating || !!computationError}
            onClick={() => setOmittedPieces([...omitted, ...suggestions])}>{t('Skip suggested pieces')}</button>}
          {!!omitted.length && <button type="button" disabled={updating || !!computationError}
            onClick={() => setOmittedPieces([])}>{t('Restore all pieces')}</button>}
          <label className="toggle"><input type="checkbox" checked={showMarks} disabled={!canCut}
            onChange={event => { setShowMarks(event.target.checked); if (!layer) select({ layer: 0 }); }}/>
            {t('Show hidden markings')}</label>
          {showMarks && <>
            <NumberField label={t('Hidden margin (mm)')} value={markingSettings.clearanceMm} min={.1} max={5} step={.1}
              onChange={clearanceMm => setMarkingSettings({ ...markingSettings, clearanceMm })}/>
            <NumberField label={t('Number height (mm)')} value={markingSettings.labelHeightMm} min={1} max={8} step={.5}
              onChange={labelHeightMm => setMarkingSettings({ ...markingSettings, labelHeightMm })}/>
            {activeMarks?.error && <p className="warn">{t(activeMarks.error)}</p>}
          </>}
        </div>
      </details>}
    </aside>
    <section className="slices-preview stack-stage" aria-label={t('Stack preview')} aria-busy={updating}>
      <div className="stack-split">
        <div className="stack-scene">
          <StackViewport asset={asset} setup={setup} result={result} sourceView={document.viewQuaternion} cameraState={camera}
            inspection={{ source, through, gap: Math.min(gap, setup.thicknessMm * 3), layer: layer?.index, piece: selectedPiece?.id,
              onLayer: inspectIssue, onPiece: (piece, layer) => select({ layer, piece }) }}/>
          <div className="stack-scene-footer">
            <label>{t('Inspect layer')} <input type="number" aria-label={t('Inspect layer')} value={layer ? layer.index + 1 : ''}
              min={1} max={count} placeholder="–" onChange={event => {
                const value = event.currentTarget.valueAsNumber;
                if (Number.isInteger(value) && value >= 1 && value <= count) {
                  if (value > through) setVisibleLayers(undefined);
                  select({ layer: value - 1 });
                }
              }}/></label>
            {!!failures.length && <div className="stack-issue-strip" aria-label={t('Unresolved layers')}>
              {failures.map(failed => <button key={failed.index} className="issue-marker" type="button"
                aria-label={t('Review layer {index}', { index: failed.index + 1 })} aria-pressed={layer?.index === failed.index}
                onClick={() => inspectIssue(failed.index)}>{failed.index + 1}</button>)}
            </div>}
          </div>
        </div>
        {layer && <div className="stack-inspector">
          <div className="stack-inspector-actions">
            <button type="button" onClick={() => select(undefined)}>{t('Close section')}</button>
            {failures.length > 1 && <button type="button" onClick={() => {
              const next = failures.find(item => item.index > layer.index) ?? failures[0];
              inspectIssue(next.index);
            }}>{t('Next issue')}</button>}
          </div>
          <LayerInspector key={layer.index} result={result} index={layer.index} piece={selectedPiece?.id}
            onPiece={piece => select({ layer: layer.index, piece })} markings={marks}/>
          {layer.suggestion && <button type="button" className="suite-button workbench-primary" disabled={updating || !!computationError}
            onClick={() => setLayerRepair(layer.index, layer.suggestion!.action)}>
            {t(layer.suggestion.action === 'trim-branches' ? 'Trim branches on layer {index}' :
              layer.suggestion.action === 'separate-contacts' ? 'Separate touching outlines' : 'Apply repair to layer {index}',
              { index: layer.index + 1 })}</button>}
          {layer.valid && setup.layerRepairs?.[layer.index] !== undefined && <button type="button"
            disabled={updating || !!computationError} onClick={() => setLayerRepair(layer.index)}>{t('Undo layer repair')}</button>}
          {!layer.valid && !layer.suggestion && <p className="muted">{t('Try a different slice direction or sampling offset.')}</p>}
          {selectedPiece && <section className="workbench-panel piece-review">
            <h2>{t('Piece')} {selectedPiece.id}</h2>
            <p className="muted">{mm(selectedPiece.areaMm2)} mm²</p>
            {assessment && <>
              {assessment.warnings.map(warning => <p className="warn" key={warning}>{t(warning)}</p>)}
              <div className="workbench-segmented">{contacts?.map(contact => {
                const other = contact.below === selectedPiece.id ? contact.above : contact.below;
                const neighbor = assembly?.pieces.find(p => p.id === other);
                return neighbor && <button type="button" key={other} onClick={() => {
                  setVisibleLayers(undefined); select({ layer: neighbor.layer, piece: other });
                }}>{t(neighbor.layer < layer.index ? 'Below {id}' : 'Above {id}', { id: other })}</button>;
              })}</div>
              <button type="button" disabled={updating || !!computationError} onClick={() => {
                setOmittedPieces([...omitted, selectedPiece.id]); select({ layer: layer.index });
              }}>{t('Skip piece')}</button>
            </>}
          </section>}
        </div>}
      </div>
    </section>
  </>;
}
