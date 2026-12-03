import { useId, useRef, useState } from 'react';
import { isModelFile, isOBJMaterialFile, modelAccept } from '../../../../shared/model-files';
import { SampleModelPicker } from '../../../../shared/SampleModelPicker';
import { sampleModels } from '../../../../shared/sample-models';
import { getSourceModel, getModelInput, getImageAsset, setImageAsset } from '../../assets/assetStore';
import { t } from '../../i18n';
import { BitmapImport } from '../BitmapImport';
import { ModelImport, type ModelInput } from '../ModelImport';
import { resolveModel } from '../../obj/modelSource';
import { smoothingSegments } from '../../../../shared/model-smoothing';
import { useProjectStore, type BackgroundSettings, type ModelSettings, type ModelSource } from '../../state/store';
import { ObjRotationViewport } from '../ObjRotationViewport';
import { ModelPoseControls } from '../../../../shared/ModelPoseControls';
import { SplineEditor } from '../SplineEditor';
import {
  DepthRangeField,
  FillEditor,
  NumberField,
  Panel,
  Select,
  Slider,
  Toggle,
} from '../controls';

const PRIMITIVE_OPTIONS: { value: ModelSource; label: string }[] = [
  { value: 'torus', label: 'Torus' },
  { value: 'sphere', label: 'Sphere' },
  { value: 'torusknot', label: 'Torus knot' },
  { value: 'cube', label: 'Cube' },
];

type SetModel = (mut: (m: ModelSettings) => void) => void;

const sampleLabel = (source: ModelSource) => sampleModels.find(({ id }) => id.replaceAll('-', '_') === source)?.label;
export const hasModel = (model: ModelSettings) => model.source !== 'obj' || !!getSourceModel(model.assetRef);
export const hasBackground = (background: BackgroundSettings) => background.type === 'solid' ||
  (background.type === 'image' ? !!getImageAsset(background.image.assetRef) : hasModel(background.model));

export function describeModel(model: ModelSettings) {
  if (model.source === 'obj') {
    if (!model.assetRef) return t('No model selected');
    return hasModel(model) ? model.assetRef : t('Model needs reopening');
  }
  return t(PRIMITIVE_OPTIONS.find(option => option.value === model.source)?.label ?? sampleLabel(model.source) ?? 'Model');
}

function ModelSourcePicker({
  model,
  setModel,
  bumpAssets,
}: {
  model: ModelSettings;
  setModel: SetModel;
  bumpAssets: () => void;
}) {
  const output = useProjectStore((s) => s.project.output);
  useProjectStore((s) => s.assetVersion);
  const sourceId = useId();
  const localInput = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<ModelInput>();
  const [samplePicker, setSamplePicker] = useState(false);
  const [error, setError] = useState('');
  const existing = model.source === 'obj' ? getModelInput(model.assetRef) : undefined;
  const legacy = sampleLabel(model.source);
  return (
    <>
      <div className="asset-controls">
        <input ref={localInput} type="file" accept={modelAccept} multiple hidden onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (!files.length) return;
          const primary = files.filter(isModelFile);
          if (primary.length !== 1) {
            setError('Choose one GLB, STL or OBJ model, with any MTL and textures for an OBJ.');
            return;
          }
          setError('');
          setDialog({ file: primary[0], materialFiles: files.filter(isOBJMaterialFile) });
        }}/>
        <button className="suite-button relief-primary" type="button" onClick={() => localInput.current?.click()}>{t("Open 3D model")}</button>
        <button className="suite-button" type="button" onClick={() => { setError(''); setSamplePicker(true); }}>{t("3D model samples")}</button>
      </div>
      <div className="field">
        <label className="field__label" htmlFor={sourceId}>{t("Model source")}</label>
        <select
          id={sourceId}
          value={model.source}
          onChange={(e) =>
            // Switching to a different model resets the gizmo orientation so the
            // new model shows in its default pose (not the previous orbit).
            setModel((m) => {
              m.source = e.target.value as ModelSource;
              m.rotationQuat = [0, 0, 0, 1];
              m.roll = 0;
            })
          }
        >
          <option value="obj">{t("Imported model")}</option>
          <optgroup label={t("Primitives")}>
            {PRIMITIVE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{t(o.label)}</option>
            ))}
          </optgroup>
          {legacy && <option value={model.source}>{t(legacy)}</option>}
        </select>
      </div>
      {model.source === 'obj' && model.assetRef && !existing && <p className="muted">{t('Reopen {file} to restore the model.', { file: model.assetRef })}</p>}
      {existing && <button type="button" onClick={() => setDialog(existing)}>{t("Pose and framing…")}</button>}
      {error && <p className="warn" role="alert">{t(error)}</p>}
      {samplePicker && <SampleModelPicker t={t} onClose={() => setSamplePicker(false)} onSelect={(file, id) => {
        setSamplePicker(false);
        setDialog({ file: new File([file], `${id}.glb`, { type: file.type }) });
      }}/>}
      {dialog && <ModelImport input={dialog} model={model} aspect={output.widthMm / Math.max(1, output.heightMm)}
        onClose={() => setDialog(undefined)} onImport={settings => {
          setModel(m => Object.assign(m, settings));
          bumpAssets();
          setDialog(undefined);
        }}/>}
    </>
  );
}

