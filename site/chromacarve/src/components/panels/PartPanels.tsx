import { lazy, Suspense, useRef, useState } from 'react';
import { Quaternion, Vector3 } from 'three';
import { cameraQuaternion } from '../../../../shared/model-preview';
import { modelSourceName, type ModelSelection, type ModelSource } from '../../../../shared/model-selection';
import { isPrimitive } from '../../../../shared/procedural-model';
import { sampleModels } from '../../../../shared/sample-models';
import { getSourceModel, getModelInput, getPreparedModel, getImageAsset, registerPreparedModel, removePreparedModel, setImageAsset } from '../../assets/assetStore';
import { t } from '../../i18n';
import { BitmapImport } from '../BitmapImport';
import { useProjectStore, type BackgroundSettings, type ModelSettings } from '../../state/store';
import { ObjRotationViewport } from '../ObjRotationViewport';
import { SplineEditor } from '../SplineEditor';
import {
  DepthRangeField,
  DepthSlider,
  FillEditor,
  NumberField,
  Panel,
  Select,
  Slider,
  Toggle,
} from '../controls';

const ModelSelector = lazy(() => import('../../../../shared/ModelSelector'));

type SetModel = (mut: (m: ModelSettings) => void) => void;

function selectedModel(model: ModelSettings): ModelSelection | undefined {
  const record = getModelInput(model.assetRef);
  const files = record?.file ? { file: record.file, materialFiles: record.materialFiles } : undefined;
  const orientation = cameraQuaternion(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...model.rotationQuat)));
  if (model.selection) {
    const source = model.selection.source;
    const available = source.kind === 'file' && files?.file.name === source.name ? files : undefined;
    return { recipe: { ...model.selection, orientation }, files: available };
  }
  const sample = sampleModels.find(({ id }) => id.replaceAll('-', '_') === model.source);
  let source: ModelSource;
  if (isPrimitive(model.source)) {
    const { procTube, procP, procQ, procSquash, procBoxW, procBoxD } = model;
    source = { kind: 'procedural', id: model.source, parameters: { procTube, procP, procQ, procSquash, procBoxW, procBoxD } };
  } else if (sample) {
    source = { kind: 'sample', id: sample.id };
  } else if (model.assetRef) {
    source = { kind: 'file', name: model.assetRef };
  } else {
    return undefined;
  }
  return { files, recipe: { source, orientation,
    pose: { index: model.animationIndex ?? -1, seconds: model.animationTime ?? 0 },
    smoothing: { enabled: model.smoothGeometry ?? false, segments: model.smoothingSegments ?? 4, strength: model.smoothingStrength ?? 1 },
  } };
}

export const hasModel = (model: ModelSettings) => model.selection
  ? JSON.stringify(getPreparedModel(model.assetRef)?.recipe) === JSON.stringify(model.selection)
  : model.source !== 'obj' || !!getSourceModel(model.assetRef);
export const hasBackground = (background: BackgroundSettings) => background.type === 'solid' ||
  (background.type === 'image' ? !!getImageAsset(background.image.assetRef) : hasModel(background.model));

export function describeModel(model: ModelSettings) {
  const selection = selectedModel(model);
  return selection ? hasModel(model) ? modelSourceName(selection.recipe.source, t) : t('Model needs reopening') : t('No model selected');
}

function ModelSourcePicker({ model, setModel, bumpAssets }: { model: ModelSettings; setModel: SetModel; bumpAssets: () => void }) {
  const [dialog, setDialog] = useState(false);
  return <>
    <button className="suite-button relief-primary" type="button" onClick={() => setDialog(true)}>{t('Select 3D model')}</button>
    {dialog && <Suspense><ModelSelector initial={selectedModel(model)} t={t} onClose={() => setDialog(false)}
      onApply={prepared => {
        const { recipe } = prepared;
        const prior = selectedModel(model);
        const sameSource = prior && JSON.stringify(prior.recipe.source) === JSON.stringify(recipe.source);
        const assetRef = crypto.randomUUID();
        registerPreparedModel(assetRef, prepared);
        const direction = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...recipe.orientation));
        setModel(m => {
          m.source = 'obj';
          m.assetRef = assetRef;
          m.selection = recipe;
          m.rotationQuat = cameraQuaternion(direction, m.roll ?? 0);
          m.animationIndex = recipe.pose.index;
          m.animationTime = recipe.pose.seconds;
          m.smoothGeometry = recipe.smoothing.enabled;
          m.smoothingSegments = recipe.smoothing.segments;
          m.smoothingStrength = recipe.smoothing.strength;
          if (!sameSource || m.useModelColors === undefined) m.useModelColors = prepared.model.hasModelColors;
        });
        const { foreground, background } = useProjectStore.getState().project;
        if (model.selection && model.assetRef !== foreground.model.assetRef && model.assetRef !== background.model.assetRef)
          removePreparedModel(model.assetRef);
        bumpAssets();
        setDialog(false);
      }}/></Suspense>}
  </>;
}

