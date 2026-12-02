import { t } from './i18n';
import { NumberField } from '../../shared/NumberField';
import type { Point3, SliceSetup } from './geometry/types';
import type { WorkbenchPlan } from './workbench-plan';
import { setSliceSetup } from './store';

export const mm = (value: number) => Number(value.toFixed(2)).toLocaleString(document.documentElement.lang);

const directions: { label: string; rotation: Point3 }[] = [
  { label: 'Horizontal', rotation: [0, 0, 0] },
  { label: 'Front to back', rotation: [90, 0, 0] },
  { label: 'Side to side', rotation: [0, 0, 90] },
];

export function PhysicalSetup({ setup, plan, onReview }: {
  setup: SliceSetup; plan?: WorkbenchPlan; onReview: () => void;
}) {
  return <section className="workbench-panel" aria-labelledby="physical-heading">
    <h2 id="physical-heading">{t('Model setup')}</h2>
    <div className="row">
      <NumberField label={t('Longest side (mm)')} value={setup.sizeMm} min={0.1} max={10000} step={1}
        onChange={sizeMm => setSliceSetup({ sizeMm })}/>
      <NumberField label={t('Stock thickness (mm)')} value={setup.thicknessMm} min={0.05} max={100} step={0.1}
        onChange={thicknessMm => setSliceSetup({ thicknessMm })}/>
    </div>
    <div className="field">
      <span className="field__label">{t('Slice direction')}</span>
      <div className="slices-direction" aria-label={t('Slice direction presets')}>
        {directions.map(({ label, rotation }) => <button key={label} type="button"
          aria-pressed={rotation.every((angle, i) => angle === setup.rotationDeg[i])}
          onClick={() => setSliceSetup({ rotationDeg: rotation })}>{t(label)}</button>)}
      </div>
    </div>
    <div className="row">
      {(['X', 'Y', 'Z'] as const).map((axis, i) => <NumberField key={axis} label={t('Rotate {axis} (°)', { axis })}
        value={setup.rotationDeg[i]} min={-180} max={180} step={1} onChange={(value) => {
          const rotationDeg: Point3 = [...setup.rotationDeg];
          rotationDeg[i] = value;
          setSliceSetup({ rotationDeg });
        }}/>)}
    </div>
    <p className="muted">{t('These controls rotate the model for cutting. Drag in the preview to look around it.')}</p>
    {plan && <dl className="workbench-stats">
      <div><dt>{t(plan.estimated ? 'Estimated layers' : 'Layers')}</dt><dd>{plan.count}</dd></div>
      <div><dt>{t('Planned stack')}</dt><dd>{mm(plan.stack)} mm</dd></div>
      <div><dt>{t('Rotated model')}</dt><dd>{plan.dimensions.map(mm).join(' × ')} mm</dd></div>
    </dl>}
    <button className="suite-button workbench-primary" type="button" onClick={onReview}>{t('Review stack')}</button>
    <SliceOptions setup={setup}/>
  </section>;
}

export function SliceOptions({ setup }: { setup: SliceSetup }) {
  const mode = setup.repairMode ?? 'assisted';
  return <details className="workbench-details">
    <summary>{t('Advanced slicing')}</summary>
    <div className="workbench-panel">
      <NumberField label={t('Sampling offset (mm)')} value={setup.samplingOffsetMm}
        min={-setup.thicknessMm / 2} max={setup.thicknessMm / 2} step={0.05}
        onChange={samplingOffsetMm => setSliceSetup({ samplingOffsetMm })}/>
      <label className="field">{t('Contour repair')}
        <select value={mode} onChange={event => setSliceSetup({ repairMode: event.currentTarget.value as SliceSetup['repairMode'] })}>
          <option value="assisted">{t('Repair as needed')}</option>
          <option value="strict">{t('Strict')}</option>
          <option value="automatic">{t('Repair every layer')}</option>
        </select>
      </label>
      {mode !== 'strict' && <NumberField label={t('Repair tolerance (mm)')}
        value={setup.repairGapMm ?? (mode === 'assisted' ? Math.min(0.5, setup.thicknessMm / 6) : 0.5)}
        min={0} max={10} step={0.1} onChange={repairGapMm => setSliceSetup({ repairGapMm })}/>}
    </div>
  </details>;
}