function ModelPose({ model, setModel }: { model: ModelSettings; setModel: SetModel }) {
  const aspect = useProjectStore(s => Math.max(.4, Math.min(2.5, s.project.output.widthMm / s.project.output.heightMm)));
  useProjectStore(s => s.assetVersion);
  const gltf = model.source === 'obj' ? getSourceModel(model.assetRef) : undefined;
  const width = Math.min(248, 220 * aspect);
  const height = Math.min(220, width / aspect);
  return (
    <>
      {gltf && <ModelPoseControls animations={gltf.animations}
        pose={{ index: model.animationIndex ?? -1, seconds: model.animationTime ?? 0 }} t={t}
        onChange={(animationIndex, animationTime) => setModel(m => Object.assign(m, { animationIndex, animationTime }))}/>}
      <ObjRotationViewport model={model}
        onQuat={q => setModel(m => void (m.rotationQuat = q))}
        onScale={scale => setModel(m => void (m.scale = scale))}
        width={Math.round(width)} height={Math.round(height)}/>
      <Slider label="Roll" value={model.roll ?? 0} min={-180} max={180} step={1}
        format={v => `${Math.round(v)}°`} onChange={v => setModel(m => void (m.roll = v))}/>
      {(model.source === 'torus' || model.source === 'torusknot') && (
        <Slider
          label="Tube thickness"
          value={model.procTube}
          min={0.02}
          max={0.4}
          step={0.01}
          onChange={(v) => setModel((m) => void (m.procTube = v))}
        />
      )}
      {model.source === 'torusknot' && (
        <div className="row">
          <NumberField
            label="Winding p"
            value={model.procP}
            min={1}
            max={12}
            step={1}
            onChange={(v) => setModel((m) => void (m.procP = Math.round(v)))}
          />
          <NumberField
            label="Winding q"
            value={model.procQ}
            min={1}
            max={12}
            step={1}
            onChange={(v) => setModel((m) => void (m.procQ = Math.round(v)))}
          />
        </div>
      )}
      {model.source === 'sphere' && (
        <Slider
          label="Squash"
          value={model.procSquash}
          min={0.2}
          max={3}
          step={0.05}
          onChange={(v) => setModel((m) => void (m.procSquash = v))}
        />
      )}
      {model.source === 'cube' && (
        <div className="row">
          <NumberField
            label="Width"
            value={model.procBoxW}
            min={0.1}
            max={5}
            step={0.1}
            onChange={(v) => setModel((m) => void (m.procBoxW = v))}
          />
          <NumberField
            label="Depth"
            value={model.procBoxD}
            min={0.1}
            max={5}
            step={0.1}
            onChange={(v) => setModel((m) => void (m.procBoxD = v))}
          />
        </div>
      )}
    </>
  );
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

function GeometrySmoothing({ model, setModel }: { model: ModelSettings; setModel: SetModel }) {
  useProjectStore((s) => s.assetVersion);
  const source = model.smoothGeometry ? resolveModel({ ...model, smoothGeometry: false }) : undefined;
  const requested = model.smoothingSegments ?? 4;
  const actual = source ? smoothingSegments(source.geometry, requested) : requested;
  return (
    <>
      <Toggle label="Smooth geometry" checked={model.smoothGeometry ?? false}
        onChange={(v) => setModel((m) => { m.smoothGeometry = v; })} />
      {model.smoothGeometry && (
        <>
          <Select label="Subdivision" value={String(requested)}
            options={[{ value: '2', label: 'Low · 4 triangles per face' },
              { value: '4', label: 'Medium · 16 triangles per face' },
              { value: '8', label: 'High · 64 triangles per face' }]}
            onChange={(v) => setModel((m) => { m.smoothingSegments = Number(v); })} />
          <Slider label="Smoothing strength" value={model.smoothingStrength ?? 1}
            min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setModel((m) => { m.smoothingStrength = v; })} />
          <p className="muted">{t("Smooths the model and the exported relief. Lower the strength if small details bulge.")}</p>
          {actual < requested && <div className="muted">{actual === 1
            ? t("Subdivision is unavailable for this mesh. Showing the original surface.")
            : t("Subdivision limited to {count} triangles per face.", { count: actual * actual })}</div>}
        </>
      )}
    </>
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
          <GeometrySmoothing model={model} setModel={setModel}/>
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
          {modelColors?.hasModelColors && <Toggle label="Use model colors" checked={usesColors}
            onChange={v => setModel(m => { m.useModelColors = v; })}/>}
          {modelColors?.hasPbrMaterials && usesColors && <Panel title="Studio lighting">
            <Toggle label="Use studio lighting" checked={model.studioLighting !== false}
              onChange={v => setModel(m => { m.studioLighting = v; })}/>
            {model.studioLighting !== false && <Slider label="Studio intensity" value={model.studioIntensity ?? 1}
              min={.1} max={3} step={.05} format={v => `${v.toFixed(2)}×`}
              onChange={v => setModel(m => { m.studioIntensity = v; })}/>}
            <p className="muted">{t('Studio reflections appear in the exported color map.')}</p>
          </Panel>}
          {!usesColors && <FillEditor label="Fill" fill={model.fill} onChange={fill => setModel(m => { m.fill = fill; })}/>}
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
            setImageAsset(bitmap.name, asset);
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
          {bg.type === 'solid' && <NumberField label="Depth (constant)" value={bg.solidDepth} step={.01} onChange={v => update(p => { p.background.solidDepth = v; })}/>}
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