function ModelPose({ model, setModel }: { model: ModelSettings; setModel: SetModel }) {
  const aspect = useProjectStore(s => Math.max(.4, Math.min(2.5, s.project.output.widthMm / s.project.output.heightMm)));
  const width = Math.min(248, 220 * aspect);
  const height = Math.min(220, width / aspect);
  return <>
    <ObjRotationViewport model={model}
      onQuat={q => setModel(m => { m.rotationQuat = q; })}
      onScale={scale => setModel(m => { m.scale = scale; })}
      width={Math.round(width)} height={Math.round(height)}/>
    <Slider label="Roll" value={model.roll ?? 0} min={-180} max={180} step={1}
      format={v => `${Math.round(v)}°`} onChange={v => setModel(m => { m.roll = v; })}/>
  </>;
}

/**
 * Shared AO + curvature ("Shading") controls used by the foreground model and
 * the tiled background model — identical knobs on `ModelSettings`.
 */
function ShadingSection({ model, setModel }: { model: ModelSettings; setModel: SetModel }) {
  return (
    <Panel title="Surface shading" summary={t("Shadows and surface detail")}>
      <Slider
        label="AO shading"
        value={model.aoStrength}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => setModel((m) => void (m.aoStrength = v))}
      />
      <NumberField
        label="AO radius (mm)"
        value={model.aoRadiusMm}
        min={0.5}
        step={0.5}
        onChange={(v) => setModel((m) => void (m.aoRadiusMm = v))}
      />
      <Slider
        label="Surface detail"
        value={model.surfaceShade}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => setModel((m) => void (m.surfaceShade = v))}
      />
      <NumberField
        label="Surface radius (mm)"
        value={model.surfaceShadeRadiusMm}
        min={0.2}
        step={0.5}
        onChange={(v) => setModel((m) => void (m.surfaceShadeRadiusMm = v))}
      />
    </Panel>
  );
}

/** Enable/disable header row shown at the top of a part tab. */
function EnableRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="enable-row">
      <Toggle label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

function ModelDepth({ model, setModel, edgeFalloff }: {
  model: ModelSettings; setModel: SetModel; edgeFalloff: boolean;
}) {
  return <>
    <DepthRangeField min={model.depth.min} max={model.depth.max} onChange={depth => setModel(m => { m.depth = depth; })}/>
    <Panel title="Fine depth adjustments">
      <Toggle label="Maximize depth range" checked={model.normalizeDepth} onChange={v => setModel(m => { m.normalizeDepth = v; })}/>
      <Slider label="Detail (unsharp)" value={model.detail} min={0} max={1} step={.05} onChange={v => setModel(m => { m.detail = v; })}/>
      <Slider label="Depth curve (γ)" value={model.gamma} min={.3} max={3} step={.05} onChange={v => setModel(m => { m.gamma = v; })}/>
      <Toggle label="Supersample (2×)" checked={model.supersample} onChange={v => setModel(m => { m.supersample = v; })}/>
      {edgeFalloff && <NumberField label="Edge falloff (mm)" value={model.edgeFalloffMm} min={0} step={.5}
        onChange={v => setModel(m => { m.edgeFalloffMm = v; })}/>}
    </Panel>
  </>;
}

