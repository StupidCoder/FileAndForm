import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Vector3 } from 'three';
import { modelSourceName } from '../../shared/model-selection';
import { ProjectButton } from '../../shared/ProjectButton';
import { WorkspaceTabs } from '../../shared/WorkspaceTabs';
import { useLanguage } from '../../shared/locale';
import type { ModelAsset } from '../../shared/posed-model';
import { AssemblyReview } from './AssemblyReview';
import { CuttingSheets } from './CuttingSheets';
import { ModelViewport } from './ModelViewport';
import { PhysicalSetup } from './PhysicalSetup';
import { SliceReview, type Selection } from './SliceReview';
import type { StackCamera } from './StackViewport';
import { DEFAULT_MARKINGS } from './geometry/markingSettings';
import { omitPieces } from './geometry/omissions';
import { DEFAULT_SHEETS } from './geometry/sheetSettings';
import { DEFAULT_SLICE_SETUP, type SliceResult, type SliceSetup } from './geometry/types';
import { t } from './i18n';
import { applySelectedModel, finishSavingSlices, initializeSlices, setSheetSettings, useSlicesStore } from './store';
import { selectionFromDocument } from './storage';
import { useSlicing } from './useSlicing';
import { workbenchPlan } from './workbench-plan';

const ModelSelector = lazy(() => import('../../shared/ModelSelector'));
const views = [['model', 'Model'], ['slice', 'Slice'], ['stack', 'Stack'], ['cut', 'Cut layout']] as const;
type View = typeof views[number][0];

