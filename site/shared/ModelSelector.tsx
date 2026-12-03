import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Quaternion, Vector3 } from 'three';
import { ImportDialog } from './ImportDialog';
import { NumberField } from './NumberField';
import { useTraceControls, type TracedArtwork, type VectorizationSettings } from './TraceDialog';
import { isModelFile, isOBJMaterialFile, modelAccept } from './model-files';
import { cameraQuaternion } from './model-preview';
import { defaultPose, defaultSmoothing, loadModelSelection, modelSourceName, prepareModel,
  type ModelFiles, type ModelRecipe, type ModelSelection, type ModelSource, type PreparedModel } from './model-selection';
import { primitiveDefaults, primitiveModels, type Primitive, type PrimitiveParameters } from './procedural-model';
import { sampleModels, sampleModelThumbnail } from './sample-models';
import type { ModelView } from './ModelPreview';
import type { BitmapPixels } from './bitmap-pixels';
import type { createTranslator } from './locale';
import type { PosedModel } from './posed-model';
import './model-selector.css';

const ModelPreview = lazy(() => import('./ModelPreview'));
const webglMessage = 'Model import needs WebGL. You can still import a bitmap.';
const sources = [['file', 'Open a file'], ['sample', 'Sample models'], ['procedural', 'Procedural models']] as const;

type VectorTarget = {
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
  const field = (key: keyof PrimitiveParameters, label: string, min: number, max: number, step: number) =>
    <NumberField label={t(label)} value={parameters[key]} min={min} max={max} step={step} onChange={value => {
      if (value >= min && value <= max) onChange({ ...parameters, [key]: value });
    }}/>;
  return <div className="model-parameters">
    {(id === 'torus' || id === 'torusknot') && field('procTube', 'Tube thickness', .02, .4, .01)}
    {id === 'torusknot' && <div className="model-parameter-row">
      {field('procP', 'Winding p', 1, 12, 1)}{field('procQ', 'Winding q', 1, 12, 1)}
    </div>}
    {id === 'sphere' && field('procSquash', 'Squash', .2, 3, .05)}
    {id === 'cube' && <div className="model-parameter-row">
      {field('procBoxW', 'Width', .1, 5, .1)}{field('procBoxD', 'Depth', .1, 5, .1)}
    </div>}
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
  const [files, setFiles] = useState(initial?.files);
  const [revision, setRevision] = useState(0);
  const [restoreView, setRestoreView] = useState(true);
  const [preparedView, setPreparedView] = useState<{
    pixels: BitmapPixels; view: ModelView; take: () => PosedModel;
  }>();
  const [pending, setPending] = useState(!!initial && (initial.recipe.source.kind !== 'file' || !!initial.files));
  const [error, setError] = useState('');
  const [tracing, setTracing] = useState(false);
  const [replace, setReplace] = useState(!!target.vector?.replaceSlots);
  const [applying, setApplying] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fallbackRequest = useRef<AbortController>(undefined);
  useEffect(() => () => fallbackRequest.current?.abort(), []);
  const initialView = restoreView && initial ? {
    direction: new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...initial.recipe.orientation)),
    pose: initial.recipe.pose, smoothing: initial.recipe.smoothing,
  } : initialDirection ? { direction: initialDirection, pose: defaultPose, smoothing: defaultSmoothing } : undefined;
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
  const ready = !!source && !pending && !applying && (!!preparedView && !error || fallback);
  const needsFile = source?.kind === 'file' && !files;

  function select(next: ModelSource, nextFiles?: ModelFiles, restore = false) {
    setSource(next);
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
    output: 'scoring', t, pending, readError: error, initial: target.vector?.configuration, onClose,
    applyLabel: replace ? 'Update traced layers' : undefined,
    onBack: () => setTracing(false),
    onImport: (artwork, configuration) => target.vector?.onApply(selection(), artwork, configuration, replace),
  });

  return <ImportDialog title={t('Select 3D model')} fileName={name} closeLabel={t('Close')} onClose={onClose}
    source={<div className="model-selector">
      <div hidden={tracing} className="model-source-controls">
        <div className="model-source-tabs" role="group" aria-label={t('Model source')}>
          {sources.map(([id, label]) => <button key={id} type="button" className="suite-button"
            aria-pressed={tab === id} onClick={() => setTab(id)}>{t(label)}</button>)}
        </div>
        {tab === 'file' && <div className="model-file-choice">
          <input ref={inputRef} type="file" accept={modelAccept} multiple hidden onChange={event => selectFile(event.currentTarget)}/>
          <button type="button" className="suite-button" onClick={() => inputRef.current?.click()}>{t('Choose model files…')}</button>
          <p className="hint">{t(needsFile ? 'Choose the original model file to restore this selection.' :
            'GLB, STL or OBJ. For OBJ, include any MTL and texture files.')}</p>
        </div>}
        {tab === 'sample' && <div className="model-sample-list">
          {sampleModels.map(model => <button key={model.id} type="button" className="suite-button"
            aria-pressed={source?.kind === 'sample' && source.id === model.id}
            onClick={() => select({ kind: 'sample', id: model.id })}>
            <img src={sampleModelThumbnail(model)} alt=""/><span>{t(model.label)}</span>
          </button>)}
        </div>}
        {tab === 'procedural' && <>
          <label className="field"><span>{t('Shape')}</span>
            <select value={source?.kind === 'procedural' ? source.id : ''} onChange={event => {
              const id = event.currentTarget.value as Primitive;
              select({ kind: 'procedural', id, parameters: { ...primitiveDefaults } });
            }}>
              <option value="" disabled>{t('Choose a procedural model')}</option>
              {primitiveModels.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
            </select>
          </label>
          {source?.kind === 'procedural' && <PrimitiveControls primitive={source} t={t}
            onChange={parameters => {
              setPending(true);
              setSource({ ...source, parameters });
            }}/>}
        </>}
      </div>
      {source && !needsFile && <Suspense fallback={<div className="bitmap-sheet" aria-busy="true"/>}>
        <ModelPreview key={revision} source={source} file={files?.file} materialFiles={files?.materialFiles}
          initialView={initialView} onPixels={onPixels} onPending={onPending} onError={onError} t={t}/>
      </Suspense>}
    </div>}
    output={tracing ? trace.output : undefined}
    settings={tracing ? <>
      {!!target.vector?.replaceSlots && <label className="check"><input type="checkbox" checked={replace}
        onChange={event => setReplace(event.currentTarget.checked)}/>{t('Update the existing traced layers')}</label>}
      {trace.settings}
    </> : undefined}
    footer={tracing ? trace.footer : <>
      <p role="status">{t(fallback ? '3D preview needs WebGL. You can still generate cross-sections.' :
        error || (applying || pending ? 'Opening model…' : ''))}</p>
      <div>
        <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button" disabled={!ready}
          onClick={() => target.vector ? setTracing(true) : void apply()}>{t(target.vector ? 'Vectorize' : 'Use model')}</button>
      </div>
    </>}/>;
}
