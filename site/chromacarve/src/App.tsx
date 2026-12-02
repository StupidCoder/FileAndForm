import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../shared/locale';
import { ProjectButton } from '../../shared/ProjectButton';
import { getSourceModel, getImageAsset, setAssetLoadedCallback } from './assets/assetStore';
import { PreviewPanel } from './components/panels/PreviewPanel';
import { SettingsPanel, type EditorTab } from './components/panels/SettingsPanel';
import { ProgressBar } from './components/ProgressBar';
import { t } from './i18n';
import { exportProjectJson, importProjectJson } from './io/projectJson';
import { getPipeline } from './pipeline/Pipeline';
import { updateReliefPreview } from './relief/reliefController';
import { useProjectStore } from './state/store';
import { Viewer3D } from './three/Viewer3D';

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
  const settings = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<EditorTab>('project');
  const [webgl] = useState(canRender);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(project);
  const [pendingAction, setPendingAction] = useState<'new' | 'open' | 'exit'>();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const { foreground, background, border } = project;
  const hasArtwork = border.enabled ||
    (foreground.enabled && (foreground.model.source !== 'obj' || !!getSourceModel(foreground.model.assetRef))) ||
    (background.enabled && (background.type === 'solid' ||
      (background.type === 'image' ? !!getImageAsset(background.image.assetRef) :
        background.model.source !== 'obj' || !!getSourceModel(background.model.assetRef))));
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

  function selectTab(next: EditorTab) {
    setTab(next);
    settings.current?.scrollIntoView({ block: 'nearest' });
  }

  function run(action: 'new' | 'open' | 'exit') {
    confirmDialog.current?.close();
    setPendingAction(undefined);
    if (action === 'exit') window.location.assign('/');
    if (action === 'open') fileInput.current?.click();
    if (action === 'new') {
      useProjectStore.getState().reset();
      setSaved(useProjectStore.getState().project);
      setError('');
      setTab('project');
    }
  }

  function request(action: 'new' | 'open' | 'exit') {
    if (changed) setPendingAction(action);
    else run(action);
  }

  async function open(file: File) {
    try {
      useProjectStore.getState().setProject(await importProjectJson(file));
      setSaved(useProjectStore.getState().project);
      setError('');
      setTab('project');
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
        <ProjectButton icon="export" label={t('Export options')} onClick={() => selectTab('export')}/>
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
      <SettingsPanel active={tab} onSelect={setTab} panelRef={settings} webgl={webgl}/>
      <section className="stage" aria-label={t('3D preview')}>
        {webgl && hasArtwork ? <Viewer3D/> : <div className="stage-empty">
          <div className="empty-mark" aria-hidden="true"/>
          <h2>{t(webgl ? '3D preview' : 'WebGL is unavailable')}</h2>
          <p>{t(webgl ? 'Choose a foreground model or a background image to start.' :
            'This browser needs WebGL 2 with floating-point rendering to preview and export reliefs.')}</p>
          {webgl && <div>
            <button type="button" className="suite-button" onClick={() => selectTab('foreground')}>{t('Foreground')}</button>
            <button type="button" className="suite-button" onClick={() => selectTab('background')}>{t('Background')}</button>
          </div>}
        </div>}
        {error && <div className="workbench-error" role="alert">
          <span>{t(error)}</span><button type="button" className="suite-button" onClick={() => setError('')}>{t('Dismiss')}</button>
        </div>}
        <ProgressBar/>
      </section>
      <PreviewPanel showMaps={webgl && hasArtwork}/>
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
