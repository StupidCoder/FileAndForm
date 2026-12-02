import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ModelPoseControls } from '../../shared/ModelPoseControls';
import { ProjectButton } from '../../shared/ProjectButton';
import { SampleModelPicker } from '../../shared/SampleModelPicker';
import { useLanguage } from '../../shared/locale';
import { isModelFile, isOBJMaterialFile, modelAccept } from '../../shared/model-files';
import type { ModelAsset } from '../../shared/posed-model';
import { CuttingSheets } from './CuttingSheets';
import { ModelViewport } from './ModelViewport';
import { PhysicalSetup } from './PhysicalSetup';
import { SliceImport, type SliceInputFile } from './SliceImport';
import { StackReview, type Selection } from './StackReview';
import type { StackCamera } from './StackViewport';
import { DEFAULT_MARKINGS } from './geometry/markingSettings';
import { omitPieces } from './geometry/omissions';
import { DEFAULT_SHEETS } from './geometry/sheetSettings';
import { DEFAULT_SLICE_SETUP, type SliceResult, type SliceSetup } from './geometry/types';
import { t } from './i18n';
import { initializeSlices, setSheetSettings, setSlicesPose, useSlicesStore } from './store';
import { useSlicing } from './useSlicing';
import { workbenchPlan } from './workbench-plan';

const views = [['model', 'Model'], ['stack', 'Stack'], ['cut', 'Cut layout']] as const;
type View = typeof views[number][0];

