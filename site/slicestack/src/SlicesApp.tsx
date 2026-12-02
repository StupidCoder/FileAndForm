import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ModelPoseControls } from '../../shared/ModelPoseControls';
import { ProjectButton } from '../../shared/ProjectButton';
import { SampleModelPicker } from '../../shared/SampleModelPicker';
import { useLanguage } from '../../shared/locale';
import { isModelFile, isOBJMaterialFile, modelAccept } from '../../shared/model-files';
import { AssemblyInspector } from './AssemblyInspector';
import { ComparisonViewport, type ComparisonView } from './ComparisonViewport';
import { CuttingSheets } from './CuttingSheets';
import { LayerInspector } from './LayerInspector';
import { MarkingsInspector } from './MarkingsInspector';
import { ModelViewport } from './ModelViewport';
import { PhysicalSetup } from './PhysicalSetup';
import { SliceImport, type SliceInputFile } from './SliceImport';
import { DEFAULT_MARKINGS } from './geometry/markingSettings';
import { omitPieces } from './geometry/omissions';
import { DEFAULT_SHEETS } from './geometry/sheetSettings';
import { DEFAULT_SLICE_SETUP } from './geometry/types';
import { t } from './i18n';
import { initializeSlices, setOmittedPieces, setMarkingSettings, setSheetSettings, setSlicesPose, useSlicesStore } from './store';
import { useSlicing } from './useSlicing';

const views = [
  ['source', 'Source model'], ['compare', 'Compare'], ['sections', 'Cross-sections'],
  ['assembly', 'Assembly'], ['markings', 'Markings'], ['sheets', 'Sheets'],
] as const;
type View = typeof views[number][0];

