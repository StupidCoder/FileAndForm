import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../shared/locale';
import { ProjectButton } from '../../shared/ProjectButton';
import { WorkspaceTabs } from '../../shared/WorkspaceTabs';
import { restorePreparedModel, setAssetLoadedCallback } from './assets/assetStore';
import { Panel } from './components/controls';
import { hasBackground, hasModel } from './components/panels/PartPanels';
import { MapCanvases, OutputControls, PreviewSettings } from './components/panels/PreviewPanel';
import { SettingsPanel, type ReliefPart } from './components/panels/SettingsPanel';
import { ProgressBar } from './components/ProgressBar';
import { t } from './i18n';
import { exportProjectJson, importProjectJson } from './io/projectJson';
import { getPipeline } from './pipeline/Pipeline';
import { updateReliefPreview } from './relief/reliefController';
import { useProjectStore } from './state/store';
import { Viewer3D } from './three/Viewer3D';

const views = [{ id: 'design', label: 'Design' }, { id: 'output', label: 'Output' }] as const;
type View = typeof views[number]['id'];

function canRender() {
  try {
    return getPipeline().renderer.extensions.has('EXT_color_buffer_float');
  } catch {
    return false;
  }
}

export default function App({ toolbar }: { toolbar: Element }) {
  useLanguage();
  const project = useProjectStore((s) => s.project);
  const assetVersion = useProjectStore((s) => s.assetVersion);
  const fileInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>('design');
  const [part, setPart] = useState<ReliefPart>('foreground');
  const [fit, setFit] = useState(0);
  const [webgl] = useState(canRender);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(project);
  const [pendingAction, setPendingAction] = useState<'new' | 'open' | 'exit'>();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const { foreground, background, border } = project;
  const hasArtwork = border.enabled || (foreground.enabled && hasModel(foreground.model)) ||
    (background.enabled && hasBackground(background));
  const changed = saved !== project;

  useEffect(() => {
    setAssetLoadedCallback(() => useProjectStore.getState().bumpAssets());
    return () => setAssetLoadedCallback(() => {});
  }, []);

  useEffect(() => {
    if (!webgl || !hasArtwork) return;
    const timer = window.setTimeout(() => {
      updateReliefPreview(project).catch(error => setError(error instanceof Error ? error.message : String(error)));
    }, 200);
    return () => clearTimeout(timer);
  }, [webgl, hasArtwork, project, assetVersion]);

  useEffect(() => {
    if (pendingAction) confirmDialog.current?.showModal();
    else confirmDialog.current?.close();
  }, [pendingAction]);

  function go(next: View) {
    setView(next);
    if (window.matchMedia('(max-width: 760px)').matches) window.scrollTo(0, 0);
  }

  function showPart(next: ReliefPart) {
    setPart(next);
    document.getElementById(`relief-part-${next}`)?.focus();
  }

  function resetWorkspace() {
    setError('');
    setPart('foreground');
    setFit(current => current + 1);
    go('design');
  }

  function run(action: 'new' | 'open' | 'exit') {
    confirmDialog.current?.close();
    setPendingAction(undefined);
    if (action === 'exit') window.location.assign('/');
    if (action === 'open') fileInput.current?.click();
    if (action === 'new') {
      useProjectStore.getState().reset();
      setSaved(useProjectStore.getState().project);
      resetWorkspace();
    }
  }

  function request(action: 'new' | 'open' | 'exit') {
    if (changed) setPendingAction(action);
    else run(action);
  }

  async function open(file: File) {
    try {
      const project = await importProjectJson(file);
      const restored = await Promise.allSettled([restorePreparedModel(project.foreground.model), restorePreparedModel(project.background.model)]);
      useProjectStore.getState().setProject(project);
      setSaved(useProjectStore.getState().project);
      resetWorkspace();
      const failed = restored.find(result => result.status === 'rejected');
      if (failed) setError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  return <>
    {createPortal(<div className="project-toolbar" role="group" aria-label={t('Project controls')}>
      <div className="project-tools">
        <ProjectButton icon="new" label={t('New')} onClick={() => request('new')}/>
        <ProjectButton icon="open" label={t('Open')} onClick={() => request('open')}/>
        <ProjectButton icon="save" label={t('Save project')} onClick={() => { exportProjectJson(project); setSaved(project); }}/>
        <ProjectButton icon="export" label={t('Export options')} onClick={() => go('output')}/>
      </div>
      <div className="project-tools project-exit">
        <ProjectButton icon="exit" label={t('Exit ChromaCarve')} onClick={() => request('exit')}/>
      </div>
    </div>, toolbar)}
    <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void open(file);
    }}/>
    <div className="relief-workbench">
      <WorkspaceTabs prefix="relief" label={t('ChromaCarve workflow')} active={view} onSelect={go}
        tabs={views.map(({ id, label }) => ({ id, label: t(label) }))}/>
      <div id="relief-panel" className="relief-content" role="tabpanel" aria-labelledby={`relief-tab-${view}`}>
        {error && <div className="workbench-error" role="alert">
          <span>{t(error)}</span><button type="button" className="suite-button" onClick={() => setError('')}>{t('Dismiss')}</button>
        </div>}
        <div className="relief-layout" hidden={view !== 'design'}>
          <SettingsPanel part={part} onSelect={setPart}/>
          <section className="relief-stage" aria-label={t('3D preview')}>
            <header className="relief-stage-bar">
              <h2>{t('3D preview')}</h2>
              {webgl && hasArtwork && <div className="relief-stage-tools">
                <button className="suite-button" type="button" onClick={() => setFit(current => current + 1)}>{t('Fit')}</button>
                <div className="preview-options">
                  <Panel title="Preview settings"><PreviewSettings/></Panel>
                </div>
              </div>}
            </header>
            <div className="stage">
              {webgl && hasArtwork ? <Viewer3D active={view === 'design'} fit={fit}/> : <div className="stage-empty">
                <div className="empty-mark" aria-hidden="true"/>
                <h3>{t(webgl ? 'Start a relief' : 'WebGL is unavailable')}</h3>
                <p>{t(webgl ? 'Choose a foreground model or a background image to start.' :
                  'This browser needs WebGL 2 with floating-point rendering to preview and export reliefs.')}</p>
                {webgl && <div className="stage-empty-actions">
                  <button type="button" className="suite-button relief-primary" onClick={() => showPart('foreground')}>{t('Set up foreground')}</button>
                  <button type="button" className="suite-button" onClick={() => showPart('background')}>{t('Set up background')}</button>
                </div>}
              </div>}
              {view === 'design' && <ProgressBar/>}
            </div>
            {webgl && hasArtwork && <div className="relief-stage-footer">{t('Drag to orbit. Scroll or pinch to zoom.')}</div>}
          </section>
        </div>
        <div className="relief-layout" hidden={view !== 'output'}>
          <OutputControls webgl={webgl} hasArtwork={hasArtwork}/>
          <section className="relief-stage" aria-label={t('Preview maps')}>
            <header className="relief-stage-bar"><h2>{t('Preview maps')}</h2></header>
            <div className="stage maps-stage">
              {view === 'output' && (webgl && hasArtwork ? <MapCanvases/> : <div className="stage-empty">
                <h3>{t(webgl ? 'Add artwork to preview the maps' : 'WebGL is unavailable')}</h3>
                <button type="button" className="suite-button" onClick={() => go('design')}>{t('Back to Design')}</button>
              </div>)}
              {view === 'output' && <ProgressBar/>}
            </div>
          </section>
        </div>
      </div>
    </div>
    <dialog ref={confirmDialog} className="suite-dialog relief-confirm" aria-labelledby="discard-title"
      onCancel={event => { event.preventDefault(); setPendingAction(undefined); }}>
      <h2 id="discard-title">{t('Discard changes?')}</h2>
      <p>{t('Changes since the last save will be lost.')}</p>
      <div className="confirm-buttons">
        <button type="button" className="suite-button" autoFocus onClick={() => setPendingAction(undefined)}>{t('Cancel')}</button>
        <button type="button" className="suite-button" onClick={() => pendingAction && run(pendingAction)}>{t('Discard changes')}</button>
      </div>
    </dialog>
  </>;
}
