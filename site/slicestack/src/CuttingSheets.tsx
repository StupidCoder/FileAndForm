import { NumberField } from '../../shared/NumberField';
import { t } from './i18n';
import { downloadFile } from './export/download';
import { sheetFilename, sheetSvg } from './export/svg';
import { assemblyGuide, type ExportContext } from './export/assemblyGuide';
import { exportBasename, exportBundle } from './export/bundle';
import { useEffect, useState } from 'react';
import type { SliceResult } from './geometry/types';
import type { MarkingSettings } from './geometry/markingSettings';
import type { SheetSettings } from './geometry/sheetSettings';
import type { SheetLayout } from './geometry/sheets';
import { mm } from './PhysicalSetup';
const path=(line:number[][],closed=false)=>`M${line.map(p=>p.join(',')).join('L')}${closed?'Z':''}`;

export function CuttingSheets({ result,settings,markingSettings,onSettingsChange,exportContext,onLocatePiece }: {
  exportContext:ExportContext;result:SliceResult;settings:SheetSettings;markingSettings:MarkingSettings;onLocatePiece:(piece:string,layer:number)=>void;onSettingsChange:(settings:SheetSettings)=>void;
}) {
  const [exportStatus,setExportStatus]=useState<{layout:SheetLayout;message:string;error:boolean}>();
  const [state,setState]=useState<{source:SliceResult;settings:SheetSettings;markingSettings:MarkingSettings;layout?:SheetLayout;error?:string;progress?:string}>();
  const [attempt,setAttempt]=useState(0);
  const [cancelled,setCancelled]=useState<{source:SliceResult;settings:SheetSettings;markingSettings:MarkingSettings}>();
  const [zoomPiece,setZoomPiece]=useState(false);
  const [sheetIndex,setSheetIndex]=useState(0),[showIds,setShowIds]=useState(true),[selected,setSelected]=useState('');
  useEffect(()=>{
    let worker:Worker;
    const key={source:result,settings,markingSettings};
    if(cancelled?.source===result&&cancelled.settings===settings&&cancelled.markingSettings===markingSettings) {setState({...key,error:'Sheet arrangement cancelled. Use Retry to continue.'});return;}
    setState({...key,progress:'Preparing cutting sheets…'});
    try {worker=new Worker(new URL('./sheetsWorker.ts',import.meta.url),{type:'module'});}
    catch {setState({...key,error:'Could not start sheet arrangement. Use Retry to continue.'});return;}
    worker.onmessage=({data})=>{
      setState({...key,layout:data.result,error:data.error,progress:data.progress});
      if(data.result||data.error) worker.terminate();
    };
    worker.onerror=()=>{setState({...key,error:'Could not arrange sheets. Use Retry or simplify the model.'});worker.terminate();};
    worker.postMessage({result,settings,markingSettings});
    return()=>worker.terminate();
  },[result,settings,markingSettings,attempt,cancelled]);
  const current=state?.source===result&&state.settings===settings&&state.markingSettings===markingSettings?state:undefined;
  const layout=current?.layout;
  const index=layout?Math.min(sheetIndex,layout.sheets.length-1):0;
  const sheet=layout?.sheets[index];
  const picked=sheet?.pieces.find(p=>p.id===selected);
  const viewBox=picked&&zoomPiece?`${picked.x-3} ${picked.y-3} ${picked.width+6} ${picked.height+6}`:`0 0 ${settings.widthMm} ${settings.heightMm}`;
  const labelSize=picked&&zoomPiece?Math.max(0.5,(picked.width+6)/45):settings.widthMm/75;
  const download=(kind:'sheet'|'guide'|'bundle')=>{
    if(!layout)return;
    try {
      const base=exportBasename(exportContext.sourceName);
      if(kind==='sheet')downloadFile(sheetSvg(layout,index,exportContext.sourceName),`${base}-${sheetFilename(index)}`,'image/svg+xml;charset=utf-8');
      else if(kind==='guide')downloadFile(assemblyGuide(result,layout,exportContext),`${base}-assembly-guide.html`,'text/html;charset=utf-8');
      else downloadFile(exportBundle(result,layout,exportContext),`${base}.zip`,'application/zip');
      setExportStatus({layout,message:kind==='bundle'?'ZIP download prepared: all sheets, assembly guide and job settings.':kind==='sheet'?`Sheet ${index+1} SVG download prepared.`:'Printable assembly guide download prepared.',error:false});
    }catch(error){setExportStatus({layout,message:error instanceof Error?error.message:String(error),error:true});}
  };
  const update=(patch:Partial<SheetSettings>)=>{setCancelled(undefined);onSettingsChange({...settings,...patch});};
  const markWarnings=layout?.markings.contacts.filter(c=>c.warnings.length)??[];
  const assemblyWarnings=result.assembly?.pieces.filter(p=>p.warnings.length)??[];
  return <>
    <aside className="slices-sidebar" aria-label={t('Cut layout settings')}>
      <section className="workbench-panel">
        <h2>{t('Cutting sheets')}</h2>
        <div className="sheet-fields">
          {([['widthMm','Sheet width (mm)',10,3000,1],['heightMm','Sheet height (mm)',10,3000,1],
            ['marginMm','Edge margin (mm)',0,100,1],['gapMm','Part gap (mm)',0,50,0.5]] as const).map(([key,label,min,max,step]) =>
              <NumberField key={key} label={t(label)} min={min} max={max} step={step} value={settings[key]}
                onChange={value => update({[key]:value})}/>)}
        </div>
        <p role="status" className={current?.error?'warn':'muted'}>{t(current?.error ?? (layout ?
          '{pieces} pieces on {sheets} sheets, {utilization}% material utilization' : current?.progress ?? 'Preparing cutting sheets…'),
          layout && { pieces: layout.pieceCount, sheets: layout.sheets.length,
            utilization: mm(100 * layout.sheets.reduce((n, s) => n + s.usedAreaMm2, 0) / (layout.sheets.length * settings.widthMm * settings.heightMm)) })}</p>
        {!layout && !current?.error ? <button type="button" onClick={() => setCancelled({source:result,settings,markingSettings})}>{t('Cancel')}</button> :
          current?.error && <button type="button" onClick={() => {setCancelled(undefined);setAttempt(n=>n+1);}}>{t('Retry')}</button>}
        <button className="suite-button workbench-primary" disabled={!layout} onClick={() => download('bundle')}>{t('Download all (ZIP)')}</button>
        <div className="slices-source-actions">
          <button disabled={!layout} onClick={() => download('sheet')}>{t('Download sheet SVG')}</button>
          <button disabled={!layout} onClick={() => download('guide')}>{t('Assembly guide')}</button>
        </div>
        {exportStatus?.layout === layout && exportStatus && <p role={exportStatus.error?'alert':'status'} className={exportStatus.error?'warn':'muted'}>{t(exportStatus.message)}</p>}
        <details className="workbench-details">
          <summary>{t('Grain and kerf')}</summary>
          <div className="workbench-panel">
            <label className="toggle"><input type="checkbox" checked={settings.allowRotation} onChange={e=>update({allowRotation:e.target.checked})}/>{t('Allow quarter-turns')}</label>
            <NumberField label={t('Measured kerf (mm)')} min={0} max={2} step={0.01} value={settings.kerfMm} onChange={kerfMm => update({kerfMm})}/>
            <p className="muted">{t('Keep kerf at zero if your laser software compensates for it. Disable quarter-turns to preserve the grain direction.')}</p>
          </div>
        </details>
      </section>
    </aside>
    <section className="slices-preview cut-stage" aria-label={t('Cut layout preview')}>
      <div className="cut-preview-controls">
        {layout && <div className="sheet-actions">
          <label>{t('Sheet')} <select aria-label={t('Cutting sheet')} value={index} onChange={e=>{setSheetIndex(Number(e.target.value));setSelected('');}}>
            {layout.sheets.map((s,i)=><option key={i} value={i}>{t('{index} of {total} · {count} pieces', { index: i + 1, total: layout.sheets.length, count: s.pieces.length })}</option>)}
          </select></label>
          <label>{t('Locate piece')} <select aria-label={t('Locate cutting piece')} value={picked?.id??''} onChange={e=>{
            setSelected(e.target.value);const i=layout.sheets.findIndex(s=>s.pieces.some(p=>p.id===e.target.value));if(i>=0)setSheetIndex(i);setZoomPiece(!!e.target.value);
          }}><option value="">{t('All pieces')}</option>
            {layout.sheets.flatMap((s,i)=>s.pieces.map(p=>({id:p.id,sheet:i+1}))).sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true}))
              .map(p=><option key={p.id} value={p.id}>{t('{id} on sheet {sheet}', { id: p.id, sheet: p.sheet })}</option>)}
          </select></label>
          <label className="toggle"><input type="checkbox" checked={showIds} onChange={e=>setShowIds(e.target.checked)}/>{t('Show piece IDs (preview only)')}</label>
          {picked && <>
            <label className="toggle"><input type="checkbox" checked={zoomPiece} onChange={e=>setZoomPiece(e.target.checked)}/>{t('Enlarge selected piece')}</label>
            <button type="button" onClick={() => onLocatePiece(picked.id, picked.layer)}>{t('Show in stack')}</button>
          </>}
        </div>}
      </div>
    <div className="slice-drawing sheet-drawing">
      {sheet&&<svg viewBox={viewBox} role="img" aria-label={t('Cutting sheet {index}, {count} pieces, {width} by {height} millimetres', { index: index + 1, count: sheet.pieces.length, width: settings.widthMm, height: settings.heightMm })}>
        <rect width={settings.widthMm} height={settings.heightMm} fill="var(--surface)"/>
        <rect x={settings.marginMm} y={settings.marginMm} width={settings.widthMm-settings.marginMm*2} height={settings.heightMm-settings.marginMm*2} fill="none" stroke="var(--control)" strokeDasharray="2 2" strokeWidth="0.3"/>
        {sheet.pieces.map(p=><g key={p.id} className="sheet-part" onClick={() => { setSelected(p.id); setZoomPiece(false); }}>
          <path d={p.material.map(r=>path(r,true)).join(' ')} fill={p.id===selected?'#47667e':'#c8aa7d'} fillOpacity={p.id===selected?0.7:0.16} fillRule="evenodd"/>
          {p.cut.map((r,i)=><path key={`c${i}`} d={path(r,true)} stroke="var(--cut-ink)" strokeWidth="0.8" vectorEffect="non-scaling-stroke" fill="none"/>)}
          {p.marks.map((r,i)=><path key={`m${i}`} d={path(r)} stroke="var(--mark-ink)" strokeWidth="0.7" vectorEffect="non-scaling-stroke" fill="none"/>)}
          {showIds&&<text x={p.x+p.width/2} y={p.y+p.height/2} textAnchor="middle" dominantBaseline="central" fill="var(--ink)" fontSize={labelSize} paintOrder="stroke" stroke="var(--surface)" strokeWidth={labelSize/5}>{p.id}</text>}
          <title>{t('Piece {id}, layer {layer}, rotated {angle}°', { id: p.id, layer: p.layer + 1, angle: p.rotation })}</title>
        </g>)}
      </svg>}
    </div>
    <div className="slice-inspector-notes sheet-notes">
      {picked&&<p>{t('Piece {id}, layer {layer}, {angle}° rotation, top-left {x}, {y} mm', { id: picked.id, layer: picked.layer + 1, angle: picked.rotation, x: mm(picked.x), y: mm(picked.y) })}</p>}
      <p><span className="cut-key">{t('Red: cut')}</span> · <span className="mark-key">{t('Blue: mark')}</span></p>
      {!!(assemblyWarnings.length||markWarnings.length) && <p className="warn">
        {t('{pieces} pieces have assembly warnings. Review them in the Stack tab.', { pieces: assemblyWarnings.length })}
        {layout && <> {t('{contacts} contacts have incomplete markings.', { contacts: markWarnings.length })}</>}
      </p>}
      <p className="muted">{t('Import SVGs at 100% scale. Keep marked faces up. The assembly guide identifies unmarked pieces and lists every contact warning.')}</p>
    </div>
    </section>
  </>;
}
