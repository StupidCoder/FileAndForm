import { t } from './i18n';
import type { ModelAsset } from '../../shared/posed-model';
import { NumberField } from '../../shared/NumberField';
import type { Point3, SliceSetup } from './geometry/types';
import { setSliceSetup } from './store';
import type { SlicingComputation } from './useSlicing';

export const mm = (value: number) => Number(value.toFixed(2)).toLocaleString(document.documentElement.lang);

export function PhysicalSetup({ asset, setup, disabled, computation }: {
  asset: ModelAsset; setup: SliceSetup; disabled: boolean; computation: SlicingComputation;
}) {
  if (!asset.geometry.boundingBox) asset.geometry.computeBoundingBox();
  const box = asset.geometry.boundingBox!;
  const original = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z];
  const longest = Math.max(...original);
  const dimensions = original.map((value) => longest > 0 ? value / longest * setup.sizeMm : 0);
  return <section className="slices-model-section slices-physical" aria-labelledby="physical-heading">
    <h2 id="physical-heading">{t("Physical setup")}</h2>
    <fieldset disabled={disabled}>
      <NumberField label={t("Longest side (mm)")} value={setup.sizeMm} min={0.1} max={10000} step={1}
        onChange={(sizeMm) => setSliceSetup({ sizeMm })} />
      <p className="muted">{t('{dimensions} mm (width × height × depth before rotation).', { dimensions: dimensions.map(mm).join(' × ') })}</p>
      <NumberField label={t("Measured plywood thickness (mm)")} value={setup.thicknessMm} min={0.05} max={100} step={0.1}
        onChange={(thicknessMm) => setSliceSetup({ thicknessMm })} />
      <div className="field">
        <span className="field__label">{t("Slice direction")}</span>
        <div className="slices-direction" aria-label={t("Slice direction presets")}>
          {([{ label: 'Horizontal', rotation: [0, 0, 0] }, { label: 'Front to back', rotation: [90, 0, 0] }, { label: 'Side to side', rotation: [0, 0, 90] }] as { label: string; rotation: Point3 }[]).map(({ label, rotation }) =>
            <button key={label} aria-pressed={rotation.every((angle, i) => angle === setup.rotationDeg[i])}
              onClick={() => setSliceSetup({ rotationDeg: rotation })}>{t(label)}</button>)}
        </div>
      </div>
      <div className="row">
        {(['X', 'Y', 'Z'] as const).map((axis, i) => <NumberField key={axis} label={t('Rotate {axis} (°)', { axis })}
          value={setup.rotationDeg[i]} min={-180} max={180} step={1} onChange={(value) => {
            const rotationDeg: Point3 = [...setup.rotationDeg]; rotationDeg[i] = value;
            setSliceSetup({ rotationDeg });
          }} />)}
      </div>
      <p className="muted">{t("Rotate the model above. Layers are horizontal, stacked along the preview’s vertical Y axis.")}</p>
      <NumberField label={t("Sampling offset (mm)")} value={setup.samplingOffsetMm}
        min={-setup.thicknessMm / 2} max={setup.thicknessMm / 2} step={0.05}
        onChange={(samplingOffsetMm) => setSliceSetup({ samplingOffsetMm })} />
      <p className="muted">{t('The offset moves the sample from the center of the layer by up to ±{offset} mm.', { offset: mm(setup.thicknessMm / 2) })}</p>
      <div className="slice-repair-settings">
        <label className="toggle"><input type="checkbox" checked={setup.repairMode === 'automatic'}
          onChange={(event) => setSliceSetup({ repairMode: event.target.checked ? 'automatic' : 'strict' })} />
          {t("Repair overlapping / open sections")}</label>
        <p className="muted">{t("Union solid outlines, stitch nearby seams and attach supported open patches. The source model stays unchanged.")}</p>
        {setup.repairMode === 'automatic' && <>
          <NumberField label={t("Repair tolerance (mm)")} value={setup.repairGapMm ?? 0.5} min={0} max={10} step={0.1}
            onChange={(repairGapMm) => setSliceSetup({ repairGapMm })} />
          <p className="muted">{t("Maximum seam gap or distance from an open patch’s closing edge to existing material. Start small and inspect the repaired contours. Large unsupported openings remain errors.")}</p>
        </>}
      </div>
    </fieldset>
    <SliceSummary computation={computation} thickness={setup.thicknessMm} />
  </section>;
}

export function SliceSummary({ computation, thickness }: { computation: SlicingComputation; thickness: number }) {
  const { status, result, error, progress, cancel, retry } = computation;
  if (status === 'queued' || status === 'running') return <div className="slices-computation">
    <p role="status">{t(progress?.phase ?? 'Preparing cross-sections…')}</p>
    <progress aria-label={t("Slicing progress")} max={1} value={progress?.fraction ?? 0} />
    <button onClick={cancel}>{t("Cancel slicing")}</button>
  </div>;
  if (status === 'cancelled' || status === 'error') return <div className="slices-computation">
    <p className={error ? 'warn' : 'muted'} role={error ? 'alert' : 'status'}>{t(error ?? 'Slicing cancelled.')}</p>
    <button onClick={retry}>{t("Retry slicing")}</button>
  </div>;
  if (!result) return null;
  return <div className="slices-summary">
    <p className={result.valid ? 'slices-ready' : 'warn'} role="status">
      {t(result.valid ? (result.layers.some((layer) => layer.repair) ? 'Repaired sections ready for review' : 'Cross-sections ready') : 'Mesh or contours need attention')}
    </p>
    <dl>
      <div><dt>{t("Layers / pieces")}</dt><dd>{result.layers.length} / {result.pieceCount}</dd></div>
      <div><dt>{t("Rotated model")}</dt><dd>{result.modelSizeMm.map(mm).join(' × ')} mm</dd></div>
      <div><dt>{t("Planned stack")}</dt><dd>{mm(result.plannedStackMm)} mm</dd></div>
      <div><dt>{t("Height difference")}</dt><dd>{mm(result.plannedStackMm - result.modelSizeMm[1])} mm</dd></div>
      {result.emptyLayers > 0 && <><div><dt>{t("Empty layers")}</dt><dd>{result.emptyLayers}</dd></div>
        <div><dt>{t("Span of usable layers")}</dt><dd>{mm(result.occupiedStackMm)} mm</dd></div></>}
    </dl>
    <p className="muted">{t('{count} layers × {thickness} mm, centered on the model.', { count: result.layers.length, thickness: mm(thickness) })}</p>
    {result.issues.filter((issue) => issue.layer === undefined).map((issue) =>
      <p className="warn" key={issue.code}>{t(issue.message)}</p>)}
    {result.layers.some((layer) => !layer.valid) && <p className="warn">{t('{count} layers have invalid contours. Inspect them in Cross-sections.', { count: result.layers.filter(layer => !layer.valid).length })}</p>}
  </div>;
}