export default function SlicesApp({ toolbar }: { toolbar: Element }) {
  useLanguage();
  const { asset, document, busy, error, saveStatus } = useSlicesStore();
  const [showColors, setShowColors] = useState(true);
  const [view, setView] = useState<View>('model');
  const [selection, select] = useState<Selection>();
  const [assemblyPiece, selectAssemblyPiece] = useState<string>();
  const [importing, setImporting] = useState(false);
  const source = document ? selectionFromDocument(document) : undefined;
  const sourceName = source ? modelSourceName(source.recipe.source, t) : '';
  const camera = useRef<StackCamera | undefined>(undefined);
  const lastResult = useRef<{ asset: ModelAsset; setup: SliceSetup; result: SliceResult }>(undefined);
  useEffect(() => { void initializeSlices(); }, []);
  const setup = document?.setup ?? DEFAULT_SLICE_SETUP;
  const computation = useSlicing(asset, setup, !busy);
  const preview = computation.result && asset ? { asset, setup, result: computation.result } :
    lastResult.current?.asset === asset ? lastResult.current : undefined;
  useEffect(() => {
    if (asset && computation.result) lastResult.current = { asset, setup, result: computation.result };
  }, [asset, setup, computation.result]);
  const original = preview?.result;
  const retained = useMemo(() => original && omitPieces(original, document?.omittedPieceIds ?? []),
    [original, document?.omittedPieceIds]);
  const pending = computation.status === 'running' || computation.status === 'queued';
  const assembly = computation.result?.valid ? retained?.assembly : undefined;
  const canStack = !!assembly && !assembly.error;
  const canCut = canStack && !!retained?.pieceCount;
  const plan = useMemo(() => asset && workbenchPlan(asset, setup, computation.result), [asset, setup, computation.result]);

  function go(next: View) {
    setView(next);
    if (window.matchMedia('(max-width: 720px)').matches) window.scrollTo(0, 0);
  }

  function reviewIssues() {
    const first = original?.layers.find(layer => !layer.valid);
    if (first) select({ layer: first.index });
    go('slice');
  }

  const modelControls = <aside className="slices-sidebar" aria-label={t('Model settings')}>
    <section className="workbench-panel" aria-labelledby="source-heading">
      <h2 id="source-heading">{t('Source model')}</h2>
      {document && <p className="slices-filename" title={sourceName}>{sourceName}</p>}
      <button type="button" className="suite-button" disabled={busy} onClick={() => setImporting(true)}>{t('Select 3D model')}</button>
      {error && <p className="warn" role="alert">{t(error)}</p>}
      {document && <>
        {asset?.materials && <label className="toggle">
          <input type="checkbox" checked={showColors} onChange={event => setShowColors(event.currentTarget.checked)}/>
          {t('Show model colors')}</label>}
        <p className={saveStatus === 'unavailable' ? 'warn' : 'muted'} role="status">{t(saveStatus === 'saving' ?
          'Saving in this browser…' : saveStatus === 'saved' ? 'Project saved in this browser.' :
            'Browser storage is unavailable or full. This model is open, but changes may not survive a reload.')}</p>
      </>}
    </section>
    {asset && document && <PhysicalSetup setup={setup} plan={plan}/>}
  </aside>;

  return <>
    {createPortal(<div className="project-toolbar" role="group" aria-label={t('Project controls')}>
      <div className="project-tools project-exit">
        <ProjectButton icon="exit" label={t('Exit SliceStack')}
          onClick={() => void finishSavingSlices().then(() => window.location.assign('/'))}/>
      </div>
    </div>, toolbar)}
    <div className="slice-workbench">
      <WorkspaceTabs prefix="slices" label={t('SliceStack workflow')} active={view} onSelect={go}
        tabs={views.map(([id, label]) => ({ id, label: t(label), disabled: !asset && id !== 'model' }))}/>
      <div className="slices-layout" data-view={view} role="tabpanel" id="slices-panel" aria-labelledby={`slices-tab-${view}`}>
        {(view === 'model' || !asset || !document) && <>
          {modelControls}
          <section className="slices-preview model-stage" aria-label={t('Model preview')} aria-busy={busy}>
            {asset && document ? <>
              <ModelViewport key={sourceName} asset={asset} setup={setup} plan={plan}
                viewQuaternion={document.viewQuaternion} showColors={showColors}/>
              <p className="slices-preview-help">{t('Drag to orbit · Scroll to zoom · Right-drag to pan')}</p>
            </> : <div className="slices-empty">
              <span className="slicestack-mark" aria-hidden="true"/>
              <h2>{t('Slice a 3D model')}</h2>
              <p>{t('Open a GLB, STL or OBJ to make cutting sheets for a stacked model.')}</p>
            </div>}
            {busy && <div className="slices-busy" role="status">{t('Opening model…')}</div>}
          </section>
        </>}
        {view === 'slice' && asset && document && (
          preview && original ? <SliceReview asset={asset} document={document} setup={preview.setup}
            result={original} selection={selection} select={select} camera={camera}
            updating={pending} computationError={computation.error} onRetry={computation.retry}/>
            : <section className="slices-empty workbench-message">
              <h2>{t(pending ? 'Preparing cross-sections…' : 'Slices need attention')}</h2>
              <p role="status">{t(computation.error ?? computation.progress?.phase ??
                (computation.status === 'cancelled' ? 'Slicing cancelled.' : 'Preparing cross-sections…'))}</p>
              {pending ? <><progress aria-label={t('Slicing progress')} max={1} value={computation.progress?.fraction ?? 0}/>
                <button className="suite-button" onClick={computation.cancel}>{t('Cancel slicing')}</button></> :
                <button className="suite-button" onClick={computation.retry}>{t('Retry slicing')}</button>}
            </section>
        )}
        {view === 'stack' && asset && document && (
          canStack && preview && original && retained && assembly ? <AssemblyReview asset={asset} document={document}
            setup={preview.setup} original={original} result={retained} analysis={assembly}
            piece={assemblyPiece} onPiece={selectAssemblyPiece} camera={camera}/>
            : <section className="slices-empty workbench-message">
              <h2>{t(pending ? 'Preparing stack…' : assembly?.error ? 'Stack needs attention' : 'Review your slices first')}</h2>
              <p>{t(assembly?.error ?? (pending ? 'The assembly order will be available when slicing finishes.' :
                'Resolve the remaining slice issues to plan the assembly order.'))}</p>
              <button className="suite-button" onClick={reviewIssues}>{t('Review slices')}</button>
            </section>
        )}
        {view === 'cut' && asset && document && (
          canCut && retained ? <CuttingSheets result={retained} settings={document.sheetSettings ?? DEFAULT_SHEETS}
            markingSettings={document.markingSettings ?? DEFAULT_MARKINGS} onSettingsChange={setSheetSettings}
            exportContext={{ sourceName, setup, omittedIds: document.omittedPieceIds ?? [] }}
            onLocatePiece={piece => { selectAssemblyPiece(piece); go('stack'); }}/>
            : <section className="slices-empty workbench-message">
              <h2>{t(pending ? 'Preparing stack…' : assembly ? 'Review your stack first' : 'Review your slices first')}</h2>
              <p>{t(pending ? 'The cut layout will be available when slicing finishes.' :
                assembly?.error ?? (canStack ? 'Restore pieces in Stack to prepare cutting sheets.' :
                  'Resolve the remaining slice issues to prepare cutting sheets.'))}</p>
              {canStack ? <button className="suite-button" onClick={() => go('stack')}>{t('Review stack')}</button> :
                <button className="suite-button" onClick={reviewIssues}>{t('Review slices')}</button>}
            </section>
        )}
      </div>
    </div>
    {importing && <Suspense><ModelSelector initial={source} initialDirection={new Vector3(1, .6, 1.3).normalize()}
      t={t} allowWithoutPreview onClose={() => setImporting(false)}
      onApply={prepared => {
        void applySelectedModel(prepared, document);
        camera.current = undefined;
        select(undefined);
        selectAssemblyPiece(undefined);
        setImporting(false);
        go('model');
      }}/></Suspense>}
  </>;
}