export default function SlicesApp({ toolbar }: { toolbar: Element }) {
  useLanguage();
  const { asset, model, document, busy, error, saveStatus } = useSlicesStore();
  const [showColors, setShowColors] = useState(true);
  const [view, setView] = useState<View>('model');
  const [selection, select] = useState<Selection>();
  const [importing, setImporting] = useState<SliceInputFile>();
  const [samples, setSamples] = useState(false);
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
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
  const canCut = !!computation.result?.valid && !!retained?.pieceCount && !!retained.assembly && !retained.assembly.error;
  const plan = useMemo(() => asset && workbenchPlan(asset, setup, computation.result), [asset, setup, computation.result]);
  const open = () => fileInput.current?.click();

  function go(next: View) {
    setView(next);
    if (window.matchMedia('(max-width: 720px)').matches) window.scrollTo(0, 0);
  }

  function selectFiles(input: HTMLInputElement) {
    const files = [...input.files ?? []];
    input.value = '';
    if (!files.length) return;
    const source = files.filter(isModelFile);
    if (source.length !== 1) {
      setFileError('Choose one GLB, STL or OBJ model, with any MTL and textures for an OBJ.');
      return;
    }
    setFileError('');
    setImporting({ file: source[0], materialFiles: files.filter(isOBJMaterialFile) });
  }

  function editImport() {
    if (!document) return;
    const restoreFile = ({ name, data }: { name: string; data: Blob }) => new File([data], name, { type: data.type });
    setImporting({ file: restoreFile(document.source), materialFiles: document.materialFiles?.map(restoreFile), editing: document });
  }

  function reviewIssues() {
    const first = original?.layers.find(layer => !layer.valid);
    if (first) select({ layer: first.index });
    go('stack');
  }

  const modelControls = <aside className="slices-sidebar" aria-label={t('Model settings')}>
    <section className="workbench-panel" aria-labelledby="source-heading">
      <h2 id="source-heading">{t('Source model')}</h2>
      {document && <p className="slices-filename" title={document.source.name}>{document.source.name}</p>}
      <div className="slices-source-actions">
        <button type="button" className="suite-button" disabled={busy} onClick={open}>{t(document ? 'Replace model' : 'Choose model')}</button>
        <button type="button" className="suite-button" disabled={busy} onClick={() => setSamples(true)}>{t('3D model samples')}</button>
      </div>
      {(fileError || error) && <p className="warn" role="alert">{t(fileError || error || '')}</p>}
      {document && <>
        {model && <ModelPoseControls animations={model.animations} t={t}
          pose={{ index: document.pose.animationIndex, seconds: document.pose.animationTime }}
          onChange={(animationIndex, animationTime) => setSlicesPose({ animationIndex, animationTime })}/>}
        <button type="button" disabled={busy} onClick={editImport}>{t('Edit model import…')}</button>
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
      <div className="project-tools"><ProjectButton icon="open" label={t('Open 3D model')} onClick={open} disabled={busy}/></div>
      <div className="project-tools project-exit">
        <ProjectButton icon="exit" label={t('Exit SliceStack')} onClick={() => window.location.assign('/')}/>
      </div>
    </div>, toolbar)}
    <input ref={fileInput} type="file" accept={modelAccept} multiple hidden onChange={event => selectFiles(event.currentTarget)}/>
    <div className="slice-workbench">
      <nav className="workbench-tabs" role="tablist" aria-label={t('SliceStack workflow')} onKeyDown={event => {
        if (!asset) return;
        const index = views.findIndex(([id]) => id === view);
        const next = event.key === 'ArrowLeft' ? (index + views.length - 1) % views.length :
          event.key === 'ArrowRight' ? (index + 1) % views.length :
          event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        go(views[next][0]); event.currentTarget.querySelectorAll('button')[next]?.focus();
      }}>
        {views.map(([id, label]) => <button key={id} role="tab" id={`workbench-${id}`} type="button"
          aria-selected={view === id} aria-controls="workbench-content" tabIndex={view === id ? 0 : -1}
          disabled={!asset && id !== 'model'} onClick={() => go(id)}>{t(label)}</button>)}
      </nav>
      <div className="slices-layout" role="tabpanel" id="workbench-content" aria-labelledby={`workbench-${view}`}>
        {(view === 'model' || !asset || !document) && <>
          {modelControls}
          <section className="slices-preview model-stage" aria-label={t('Model preview')} aria-busy={busy}>
            {asset && document ? <>
              <ModelViewport key={document.source.name} asset={asset} setup={setup} plan={plan}
                viewQuaternion={document.viewQuaternion} showColors={showColors}/>
              <p className="slices-preview-help">{t('Drag to orbit · Scroll to zoom · Right-drag to pan')}</p>
            </> : <div className="slices-empty">
              <span className="slicestack-mark" aria-hidden="true"/>
              <h2>{t('Slice a 3D model')}</h2>
              <p>{t('Open a GLB, STL or OBJ to make cutting sheets for a stacked model.')}</p>
              <button type="button" className="suite-button" disabled={busy} onClick={open}>{t('Open model')}</button>
            </div>}
            {busy && <div className="slices-busy" role="status">{t('Opening model…')}</div>}
          </section>
        </>}
        {view === 'stack' && asset && document && (
          preview && retained && original ? <StackReview asset={asset} document={document} setup={preview.setup}
            original={original} result={retained} selection={selection} select={select} camera={camera}
            updating={pending} computationError={computation.error} onRetry={computation.retry} onModel={() => go('model')} onCut={() => go('cut')}/>
            : <section className="slices-empty workbench-message">
              <h2>{t(pending ? 'Preparing stack…' : 'Stack needs attention')}</h2>
              <p role="status">{t(computation.error ?? computation.progress?.phase ??
                (computation.status === 'cancelled' ? 'Slicing cancelled.' : 'Preparing cross-sections…'))}</p>
              {pending ? <><progress aria-label={t('Slicing progress')} max={1} value={computation.progress?.fraction ?? 0}/>
                <button className="suite-button" onClick={computation.cancel}>{t('Cancel slicing')}</button></> :
                <div className="slices-source-actions">
                  <button className="suite-button" onClick={() => go('model')}>{t('Adjust model setup')}</button>
                  <button className="suite-button" onClick={computation.retry}>{t('Retry slicing')}</button>
                </div>}
            </section>
        )}
        {view === 'cut' && asset && document && (
          canCut && retained ? <CuttingSheets result={retained} settings={document.sheetSettings ?? DEFAULT_SHEETS}
            markingSettings={document.markingSettings ?? DEFAULT_MARKINGS} onSettingsChange={setSheetSettings}
            exportContext={{ sourceName: document.source.name, setup, omittedIds: document.omittedPieceIds ?? [] }}
            onLocatePiece={(piece, layer) => { select({ piece, layer }); go('stack'); }}/>
            : <section className="slices-empty workbench-message">
              <h2>{t(pending ? 'Preparing stack…' : 'Review your stack first')}</h2>
              <p>{t(pending ? 'The cut layout will be available when slicing finishes.' :
                'Resolve the remaining stack issues to prepare cutting sheets.')}</p>
              <button className="suite-button" onClick={reviewIssues}>{t('Review stack')}</button>
            </section>
        )}
      </div>
    </div>
    {samples && <SampleModelPicker t={t} onClose={() => setSamples(false)} onSelect={file => {
      setSamples(false); setFileError(''); setImporting({ file });
    }}/>}
    {importing && <SliceImport input={importing} thickness={setup.thicknessMm} minimumFeatureMm={setup.minimumFeatureMm} onClose={() => setImporting(undefined)}
      onApply={() => { camera.current = undefined; select(undefined); setImporting(undefined); go('model'); }}/>}
  </>;
}
