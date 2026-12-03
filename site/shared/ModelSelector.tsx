import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Quaternion, Vector3 } from 'three';
import { ImportDialog } from './ImportDialog';
import { NumberField } from './NumberField';
import { useTraceControls, type TracedArtwork, type VectorizationSettings } from './TraceDialog';
import { WorkspaceTabs } from './WorkspaceTabs';
import { isModelFile, isOBJMaterialFile, modelAccept } from './model-files';
import { cameraQuaternion } from './model-preview';
import { defaultPose, defaultSmoothing, loadModelSelection, modelSourceName, prepareModel,
  type ModelFiles, type ModelRecipe, type ModelSelection, type ModelSource, type PreparedModel } from './model-selection';
import { defaultPrimitiveParameters, primitiveModels, type PrimitiveParameters } from './procedural-model';
import { isProceduralSolid, proceduralControls } from './procedural-controls';
import { sampleModels, sampleModelThumbnail } from './sample-models';
import type { ModelView } from './ModelPreview';
import type { BitmapPixels } from './bitmap-pixels';
import type { createTranslator } from './locale';
import type { PosedModel } from './posed-model';
import './model-selector.css';

const ModelPreview = lazy(() => import('./ModelPreview'));
const webglMessage = 'Model import needs WebGL. You can still import a bitmap.';
const sources = [{ id: 'file', label: 'File' }, { id: 'sample', label: 'Samples' }, { id: 'procedural', label: 'Procedural' }] as const;
const primitiveThumbnailRoot = `${import.meta.env.BASE_URL}procedural-models/`;

type VectorTarget = {
  output?: 'scoring' | 'inlays';
  slots: number;
  replaceSlots?: number;
  configuration?: VectorizationSettings;
  onApply: (selection: ModelSelection, artwork: TracedArtwork, configuration: VectorizationSettings, replace: boolean) => void;
};

type Target = { onApply: (prepared: PreparedModel) => void; allowWithoutPreview?: boolean; vector?: never } |
  { vector: VectorTarget; onApply?: never; allowWithoutPreview?: never };

function PrimitiveControls({ primitive, onChange, t }: {
  primitive: Extract<ModelSource, { kind: 'procedural' }>;
  onChange: (parameters: PrimitiveParameters) => void;
  t: ReturnType<typeof createTranslator>;
}) {
  const { id, parameters } = primitive;
  const defaults = defaultPrimitiveParameters(id);
  const slider = (key: keyof PrimitiveParameters, label: string, min: number, max: number, step: number) =>
    <label className="model-time">
      <span>{t(label)}</span><output aria-hidden="true">{parameters[key] ?? defaults[key]}</output>
      <input type="range" aria-label={t(label)} value={parameters[key] ?? defaults[key]} min={min} max={max} step={step}
        onChange={event => onChange({ ...parameters, [key]: event.currentTarget.valueAsNumber })}/>
    </label>;
  const field = (key: keyof PrimitiveParameters, label: string, min: number, max: number, step: number) =>
    <NumberField label={t(label)} value={parameters[key] ?? defaults[key] ?? min} min={min} max={max} step={step} onChange={value => {
      if (value >= min && value <= max) onChange({ ...parameters, [key]: value });
    }}/>;
  return <div className="model-parameters">
    {(id === 'torus' || id === 'torusknot') && slider('procTube', 'Tube thickness', .02, .4, .01)}
    {id === 'torusknot' && <>{slider('procP', 'Winding p', 1, 12, 1)}{slider('procQ', 'Winding q', 1, 12, 1)}</>}
    {id === 'sphere' && slider('procSquash', 'Squash', .2, 3, .05)}
    {id === 'cube' && <div className="model-parameter-row">
      {field('procBoxW', 'Width', .1, 5, .1)}{field('procBoxD', 'Depth', .1, 5, .1)}
    </div>}
    {isProceduralSolid(id) && proceduralControls[id].map(control =>
      <div key={control.key}>{control.key === 'terrainSeed'
        ? field(control.key, control.label, control.min, control.max, control.step)
        : slider(control.key, control.label, control.min, control.max, control.step)}</div>)}
    {id === 'twisted-loft' && <p className="hint">{t('Set wall thickness to 0 for a solid loft.')}</p>}
  </div>;
}