export function ForegroundControls() {
  const { foreground: { enabled, model } } = useProjectStore(s => s.project);
  const update = useProjectStore(s => s.update);
  const bumpAssets = useProjectStore(s => s.bumpAssets);
  useProjectStore(s => s.assetVersion);
  const setModel: SetModel = mutate => update(project => mutate(project.foreground.model));
  const modelColors = model.source === 'obj' ? getSourceModel(model.assetRef) : undefined;
  const usesColors = !!modelColors?.hasModelColors && model.useModelColors !== false;

  return <div className="part-fields">
    <EnableRow label="Enable foreground" checked={enabled} onChange={v => update(p => { p.foreground.enabled = v; })}/>
    {enabled && <>
      <ModelSourcePicker model={model} setModel={setModel} bumpAssets={bumpAssets}/>
      {hasModel(model) && <>
        <Panel title="Pose and placement" summary={t('Orientation, size and position')}>
          <ModelPose model={model} setModel={setModel}/>
          <Slider label="Scale" value={model.scale} min={.1} max={5} step={.05} onChange={v => setModel(m => { m.scale = v; })}/>
          <div className="row">
            <NumberField label="Offset X (mm)" value={model.offsetXmm} step={1} onChange={v => update(p => { p.foreground.model.offsetXmm = v; })}/>
            <NumberField label="Offset Y (mm)" value={model.offsetYmm} step={1} onChange={v => update(p => { p.foreground.model.offsetYmm = v; })}/>
          </div>
        </Panel>
        <Panel title="Depth and relief" summary={t(model.basRelief ? 'Bas-relief' : 'Pure depth')}>
          <Select label="Geometry mode" value={model.basRelief ? 'relief' : 'raw'}
            options={[{ value: 'relief', label: 'Bas-relief' }, { value: 'raw', label: 'Pure depth' }]}
            onChange={v => setModel(m => { m.basRelief = v === 'relief'; })}/>
          <p className="muted">{t(model.basRelief ? 'Compress the model into a shallow relief while retaining detail.' :
            'Use the depth of the model from the selected viewpoint.')}</p>
          <ModelDepth model={model} setModel={setModel} edgeFalloff={!model.basRelief}/>
          {model.basRelief && <Panel title="Bas-relief detail">
            <Slider label="Compression / detail (β)" value={model.reliefBeta} min={.2} max={.95} step={.01}
              onChange={v => setModel(m => { m.reliefBeta = v; })}/>
            <Slider label="Detail level (α)" value={model.reliefAlphaFactor} min={.05} max={.4} step={.01}
              onChange={v => setModel(m => { m.reliefAlphaFactor = v; })}/>
            <NumberField label="Edge emergence (mm)" value={model.reliefEmergeMm} min={0} step={.5}
              onChange={v => setModel(m => { m.reliefEmergeMm = v; })}/>
          </Panel>}
        </Panel>
        <Panel title="Color and material" summary={t(usesColors ? 'Model colors' : 'Fill and material presets')}>
          <FillEditor label="Fill" fill={model.fill}
            onChange={fill => setModel(m => {
              m.fill = fill;
              if (modelColors?.hasModelColors) m.useModelColors = false;
            })}
            modelColors={modelColors?.hasModelColors ? {
              selected: usesColors,
              onSelect: () => setModel(m => { m.useModelColors = true; }),
              controls: modelColors.hasPbrMaterials && <>
                <Toggle label="Use studio lighting" checked={model.studioLighting !== false}
                  onChange={v => setModel(m => { m.studioLighting = v; })}/>
                {model.studioLighting !== false && <Slider label="Studio intensity" value={model.studioIntensity ?? 1}
                  min={.1} max={3} step={.05} format={v => `${v.toFixed(2)}×`}
                  onChange={v => setModel(m => { m.studioIntensity = v; })}/>}
                <p className="muted">{t('Studio reflections appear in the exported color map.')}</p>
              </>,
            } : undefined}/>
        </Panel>
        <ShadingSection model={model} setModel={setModel}/>
      </>}
    </>}
  </div>;
}

