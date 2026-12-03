import { useState } from 'react';
import { pathData } from '../../cutcharm/src/geometry';
import { uid } from '../../cutcharm/src/model';
import { language } from '../../shared/locale';
import { NumberField } from '../../shared/NumberField';
import { downloadFile } from '../../slicestack/src/export/download';
import { couponClearances, couponSizes, exportCoupon, makeCoupon } from './fabrication';
import type { FitProfile, InlayProject, Stock } from './model';
import { t } from './i18n';

export function FitTest({ project, stock, profiles, onStock, onApply, onSave }: {
  project: InlayProject; stock: Stock; profiles: FitProfile[]; onStock: (id: string) => void;
  onApply: (value: FitProfile) => void; onSave: (value: FitProfile) => void;
}) {
  const [start, setStart] = useState(-.2);
  const [step, setStep] = useState(.05);
  const [selectedInsert, setSelectedInsert] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState('');
  const [saved, setSaved] = useState('');
  const [message, setMessage] = useState('');
  const clearances = couponClearances(start, step);
  const coupon = makeCoupon(project, stock, clearances);
  const profile = (clearance: number): FitProfile => ({
    id: uid(), name: name.trim() || `${stock.name} / ${project.base.name}`, stock: stock.name, baseStock: project.base.name,
    thickness: stock.thickness, baseThickness: project.base.thickness, kerf: stock.kerf,
    baseKerf: project.base.kerf, clearance, settings,
  });
  const clearance = selectedInsert === null ? undefined : clearances[selectedInsert];
  const num = (label: string, value: number, min: number, max: number, step: number, apply: (n: number) => void) =>
    <NumberField label={t(label)} value={value} min={min} max={max} step={step} onChange={n => {
      if (n < min || n > max || n === value) return;
      apply(n);
      setSelectedInsert(null);
      setMessage('');
    }}/>;
  return <>
    <aside className="inlay-sidebar" aria-label={t('Fit test controls')}>
      <section>
        <h2>{t('Fit coupon')}</h2>
        <label className="field">{t('Insert stock')}<select value={stock.id} onChange={event => {
          onStock(event.currentTarget.value);
          setSelectedInsert(null);
          setMessage('');
        }}>
          {project.stocks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className="inlay-form-row">
          {num('First clearance (mm)', start, -.3, 1 - step * 5, .01, setStart)}
          {num('Step (mm)', step, .01, Math.min(.25, (1 - start) / 5), .01, setStep)}
        </div>
        <p className="inlay-hint">{t('Use the same stock and laser settings as your project. Start with insert 6 (the smallest) and try larger inserts in the same opening.')}</p>
        <button type="button" className="suite-button primary" onClick={() =>
          downloadFile(exportCoupon(project, stock, clearances), 'inlay-fit-test.zip', 'application/zip')}>{t('Download fit test (ZIP)')}</button>
      </section>
      <section>
        <h2>{t('Choose a fit')}</h2>
        <div className="fit-options" role="group" aria-label={t('Numbered fits')}>
          {clearances.map((value, index) => {
            const number = index + 1;
            const formatted = value.toLocaleString(language(), { minimumFractionDigits: 2, maximumFractionDigits: 3 });
            return <button key={number} type="button" className="suite-button"
              aria-label={t('Insert {number}, {clearance} mm', { number, clearance: formatted })}
              aria-pressed={selectedInsert === index} onClick={() => { setSelectedInsert(index); setMessage(''); }}>
              <strong>{number}</strong><span>{formatted}</span>
            </button>;
          })}
        </div>
        <button type="button" className="suite-button" disabled={clearance === undefined} onClick={() => {
          if (clearance === undefined) return;
          onApply(profile(clearance));
          setMessage('Fit applied to the project.');
        }}>{t('Apply selected fit')}</button>
        <label className="field">{t('Profile name')}<input maxLength={70} value={name} onChange={event => setName(event.currentTarget.value)}/></label>
        <label className="field">{t('Machine and cutting settings')}<textarea rows={2} maxLength={400} value={settings} onChange={event => setSettings(event.currentTarget.value)}/></label>
        <button type="button" className="suite-button" disabled={clearance === undefined} onClick={() => {
          if (clearance === undefined) return;
          const value = profile(clearance); onSave(value); setSaved(value.id); setMessage('Fit profile saved in this browser.');
        }}>{t('Save fit profile')}</button>
        {!!profiles.length && <label className="field">{t('Saved profiles')}<select value={saved} onChange={event => {
          const value = profiles.find(item => item.id === event.currentTarget.value);
          setSaved(event.currentTarget.value);
          if (value) {
            setSelectedInsert(null);
            setName(value.name); setSettings(value.settings); onApply(value); setMessage('Fit applied to the project.');
          }
        }}><option value="">{t('Choose a profile…')}</option>
          {profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {message && <p className="inlay-hint" role="status">{t(message)}</p>}
      </section>
    </aside>
    <section className="inlay-stage fit-stage" aria-label={t('Fit test preview')}>
      <div className="inlay-stage-bar"><strong>{t('Numbered fit test')}</strong></div>
      <div className="fit-sheets">
        {[{ name: t('Base opening'), paths: coupon.base, labels: undefined, ...couponSizes.base },
          { name: t('Inserts'), paths: coupon.inserts, labels: coupon.labels, ...couponSizes.inserts }].map(sheet => <figure key={sheet.name}>
          <figcaption>{sheet.name}</figcaption>
          <svg role="img" aria-label={sheet.name} viewBox={`-2 -2 ${sheet.width + 4} ${sheet.height + 4}`}>
            <rect width={sheet.width} height={sheet.height} fill="var(--sheet)" stroke="var(--frame)" strokeWidth=".2"/>
            {sheet.paths.map((path, index) => <path key={index} d={pathData([path])} fill={sheet.labels && index === selectedInsert ? '#649f8c46' : 'none'} className="inlay-cut" vectorEffect="non-scaling-stroke"/>)}
            {sheet.labels && <path d={pathData(sheet.labels, false)} className="coupon-labels" fill="none" vectorEffect="non-scaling-stroke"/>}
          </svg>
        </figure>)}
      </div>
      <div className="inlay-stage-footer">{t('Score the blue numbers first, then cut the red outlines.')}</div>
    </section>
  </>;
}