function ModelStrip({ choices, selected, t }: {
  choices: { id: string; label: string; thumbnail: string; select: () => void }[];
  selected?: string;
  t: ReturnType<typeof createTranslator>;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [back, setBack] = useState(false);
  const [forward, setForward] = useState(false);
  const checkScroll = useCallback(() => {
    const node = list.current!;
    setBack(node.scrollLeft > 1);
    setForward(node.scrollLeft + node.clientWidth < node.scrollWidth - 1);
  }, []);

  useEffect(() => {
    const node = list.current!;
    checkScroll();
    const observer = new ResizeObserver(checkScroll);
    observer.observe(node);
    return () => observer.disconnect();
  }, [checkScroll]);

  useEffect(() => {
    const node = list.current!;
    const active = node.querySelector('[aria-pressed="true"]');
    if (!active) return;
    const viewport = node.getBoundingClientRect();
    const card = active.getBoundingClientRect();
    if (card.left < viewport.left) node.scrollLeft += card.left - viewport.left;
    if (card.right > viewport.right) node.scrollLeft += card.right - viewport.right;
    checkScroll();
  }, [checkScroll, selected]);

  const scroll = (direction: number) => {
    const node = list.current!;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollBy({ left: direction * node.clientWidth * .72, behavior: reduced ? 'instant' : 'smooth' });
  };
  return <div className="model-strip">
    <button type="button" className="suite-button model-strip-arrow" disabled={!back}
      aria-label={t('Previous models')} onClick={() => scroll(-1)}>‹</button>
    <div className="model-sample-list" ref={list} onScroll={checkScroll}>
      {choices.map(choice => <button key={choice.id} type="button" className="suite-button"
        aria-pressed={selected === choice.id} onClick={choice.select}>
        <img src={choice.thumbnail} alt=""/><span>{t(choice.label)}</span>
      </button>)}
    </div>
    <button type="button" className="suite-button model-strip-arrow" disabled={!forward}
      aria-label={t('More models')} onClick={() => scroll(1)}>›</button>
  </div>;
}

export default function ModelSelector({ initial, initialDirection, onClose, t, ...target }: Target & {
  initial?: ModelSelection;
  initialDirection?: Vector3;
  onClose: () => void;
  t: ReturnType<typeof createTranslator>;
}) {
  const [tab, setTab] = useState(initial?.recipe.source.kind ?? 'file');
  const [source, setSource] = useState(initial?.recipe.source);
  const [previewSource, setPreviewSource] = useState(source);
  const [files, setFiles] = useState(initial?.files);
  const [revision, setRevision] = useState(0);
  const [restoreView, setRestoreView] = useState(true);
  const [preparedView, setPreparedView] = useState<{
    pixels: BitmapPixels; view: ModelView; take: () => PosedModel;
  }>();
  const [pending, setPending] = useState(!!initial && (initial.recipe.source.kind !== 'file' || !!initial.files));
  const [error, setError] = useState('');
  const [tracing, setTracing] = useState(false);
  const [mobilePreview, setMobilePreview] = useState<'model' | 'vector'>('vector');
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  const [replace, setReplace] = useState(!!target.vector?.replaceSlots);
  const [applying, setApplying] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const vectorPane = useRef<HTMLDivElement>(null);
  const vectorizeButton = useRef<HTMLButtonElement>(null);
  const fallbackRequest = useRef<AbortController>(undefined);
  useEffect(() => () => fallbackRequest.current?.abort(), []);
  useEffect(() => {
    if (source === previewSource) return;
    // Let slider drags update the value immediately without rebuilding a WebGL scene at every step.
    const timer = window.setTimeout(() => {
      setPending(true);
      setPreviewSource(source);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [source, previewSource]);
  const preset = previewSource?.kind === 'procedural' ? primitiveModels.find(model => model.id === previewSource.id) :
    previewSource?.kind === 'sample' ? sampleModels.find(model => model.id === previewSource.id) : undefined;
  const direction = preset && 'direction' in preset ? new Vector3(...preset.direction).normalize() : initialDirection;
  const initialView = restoreView && initial ? {
    direction: new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...initial.recipe.orientation)),
    pose: initial.recipe.pose, smoothing: initial.recipe.smoothing,
  } : direction ? { direction, pose: defaultPose, smoothing: defaultSmoothing } : undefined;
  const onPending = useCallback(() => setPending(true), []);
  const onError = useCallback((message: string) => {
    setError(message);
    if (message) setPending(false);
  }, []);
  const onPixels = useCallback((pixels: BitmapPixels, view: ModelView, take: () => PosedModel) => {
    setPreparedView({ pixels, view, take });
    setPending(false);
    setError('');
  }, []);
  const name = source ? modelSourceName(source, t) : '';
  const fallback = target.allowWithoutPreview && error === webglMessage;
  const ready = !!source && source === previewSource && !pending && !applying && (!!preparedView && !error || fallback);
  const needsFile = source?.kind === 'file' && !files;

  function select(next: ModelSource, nextFiles?: ModelFiles, restore = false) {
    setSource(next);
    setPreviewSource(next);
    setFiles(nextFiles);
    setPending(true);
    setPreparedView(undefined);
    setError('');
    setRestoreView(restore);
    setRevision(current => current + 1);
  }

  function selectFile(input: HTMLInputElement) {
    const selected = [...input.files ?? []];
    input.value = '';
    if (!selected.length) return;
    const models = selected.filter(isModelFile);
    if (models.length !== 1) {
      setError('Choose one GLB, STL or OBJ model, with any MTL and textures for an OBJ.');
      return;
    }
    const [file] = models;
    const restore = initial?.recipe.source.kind === 'file' && initial.recipe.source.name === file.name;
    select({ kind: 'file', name: file.name }, { file, materialFiles: selected.filter(isOBJMaterialFile) }, restore);
  }

  function selection(): ModelSelection {
    const view = preparedView?.view;
    const recipe: ModelRecipe = {
      source: source!,
      pose: view?.pose ?? initialView?.pose ?? defaultPose,
      smoothing: view?.smoothing ?? initialView?.smoothing ?? defaultSmoothing,
      orientation: cameraQuaternion(view?.direction ?? initialView?.direction ?? new Vector3(0, 0, 1)),
    };
    return { recipe, files: files && { ...files, materialFiles: view?.materialFiles ?? files.materialFiles } };
  }

  async function apply() {
    if (!ready || !target.onApply) return;
    const value = selection();
    setApplying(true);
    let prepared: PreparedModel | undefined;
    try {
      if (fallback) {
        const controller = new AbortController();
        fallbackRequest.current = controller;
        prepared = await loadModelSelection(value, controller.signal);
      } else {
        prepared = prepareModel(value, preparedView!.take());
      }
      target.onApply(prepared);
    } catch (issue) {
      prepared?.model.dispose();
      if (fallbackRequest.current?.signal.aborted) return;
      setPreparedView(undefined);
      setError(issue instanceof Error ? issue.message : String(issue));
    } finally {
      fallbackRequest.current = undefined;
      setApplying(false);
    }
  }

  const trace = useTraceControls({
    image: tracing ? preparedView?.pixels : undefined,
    model: true, name: name.replace(/\.[^.]+$/, '').slice(0, 62),
    slots: (target.vector?.slots ?? 0) + (replace ? target.vector?.replaceSlots ?? 0 : 0),
    output: target.vector?.output ?? 'scoring', t, pending, readError: error, initial: target.vector?.configuration, onClose,
    applyLabel: replace ? 'Update traced layers' : undefined,
    onBack: () => {
      setTracing(false);
      requestAnimationFrame(() => vectorizeButton.current?.focus({ preventScroll: true }));
    },
    onImport: (artwork, configuration) => target.vector?.onApply(selection(), artwork, configuration, replace),
  });

  const emptyPreview = (message: string) => <figure>
    <figcaption>{t('Model')}</figcaption>
    <div className="bitmap-sheet model-sheet"><p className="hint">{t(message)}</p></div>
  </figure>;

  return <ImportDialog title={t('Select 3D model')} fileName={name} closeLabel={t('Close')} onClose={onClose}
    className="model-picker-dialog" body={<div className="model-picker-body">
      {!tracing && <div className="model-source-controls">
        <WorkspaceTabs prefix="model-source" label={t('Model source')} active={tab} onSelect={setTab}
          tabs={sources.map(({ id, label }) => ({ id, label: t(label) }))}/>
        <div className="model-source-panel" id="model-source-panel" role="tabpanel" aria-labelledby={`model-source-tab-${tab}`}>
          {tab === 'file' ? <div className="model-file-choice">
            <input ref={inputRef} type="file" accept={modelAccept} multiple hidden onChange={event => selectFile(event.currentTarget)}/>
            <button type="button" className="suite-button" onClick={() => inputRef.current?.click()}>{t('Choose model files…')}</button>
            <p className="hint">{t(needsFile ? 'Choose the original model file to restore this selection.' :
              'GLB, STL or OBJ. For OBJ, include any MTL and texture files.')}</p>
          </div> : <ModelStrip key={tab} selected={source?.kind === tab ? source.id : undefined} t={t}
            choices={tab === 'sample' ? sampleModels.map(model => ({
              id: model.id, label: model.label, thumbnail: sampleModelThumbnail(model),
              select: () => select({ kind: 'sample', id: model.id }),
            })) : primitiveModels.map(model => ({
              id: model.id, label: model.label, thumbnail: `${primitiveThumbnailRoot}${model.id}.webp`,
              select: () => select({ kind: 'procedural', id: model.id, parameters: defaultPrimitiveParameters(model.id) }),
            }))}/>}
        </div>
      </div>}
      {tracing && <div className="model-picker-preview-switch" role="group" aria-label={t('Preview')}>
        <button type="button" className="suite-button" aria-pressed={mobilePreview === 'model'}
          onClick={() => setMobilePreview('model')}>{t('3D preview')}</button>
        <button type="button" className="suite-button" aria-pressed={mobilePreview === 'vector'}
          onClick={() => setMobilePreview('vector')}>{t('Vector preview')}</button>
      </div>}
      <div className="model-picker-workspace" data-tracing={tracing} data-mobile-preview={mobilePreview}>
        <div className="model-picker-pane model-picker-3d">
          {previewSource && !needsFile ? <Suspense fallback={emptyPreview('Opening model…')}>
            <ModelPreview key={revision} source={previewSource} file={files?.file} materialFiles={files?.materialFiles}
              initialView={initialView} onPixels={onPixels} onPending={onPending} onError={onError} controlsHost={controlsHost} t={t}/>
          </Suspense> : emptyPreview(needsFile ? 'Choose the original model file to restore this selection.' : 'Choose a model to preview it here.')}
        </div>
        {tracing && <div className="model-picker-pane model-picker-vector" ref={vectorPane} tabIndex={-1}>{trace.output}</div>}
        <div className="model-picker-inspector">
          {tracing && <div className="model-vector-settings">
            {!!target.vector?.replaceSlots && <label className="check"><input type="checkbox" checked={replace}
              onChange={event => setReplace(event.currentTarget.checked)}/>{t('Update the existing traced layers')}</label>}
            {trace.settings}
          </div>}
          {!tracing && source?.kind === 'procedural' && <PrimitiveControls primitive={source} t={t}
            onChange={parameters => setSource({ ...source, parameters })}/>}
          <div className="model-preview-controls" ref={setControlsHost}/>
        </div>
      </div>
    </div>}
    footer={tracing ? trace.footer : <>
      <p role="status">{t(fallback ? '3D preview needs WebGL. You can still generate cross-sections.' :
        error || (applying || pending ? 'Opening model…' : ''))}</p>
      <div>
        <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button model-picker-apply" disabled={!ready} ref={vectorizeButton}
          onClick={() => {
            if (!target.vector) { void apply(); return; }
            setMobilePreview('vector');
            setTracing(true);
            requestAnimationFrame(() => vectorPane.current?.focus({ preventScroll: true }));
          }}>{t(target.vector ? 'Vectorize' : 'Use model')}</button>
      </div>
    </>}/>;
}