export function BackgroundControls() {
  const { background: bg, output } = useProjectStore(s => s.project);
  const update = useProjectStore(s => s.update);
  const bumpAssets = useProjectStore(s => s.bumpAssets);
  useProjectStore(s => s.assetVersion);
  const setModel: SetModel = mutate => update(project => mutate(project.background.model));
  const imageInput = useRef<HTMLInputElement>(null);
  const [bitmap, setBitmap] = useState<File>();
  const { image, model } = bg;

  return <div className="part-fields">
    <EnableRow label="Enable background" checked={bg.enabled} onChange={v => update(p => { p.background.enabled = v; })}/>
    {bg.enabled && <>
      <Select label="Source" value={bg.type}
        options={[{ value: 'image', label: 'Image' }, { value: 'model', label: 'Model (tiled)' }, { value: 'solid', label: 'Color or material' }]}
        onChange={v => update(p => { p.background.type = v; })}/>
      {bg.type === 'image' && <>
        <input ref={imageInput} type="file" accept="image/*" hidden onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) setBitmap(file);
        }}/>
        <button className="suite-button relief-primary" type="button" onClick={() => imageInput.current?.click()}>{t('Open bitmap')}</button>
        {image.assetRef && !getImageAsset(image.assetRef) && <p className="muted">{t('Reopen {file} to restore the background image.', { file: image.assetRef })}</p>}
        {bitmap && <BitmapImport file={bitmap} initial={image} aspect={output.widthMm / output.heightMm} onClose={() => setBitmap(undefined)}
          onImport={(asset, adjustments) => {
            setImageAsset(bitmap.name, asset, bitmap);
            update(p => Object.assign(p.background.image, adjustments, { assetRef: bitmap.name }));
            bumpAssets();
            setBitmap(undefined);
          }}/>}
      </>}
      {bg.type === 'model' && <ModelSourcePicker model={model} setModel={setModel} bumpAssets={bumpAssets}/>}
      {bg.type === 'model' && hasModel(model) && <Panel title="Pose and tiling" summary={t('Orientation, size and spacing')}>
        <ModelPose model={model} setModel={setModel}/>
        <Slider label="Tile zoom" value={model.scale} min={.1} max={5} step={.05} onChange={v => setModel(m => { m.scale = v; })}/>
        <NumberField label="Tile size (mm)" value={model.tileSizeMm} min={.5} step={1}
          onChange={v => update(p => { p.background.model.tileSizeMm = v; })}/>
        <div className="row">
          <NumberField label="Interval X (mm)" value={model.intervalXmm} min={.5} step={1} onChange={v => update(p => { p.background.model.intervalXmm = v; })}/>
          <NumberField label="Interval Y (mm)" value={model.intervalYmm} min={.5} step={1} onChange={v => update(p => { p.background.model.intervalYmm = v; })}/>
        </div>
      </Panel>}
      {hasBackground(bg) && <>
        <Panel title="Depth and relief" key={`depth-${bg.type}`}>
          {bg.type === 'solid' && <DepthSlider label="Depth (constant)" value={bg.solidDepth}
            onChange={depth => update(p => { p.background.solidDepth = depth; })}/>}
          {bg.type === 'image' && <NumberField label="Depth (constant)" value={image.depth.min} step={.01}
            onChange={v => update(p => { p.background.image.depth = { min: v, max: v }; })}/>}
          {bg.type === 'model' && <ModelDepth model={model} setModel={setModel} edgeFalloff/>}
        </Panel>
        <Panel title={bg.type === 'image' ? 'Image adjustments' : 'Color and material'} key={`appearance-${bg.type}`}
          summary={t(bg.type === 'image' ? 'Blur, brightness and contrast' : 'Fill and material presets')} defaultOpen={bg.type === 'solid'}>
          {bg.type === 'solid' && <FillEditor label="Fill" fill={bg.solidFill} onChange={fill => update(p => { p.background.solidFill = fill; })}/>}
          {bg.type === 'image' && <>
            <Slider label="Blur (% of size)" value={image.blur} min={0} max={.1} step={.002} format={v => `${(v * 100).toFixed(1)}%`}
              onChange={v => update(p => { p.background.image.blur = v; })}/>
            <Slider label="Brightness" value={image.brightness} min={-1} max={1} onChange={v => update(p => { p.background.image.brightness = v; })}/>
            <Slider label="Contrast" value={image.contrast} min={-1} max={1} onChange={v => update(p => { p.background.image.contrast = v; })}/>
            <Slider label="Desaturation" value={image.desaturation} min={0} max={1} onChange={v => update(p => { p.background.image.desaturation = v; })}/>
          </>}
          {bg.type === 'model' && <FillEditor label="Fill" fill={model.fill} onChange={fill => setModel(m => { m.fill = fill; })}/>}
        </Panel>
        {bg.type === 'model' && <ShadingSection model={model} setModel={setModel}/>}
      </>}
    </>}
  </div>;
}

export function FrameControls() {
  const border = useProjectStore(s => s.project.border);
  const update = useProjectStore(s => s.update);
  return <div className="part-fields">
    <EnableRow label="Enable frame" checked={border.enabled} onChange={v => update(p => { p.border.enabled = v; })}/>
    {border.enabled && <>
      <Panel title="Frame profile" summary={t('Width and cross-section')} defaultOpen>
        <NumberField label="Border width (mm)" value={border.widthMm} min={.5} step={1} onChange={v => update(p => { p.border.widthMm = v; })}/>
        <div className="field__label">{t('Profile (outer → inner edge)')}</div>
        <SplineEditor points={border.profilePoints} onChange={points => update(p => { p.border.profilePoints = points; })}/>
        <DepthRangeField min={border.depth.min} max={border.depth.max} onChange={depth => update(p => { p.border.depth = depth; })}/>
      </Panel>
      <Panel title="Color and material" summary={t('Fill and material presets')}>
        <FillEditor label="Fill" fill={border.fill} onChange={fill => update(p => { p.border.fill = fill; })}/>
      </Panel>
    </>}
  </div>;
}
