import { useState, type RefObject } from 'react';
import type { ModelAsset } from '../../shared/posed-model';
import { NumberField } from '../../shared/NumberField';
import { MAX_MIN_FEATURE_MM, type SliceResult, type SliceSetup } from './geometry/types';
import { LayerInspector } from './LayerInspector';
import { mm, SliceOptions } from './PhysicalSetup';
import { StackViewport, type StackCamera } from './StackViewport';
import type { SlicesDocument } from './storage';
import { setLayerRepair, setSliceSetup } from './store';
import { t } from './i18n';

export type Selection = { layer: number; piece?: string };

export function SliceReview({
  asset, document, setup, result, selection, select, camera, updating, computationError, onRetry,
}: {
  asset: ModelAsset; document: SlicesDocument; setup: SliceSetup; result: SliceResult;
  selection?: Selection; select: (value: Selection | undefined) => void; camera: RefObject<StackCamera | undefined>;
  updating: boolean; computationError?: string; onRetry: () => void;
}) {
  const [source, setSource] = useState(false);
  const [visibleLayers, setVisibleLayers] = useState<number>();
  const [gap, setGap] = useState(0);
  const layer = selection && result.layers[selection.layer];
  const selectedPiece = layer?.pieces.find(part => part.id === selection?.piece);
  const outlineNotes = result.issues.filter(issue => issue.layer === undefined);
  const failures = result.layers.filter(layer => !layer.valid);
  const repairs = result.layers.filter(layer => layer.valid && layer.repair &&
    (layer.repair.shortGaps || layer.repair.attachedPaths || layer.repair.trimmedBranches || layer.repair.separatedContacts || setup.repairMode === 'assisted'));
  const empty = result.layers.filter(layer => layer.valid && !layer.pieces.length).length;
  const count = result.layers.length;
  const readyPieces = result.layers.reduce((total, layer) => total + (layer.valid ? layer.pieces.length : 0), 0);
  const through = Math.min(visibleLayers ?? count, count);

  function inspectIssue(index: number) {
    setVisibleLayers(undefined);
    setSource(false);
    select({ layer: index });
  }

  return <>
    <aside className="slices-sidebar" aria-label={t('Slice controls')}>
      <section className="workbench-panel">
        <h2>{t('Slice review')}</h2>
        <div className={failures.length || !result.valid || computationError ? 'stack-status stack-status--check' : 'stack-status'} role="status">
          <strong>{t('{ready} of {total} layers ready', { ready: count - failures.length, total: count })}</strong>
          {computationError ? <span>{t(computationError)}</span> : updating ? <span>{t('Updating slices…')}</span> : <span>{t('{count} pieces', { count: readyPieces })} · {mm(result.plannedStackMm)} mm</span>}
          {!!repairs.length && <span>{t('{count} layers repaired', { count: repairs.length })}</span>}
          {!!empty && <span>{t('{count} layers without material', { count: empty })}</span>}
        </div>
        {computationError && <button type="button" onClick={onRetry}>{t('Retry slicing')}</button>}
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
        <SliceOptions setup={document.setup ?? setup}/>
      </section>
    </aside>
    <section className="slices-preview stack-stage" aria-label={t('Slice preview')} aria-busy={updating}>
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
            {!!failures.length && <div className="workbench-segmented">
              <button type="button" onClick={() => {
                const previous = [...failures].reverse().find(item => item.index < layer.index) ?? failures[failures.length - 1];
                inspectIssue(previous.index);
              }}>{t('Previous issue')}</button>
              <button type="button" onClick={() => {
                const next = failures.find(item => item.index > layer.index) ?? failures[0];
                inspectIssue(next.index);
              }}>{t('Next issue')}</button>
            </div>}
          </div>
          <LayerInspector key={layer.index} result={result} index={layer.index} piece={selectedPiece?.id}
            onPiece={piece => select({ layer: layer.index, piece })}/>
          {layer.suggestion && <button type="button" className="suite-button workbench-primary" disabled={updating || !!computationError}
            onClick={() => setLayerRepair(layer.index, layer.suggestion!.action)}>
            {t(layer.suggestion.action === 'trim-branches' ? 'Trim branches on layer {index}' :
              layer.suggestion.action === 'separate-contacts' ? 'Separate touching outlines' : 'Apply repair to layer {index}',
              { index: layer.index + 1 })}</button>}
          {layer.valid && setup.layerRepairs?.[layer.index] !== undefined && <button type="button"
            disabled={updating || !!computationError} onClick={() => setLayerRepair(layer.index)}>{t('Undo layer repair')}</button>}
          {!layer.valid && !layer.suggestion && <p className="muted">{t('Try a different slice direction or sampling offset.')}</p>}
        </div>}
      </div>
    </section>
  </>;
}
