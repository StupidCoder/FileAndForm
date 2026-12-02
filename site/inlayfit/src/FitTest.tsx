import { useState } from 'react';
import { pathData } from '../../cutcharm/src/geometry';
import { uid } from '../../cutcharm/src/model';
import { language } from '../../shared/locale';
import { NumberField } from '../../shared/NumberField';
import { downloadFile } from '../../slicestack/src/export/download';
import { couponClearances, couponSize, exportCoupon, kerfSquareWidth, makeCoupon } from './fabrication';
import type { FitProfile, InlayProject, Stock } from './model';
import { t } from './i18n';

export function FitTest({ project, stock, profiles, onStock, onApply, onSave }: {
  project: InlayProject; stock: Stock; profiles: FitProfile[]; onStock: (id: string) => void;
  onApply: (value: FitProfile) => void; onSave: (value: FitProfile) => void;
}) {
  const [start, setStart] = useState(-.05);
  const [step, setStep] = useState(.05);
  const [pair, setPair] = useState(2);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState('');
  const [saved, setSaved] = useState('');
  const [measurement, setMeasurement] = useState(kerfSquareWidth);
  const [measureBase, setMeasureBase] = useState(false);
  const [message, setMessage] = useState('');
  const clearances = couponClearances(start, step);
  const coupon = makeCoupon(project, stock, clearances);
  const profile = (): FitProfile => ({
    id: uid(), name: name.trim() || `${stock.name} / ${project.base.name}`, stock: stock.name, baseStock: project.base.name,
    thickness: stock.thickness, baseThickness: project.base.thickness, kerf: stock.kerf,
    baseKerf: project.base.kerf, clearance: clearances[pair], settings,
  });
  const num = (label: string, value: number, min: number, max: number, step: number, apply: (n: number) => void) =>
    <NumberField label={t(label)} value={value} min={min} max={max} step={step} onChange={n => { if (n >= min && n <= max) apply(n); }}/>;
  return <>
    <aside className="inlay-sidebar" aria-label={t('Fit test controls')}>
      <section>
        <h2>{t('Fit coupon')}</h2>
        <label className="field">{t('Insert stock')}<select value={stock.id} onChange={event => onStock(event.currentTarget.value)}>
          {project.stocks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className="inlay-form-row">
          {num('First clearance (mm)', start, -.3, 1 - step * 5, .01, setStart)}
          {num('Step (mm)', step, .01, Math.min(.25, (1 - start) / 5), .01, setStep)}
        </div>
        <p className="inlay-hint">{t('Cut both coupons at the settings you plan to use. Try each numbered insert in the matching opening.')}</p>
        <button type="button" className="suite-button primary" onClick={() =>
          downloadFile(exportCoupon(project, stock, clearances), 'inlay-fit-test.zip', 'application/zip')}>{t('Download fit test (ZIP)')}</button>
      </section>
      <section>
        <h2>{t('Choose a fit')}</h2>
        <div className="fit-options" role="group" aria-label={t('Numbered fits')}>
          {clearances.map((clearance, index) => <button key={index} type="button" className="suite-button"
            aria-label={t('Pair {number}, {clearance} mm', { number: index + 1, clearance })}
            aria-pressed={pair === index} onClick={() => setPair(index)}><strong>{index + 1}</strong><span>{clearance.toLocaleString(language(), { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</span></button>)}
        </div>
        <button type="button" className="suite-button" onClick={() => { onApply(profile()); setMessage('Fit applied to the project.'); }}>{t('Apply selected fit')}</button>
        <label className="field">{t('Profile name')}<input maxLength={70} value={name} onChange={event => setName(event.currentTarget.value)}/></label>
        <label className="field">{t('Machine and cutting settings')}<textarea rows={2} maxLength={400} value={settings} onChange={event => setSettings(event.currentTarget.value)}/></label>
        <button type="button" className="suite-button" onClick={() => {
          const value = profile(); onSave(value); setSaved(value.id); setMessage('Fit profile saved in this browser.');
        }}>{t('Save fit profile')}</button>
        {!!profiles.length && <label className="field">{t('Saved profiles')}<select value={saved} onChange={event => {
          const value = profiles.find(item => item.id === event.currentTarget.value);
          setSaved(event.currentTarget.value);
          if (value) { setName(value.name); setSettings(value.settings); onApply(value); setMessage('Fit applied to the project.'); }
        }}><option value="">{t('Choose a profile…')}</option>
          {profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {message && <p className="inlay-hint" role="status">{t(message)}</p>}
      </section>
      <details>
        <summary>{t('Measure kerf')}</summary>
        <div className="inlay-details">
          <p className="inlay-hint">{t('Measure the outside of the loose reference square. Kerf is 20 mm minus the measured width.')}</p>
          <label className="field">{t('Reference stock')}<select value={measureBase ? 'base' : 'insert'} onChange={event => setMeasureBase(event.currentTarget.value === 'base')}>
            <option value="insert">{stock.name}</option><option value="base">{project.base.name}</option>
          </select></label>
          {num('Measured square (mm)', measurement, 18, 20, .01, setMeasurement)}
          <button type="button" className="suite-button" onClick={() => {
            const kerf = +(kerfSquareWidth - measurement).toFixed(3);
            // Keep the fit already on the project when changing only kerf.
            const current = { ...profile(), clearance: project.clearance };
            onApply(measureBase ? { ...current, baseKerf: kerf } : { ...current, kerf });
            setMessage('Measured kerf applied. Cut a new coupon with the updated settings.');
          }}>{t('Apply measured kerf')}</button>
        </div>
      </details>
    </aside>
    <section className="inlay-stage fit-stage" aria-label={t('Fit test preview')}>
      <div className="inlay-stage-bar"><div><strong>{t('Numbered fit test')}</strong><span>{couponSize.width} × {couponSize.height} mm</span></div></div>
      <div className="fit-sheets">
        {[{ name: t('Base openings'), paths: coupon.base, labels: coupon.outsideLabels },
          { name: t('Inserts'), paths: coupon.inserts, labels: coupon.labels }].map(sheet => <figure key={sheet.name}>
          <figcaption>{sheet.name}</figcaption>
          <svg role="img" aria-label={sheet.name} viewBox={`-2 -2 ${couponSize.width + 4} ${couponSize.height + 4}`}>
            <rect width={couponSize.width} height={couponSize.height} fill="var(--sheet)" stroke="var(--frame)" strokeWidth=".2"/>
            {sheet.paths.map((path, index) => <path key={index} d={pathData([path])} fill={index === pair ? '#649f8c46' : 'none'} className="inlay-cut" vectorEffect="non-scaling-stroke"/>)}
            <path d={pathData(coupon.square)} className="inlay-cut" fill="none" vectorEffect="non-scaling-stroke"/>
            <path d={pathData(sheet.labels, false)} className="coupon-labels" fill="none" vectorEffect="non-scaling-stroke"/>
            <text x="104" y="46" textAnchor="middle" fill="var(--ink)" fontSize="3.3">20 mm</text>
          </svg>
        </figure>)}
      </div>
      <div className="inlay-stage-footer">{t('Red is the cut path. Blue marks the numbers. Keep the 20 mm reference square.')}</div>
    </section>
  </>;
}