export default function SlicesApp({ toolbar }: { toolbar: Element }) {
  useLanguage();
  const { asset, model, document, busy, error, saveStatus } = useSlicesStore();
  const [showColors, setShowColors] = useState(true);
  const [view, setView] = useState<View>('compare');
  const [importing, setImporting] = useState<SliceInputFile>();
  const [samples, setSamples] = useState(false);
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const comparisonView = useRef<ComparisonView | undefined>(undefined);
  useEffect(() => { comparisonView.current = undefined; }, [document?.source]);
  useEffect(() => { void initializeSlices(); }, []);
  const setup = document?.setup ?? DEFAULT_SLICE_SETUP;
  const computation = useSlicing(asset, setup, !busy);
  const retained = useMemo(() => computation.result && omitPieces(computation.result, document?.omittedPieceIds ?? []),
    [computation.result, document?.omittedPieceIds]);
  const triangles = asset ? (asset.geometry.index?.count ?? asset.geometry.getAttribute('position').count) / 3 : 0;
  const open = () => fileInput.current?.click();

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

  function pendingMessage(fallback: string) {
    return t(computation.error ?? (computation.status === 'cancelled'
      ? 'Slicing cancelled. Use Retry slicing to continue.' : computation.progress?.phase ?? fallback));
  }

  return <>
    {createPortal(<div className="project-toolbar" role="group" aria-label={t('Project controls')}>
      <div className="project-tools"><ProjectButton icon="open" label={t('Open 3D model')} onClick={open} disabled={busy}/></div>
      <div className="project-tools project-exit">
        <ProjectButton icon="exit" label={t('Exit SliceStack')} onClick={() => window.location.assign('/')}/>
      </div>
    </div>, toolbar)}
    <input ref={fileInput} type="file" accept={modelAccept} multiple hidden onChange={event => selectFiles(event.currentTarget)}/>
    <div className="slices-layout">
      <aside className="slices-sidebar" aria-label={t('Model settings')}>
        <section className="slices-model-section" aria-labelledby="source-heading">
          <h2 id="source-heading">{t('Source model')}</h2>
          <div className="slices-source-actions">
            <button type="button" className="suite-button" disabled={busy} onClick={open}>{t(document ? 'Replace model' : 'Choose model')}</button>
            <button type="button" className="suite-button" disabled={busy} onClick={() => setSamples(true)}>{t('3D model samples')}</button>
          </div>
          {(fileError || error) && <p className="warn" role="alert">{t(fileError || error || '')}</p>}
          {document && <>
            <p className="slices-filename" title={document.source.name}>{document.source.name}</p>
            <p className="muted">{t('{count} triangles', { count: Math.round(triangles).toLocaleString() })}</p>
            {model && <ModelPoseControls animations={model.animations} t={t}
              pose={{ index: document.pose.animationIndex, seconds: document.pose.animationTime }}
              onChange={(animationIndex, animationTime) => setSlicesPose({ animationIndex, animationTime })}/>}
            <button type="button" disabled={busy} onClick={editImport}>{t('Edit model import…')}</button>
            {asset?.materials && <label className="toggle">
              <input type="checkbox" checked={showColors} onChange={(event) => setShowColors(event.target.checked)} />
              {t('Show model colors')}
            </label>}
            <p className={saveStatus === 'unavailable' ? 'warn' : 'muted'} role="status">
              {t(saveStatus === 'saving' ? 'Saving in this browser…' : saveStatus === 'saved'
                ? 'Project saved in this browser.'
                : 'Browser storage is unavailable or full. This model is open, but changes may not survive a reload.')}
            </p>
          </>}
        </section>
        {!!document?.omittedPieceIds?.length && <p className="muted">{t('{omitted} pieces omitted · {retained} retained.', {
          omitted: document.omittedPieceIds.length, retained: retained?.pieceCount ?? '…',
        })}</p>}
        {asset && <PhysicalSetup asset={asset} setup={setup} disabled={busy} computation={computation}/>}
      </aside>

      <section className="slices-preview" aria-label={t('Model preview')} aria-busy={busy}>
        {asset && document ? <>
          <div className="slices-preview-tabs" role="tablist" aria-label={t('Preview')} onKeyDown={event => {
            const index = views.findIndex(([id]) => id === view);
            const next = event.key === 'ArrowLeft' ? (index + views.length - 1) % views.length :
              event.key === 'ArrowRight' ? (index + 1) % views.length :
              event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : -1;
            if (next < 0) return;
            event.preventDefault();
            setView(views[next][0]);
            event.currentTarget.querySelectorAll('button')[next]?.focus();
          }}>
            {views.map(([id, label]) => <button key={id} role="tab" id={`${id}-tab`} type="button"
              aria-selected={view === id} aria-controls={`${id}-preview`} tabIndex={view === id ? 0 : -1}
              onClick={() => setView(id)}>{t(label)}</button>)}
          </div>
          <div role="tabpanel" className="slices-view" id={`${view}-preview`} aria-labelledby={`${view}-tab`}>
            {view === 'source' && <>
              <ModelViewport key={document.source.name} asset={asset} viewQuaternion={document.viewQuaternion}
                showColors={showColors} modelRotationDeg={setup.rotationDeg} />
              <p className="slices-preview-help">{t('Drag to orbit · Scroll to zoom · Right-drag to pan')}</p>
            </>}
            {view === 'sheets' && (retained ? <CuttingSheets
              exportContext={{ sourceName: document.source.name, setup, omittedIds: document.omittedPieceIds ?? [] }}
              result={retained} settings={document.sheetSettings ?? DEFAULT_SHEETS}
              markingSettings={document.markingSettings ?? DEFAULT_MARKINGS} onSettingsChange={setSheetSettings} />
              : <div className="slices-empty"><p role="status">{pendingMessage('Preparing cutting sheets…')}</p></div>)}
            {view === 'markings' && (retained ? <MarkingsInspector result={retained}
              settings={document.markingSettings ?? DEFAULT_MARKINGS} onSettingsChange={setMarkingSettings} />
              : <div className="slices-empty"><p role="status">{pendingMessage('Preparing assembly markings…')}</p></div>)}
            {view === 'compare' && (retained ? <ComparisonViewport savedView={comparisonView} asset={asset} setup={setup}
              result={retained} showColors={showColors} viewQuaternion={document.viewQuaternion}/>
              : <div className="slices-empty"><p role="status">{pendingMessage('Preparing comparison…')}</p></div>)}
            {view === 'assembly' && (retained && computation.result ? <AssemblyInspector
              omittedIds={document.omittedPieceIds ?? []} onOmissionsChange={setOmittedPieces} retained={retained}
              savedView={comparisonView} asset={asset} setup={setup} result={computation.result}
              showColors={showColors} viewQuaternion={document.viewQuaternion}/>
              : <div className="slices-empty"><p role="status">{pendingMessage('Preparing assembly…')}</p></div>)}
            {view === 'sections' && (retained ? <LayerInspector result={retained}/>
              : <div className="slices-empty"><p role="status">{pendingMessage('Preparing cross-sections…')}</p></div>)}
          </div>
        </> : <div className="slices-empty">
          <span className="slicestack-mark" aria-hidden="true"/>
          <h2>{t('Slice a 3D model')}</h2>
          <p>{t('Open a GLB, STL or OBJ to make cutting sheets for a stacked model.')}</p>
          <button type="button" className="suite-button" disabled={busy} onClick={open}>{t('Open model')}</button>
        </div>}
        {busy && <div className="slices-busy" role="status">{t('Opening model…')}</div>}
      </section>
    </div>
    {samples && <SampleModelPicker t={t} onClose={() => setSamples(false)} onSelect={file => {
      setSamples(false);
      setFileError('');
      setImporting({ file });
    }}/>}
    {importing && <SliceImport input={importing} onClose={() => setImporting(undefined)}
      onApply={sections => { setView(sections ? 'sections' : 'compare'); setImporting(undefined); }}/>}
  </>;
}
