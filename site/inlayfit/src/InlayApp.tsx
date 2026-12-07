import {TrashButton} from '../../shared/TrashButton';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { ShapeFillFields, ProceduralShapeFields } from '../../cutcharm/src/EditorControls';
import { bounds, components } from '../../cutcharm/src/geometry';
import { label, shapeLayer, type ShapeLayer } from '../../cutcharm/src/model';
import { NumberField } from '../../shared/NumberField';
import { ToolExit } from '../../shared/ToolExit';
import { ProjectButton } from '../../shared/ProjectButton';
import { WorkspaceTabs } from '../../shared/WorkspaceTabs';
import type { TracedArtwork } from '../../shared/TraceDialog';
import { useLanguage } from '../../shared/locale';
import { downloadFile } from '../../slicestack/src/export/download';
import { BoardView, type Placement } from './BoardView';
import { FitTest } from './FitTest';
import { StockPhotoDialog } from './StockPhotoDialog';
import { arrange, compile, exportJob, fabricationNotes, jobSheets } from './fabrication';
import { finishes, newProject, newStock, palette, parseInlayProject, validateInlayProject, type Finish, type FitProfile, type InlayProject, type Region, type Stock } from './model';
import { artworkShape } from '../../shared/artwork-shape';
import { restoreInlay, saveInlay } from './storage';
import { t } from './i18n';

const ShapePicker = lazy(() => import('../../shared/ShapePicker'));
const views = [['design', 'Design'], ['stock', 'Stock'], ['cut', 'Cut layout'], ['fit', 'Fit test']] as const;
type View = typeof views[number][0];
const accepted = {
  project: '.json,application/json', photo: '.png,.jpg,.jpeg,.webp',
};
type ImportKind = keyof typeof accepted;
type History = { project: InlayProject; undo: InlayProject[]; redo: InlayProject[] };
type Modal = 'shapes' | 'new';
const clamp = (n: number, min: number, max: number) => +Math.min(max, Math.max(min, n)).toFixed(2);
const panelToken = new URLSearchParams(location.search).get('panelcraft');
const startup = () => ({ project: arrange(newProject(true)), undo: [], redo: [] });

function Field({ title, value, min, max, step = 1, set }: {
  title: string; value: number; min: number; max: number; step?: number; set: (n: number) => void;
}) {
  return <NumberField label={t(title)} value={value} min={min} max={max} step={step} onChange={n => {
    if (n >= min && n <= max && n !== value) set(n);
  }}/>;
}

function StockList({ project, active, onStock, onNew }: {
  project: InlayProject; active: Stock; onStock: (id: string) => void; onNew?: () => void;
}) {
  return <section><div className="inlay-section-heading"><h2>{t('Materials')}</h2>
    {onNew && <button type="button" className="suite-button square" title={t('Add material')} aria-label={t('Add material')}
      disabled={project.stocks.length >= 6} onClick={onNew}>+</button>}</div>
    <div className="inlay-list">{[project.base, ...project.stocks].map(stock => <button key={stock.id} type="button"
      aria-pressed={stock.id === active.id} onClick={() => onStock(stock.id)}>
      <i className="inlay-swatch" style={{ background: stock.color }}/><span>{stock.name}</span>
      {stock.id === project.base.id && <small>{t('Base')}</small>}
    </button>)}</div>
  </section>;
}

export default function InlayApp({ toolbar }: { toolbar: Element }) {
  useLanguage();
  const [history, setHistory] = useState<History>(startup);
  const checkpoint = useRef(history.project);
  const [profiles, setProfiles] = useState<FitProfile[]>([]);
  const draftKey = useRef('current');
  const [panelLabel,setPanelLabel] = useState<{name:string;side:string}>();
  const [linkStatus,setLinkStatus] = useState('');
  const applying = useRef<InlayProject | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const [message, setMessage] = useState('');
  const [view, setView] = useState<View>('design');
  const [selection, setSelection] = useState<string>();
  const [stockId, setStockId] = useState<string>();
  const [modal, setModal] = useState<Modal>();
  const [photo, setPhoto] = useState<{ stock: Stock; file: File }>();
  const [draft, setDraft] = useState<InlayProject>();
  const draftRef = useRef<InlayProject | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const kindRef = useRef<ImportKind>('project');
  const working = useRef({ project: history.project, profiles });
  working.current = { project: history.project, profiles };
  const localSave = useRef<{ project: InlayProject; profiles: FitProfile[]; promise: Promise<boolean> }>(undefined);
  const confirmation = useRef<HTMLDialogElement>(null);
  const project = draft ?? history.project;
  const positionLimit = project.panelOutline ? 2400 : 400;
  const geometry = useMemo(() => compile(project), [project]);
  const selected = project.regions.find(region => region.shape.id === selection);
  const selectedPart = geometry.parts.find(part => part.region === selected);
  const loose = useMemo(() => selectedPart ? components(selectedPart.visible) : [], [selectedPart]);
  const active = [project.base, ...project.stocks].find(stock => stock.id === stockId) ?? project.stocks[0];
  const canExport = (!!geometry.parts.length || !!project.panelOutline) && !geometry.issues.length && !draft;

  const saveLocal = useCallback((project: InlayProject, profiles: FitProfile[]) => {
    if (localSave.current?.project === project && localSave.current.profiles === profiles) return localSave.current.promise;
    setStatus('Saving in this browser…');
    const promise = saveInlay(project, profiles, draftKey.current, panelToken ?? undefined).then(() => {
      if (localSave.current?.promise === promise) setStatus('Project saved in this browser.');
      return true;
    }).catch(() => {
      if (localSave.current?.promise === promise) {
        localSave.current = undefined;
        setStatus('Browser storage is unavailable. Download a project file to keep your work.');
      }
      return false;
    });
    localSave.current = { project, profiles, promise };
    return promise;
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (panelToken) {
      const parent = window.opener;
      let started=false;
      async function receive(event:MessageEvent) {
        if(event.source!==parent || event.origin!==location.origin || event.data?.token!==panelToken) return;
        if(event.data.type==='panel-inlay-applied') {
          if(applying.current) checkpoint.current=applying.current;
          applying.current=null; setLinkStatus('Applied to PanelCraft.');return;
        }
        if(event.data.type==='panel-inlay-error') {applying.current=null;setLinkStatus(event.data.message);return;}
        if(event.data.type!=='panel-inlay-open' || started) return;
        started=true;
        try {
          const supplied=validateInlayProject(event.data.project);
          draftKey.current='panel:'+event.data.part+':'+event.data.side;
          const saved=event.data.resume ? await restoreInlay(draftKey.current,panelToken!).catch(()=>undefined) : undefined;
          if(cancelled)return;
          const design=saved?.project ?? supplied;
          checkpoint.current=supplied;
          setHistory({project:design,undo:[],redo:[]});
          setProfiles(saved?.profiles ?? []);
          setPanelLabel({name:event.data.panelName ?? supplied.name,side:event.data.side==='back'?'Back face':'Front face'});
          setLoaded(true);
        } catch {setLinkStatus('Could not open this panel face.');}
      }
      window.addEventListener('message',receive);
      parent?.postMessage({type:'panel-inlay-ready',token:panelToken},location.origin);
      const unavailable=window.setTimeout(()=>{if(!started)setLinkStatus('Reopen this face from PanelCraft to connect the editor.');},1500);
      return ()=>{cancelled=true;window.clearTimeout(unavailable);window.removeEventListener('message',receive);};
    }
    void restoreInlay().then(data => {
      if (cancelled) return;
      checkpoint.current = data.project ?? working.current.project;
      if (data.project) setHistory({ project: data.project, undo: [], redo: [] });
      setProfiles(data.profiles);
      localSave.current = { project: data.project ?? working.current.project, profiles: data.profiles, promise: Promise.resolve(true) };
      if (data.projectInvalid) setStatus('Working copy could not be restored.');
      else if (data.project) setStatus('Project saved in this browser.');
    }).catch(() => {
      if (cancelled) return;
      localSave.current = { ...working.current, promise: Promise.resolve(true) };
      setStatus('Working copy could not be restored.');
    })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (loaded) void saveLocal(history.project, profiles);
  }, [loaded, history.project, profiles, saveLocal]);
  useEffect(() => {
    const dialog = confirmation.current;
    if (dialog && modal === 'new') dialog.showModal();
    return () => dialog?.close();
  }, [modal]);

  function commit(next: InlayProject) {
    setLinkStatus('');
    setHistory(current => next === current.project ? current : {
      project: next, undo: [...current.undo.slice(-49), current.project], redo: [],
    });
    setMessage('');
  }
  function undo(redo = false) {
    setLinkStatus('');
    setHistory(current => {
      const previous = (redo ? current.redo : current.undo).at(-1);
      if (!previous) return current;
      return redo ? { project: previous, undo: [...current.undo, current.project], redo: current.redo.slice(0, -1) } :
        { project: previous, undo: current.undo.slice(0, -1), redo: [...current.redo, current.project] };
    });
  }
  function go(next: View) {
    setView(next); setMessage('');
    if (window.matchMedia('(max-width: 760px)').matches) window.scrollTo(0, 0);
  }
  function updateStock(id: string, patch: Partial<Stock>) {
    if(id===project.base.id && project.panelOutline) patch={...patch,width:project.base.width,height:project.base.height};
    commit(id === project.base.id ? { ...project, base: { ...project.base, ...patch } } :
      { ...project, stocks: project.stocks.map(stock => stock.id === id ? { ...stock, ...patch } : stock) });
  }
  function updateRegion(id: string, patch: Partial<Region>) {
    commit({ ...project, regions: project.regions.map(region => region.shape.id === id ? { ...region, ...patch } : region) });
  }
  function place(id: string, mode: 'design' | 'stock', point: Placement, temporary: boolean) {
    // All pointer samples are relative to the gesture start; push a single undo entry.
    const next = { ...history.project, regions: history.project.regions.map(region => {
      if (region.shape.id !== id) return region;
      return mode === 'design' ? { ...region, shape: { ...region.shape, ...point.shape, x: clamp(point.x, -positionLimit, positionLimit), y: clamp(point.y, -positionLimit, positionLimit) } } :
        { ...region, stockX: clamp(point.x, -1000, 2000), stockY: clamp(point.y, -1000, 2000), grain: point.grain ?? region.grain };
    }) };
    if (temporary) { draftRef.current = next; setDraft(next); }
    else commit(next);
  }
  function finishPlacement(save: boolean) {
    if (save && draftRef.current) commit(draftRef.current);
    draftRef.current = undefined; setDraft(undefined);
  }
  function chooseRegion(id: string) {
    setSelection(id);
    const region = project.regions.find(item => item.shape.id === id);
    if (region) setStockId(region.stockId);
  }
  function append(shapes: ShapeLayer[], regionalStocks = false) {
    if (!shapes.length || project.regions.length + shapes.length > 40) {
      setMessage('A project can contain up to 40 regions.'); return;
    }
    const destination = project.stocks.find(stock => stock.id === selected?.stockId) ??
      project.stocks.find(stock => stock.id === active.id) ?? project.stocks[0];
    const regions = [...project.regions, ...shapes.map((shape, index): Region => ({
      shape, stockId: regionalStocks ? project.stocks[(project.stocks.indexOf(destination) + index) % project.stocks.length].id : destination.id,
      grain: 0, stockX: shape.x, stockY: shape.y,
    }))];
    const next = { ...project, regions };
    const arranged = arrange(next);
    commit({ ...next, regions: [...project.regions, ...arranged.regions.slice(project.regions.length)] });
    const last = arranged.regions.at(-1)!;
    setSelection(last.shape.id); setStockId(last.stockId); go('design');
  }
  function addArtwork(artwork: TracedArtwork) {
    const size = Math.min(artwork.size, Math.max(8, Math.min(project.base.width, project.base.height) * .8));
    append(artwork.regions.filter(region => region.kind !== 'edges').map(region => ({
      ...artworkShape(artwork, region), x: project.base.width / 2, y: project.base.height / 2, size,
      name: region.name.slice(0, 80),
    })), artwork.regions.length > 1);
    setModal(undefined);
  }
  function openFile(kind: ImportKind) {
    kindRef.current = kind;
    if (!fileInput.current) return;
    fileInput.current.accept = accepted[kind];
    fileInput.current.click();
  }
  async function filesPicked(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    const [file] = files;
    const kind = kindRef.current;
    setMessage('');
    try {
      if (kind === 'project') {
        if (file.size > 18e6) throw Error('Inlay project is larger than 18 MB.');
        const opened = parseInlayProject(await file.text());
        const next=panelToken ? {...opened,panelOutline:project.panelOutline,base:{
          ...opened.base,width:project.base.width,height:project.base.height}} : opened;
        if(!panelToken) checkpoint.current = opened;
        commit(next); setSelection(undefined); setStockId(undefined); go('design');
      } else setPhoto({ file, stock: active });
    } catch (error) { setMessage((error as Error).message); }
  }
  function downloadJob() {
    try {
      downloadFile(exportJob(project, geometry), 'inlay-job.zip', 'application/zip');
    } catch (error) { setMessage((error as Error).message); }
  }
  function applyProfile(profile: FitProfile) {
    const target = active.id === project.base.id ? project.stocks[0] : active;
    commit({
      ...project, clearance: profile.clearance,
      base: { ...project.base, kerf: profile.baseKerf, thickness: profile.baseThickness },
      stocks: project.stocks.map(stock => stock.id === target.id ? { ...stock, kerf: profile.kerf, thickness: profile.thickness } : stock),
    });
  }
  function stockActions() {
    const finish = finishes[(project.stocks.length + 1) % finishes.length];
    const stock = newStock(finish, t('Material {count}', { count: project.stocks.length + 1 }));
    commit({ ...project, stocks: [...project.stocks, stock] }); setStockId(stock.id);
  }
  function deleteRegion(id: string) {
    commit({ ...project, regions: project.regions.filter(region => region.shape.id !== id) });
    if (selection === id) setSelection(undefined);
  }
  function separatePieces() {
    if (!selected || loose.length < 2 || project.regions.length + loose.length - 1 > 40) return;
    const { shape } = selected;
    const radians = -selected.grain * Math.PI / 180;
    const separated = loose.map((paths, index): Region => {
      const frame = bounds(paths);
      const size = clamp(Math.max(frame.w, frame.h), 8, 400);
      const x = clamp(frame.x + frame.w / 2, -positionLimit, positionLimit), y = clamp(frame.y + frame.h / 2, -positionLimit, positionLimit);
      const dx = x - shape.x, dy = y - shape.y;
      return {
        ...selected,
        stockX: clamp(selected.stockX + dx * Math.cos(radians) - dy * Math.sin(radians), -1000, 2000),
        stockY: clamp(selected.stockY + dx * Math.sin(radians) + dy * Math.cos(radians), -1000, 2000),
        shape: { ...shapeLayer('svg'), x, y, size, paths,
          svgViewBox: { x: x - size / 2, y: y - size / 2, w: size, h: size },
          name: `${shape.name.slice(0, 70)} ${index + 1}` },
      };
    });
    commit({ ...project, regions: project.regions.flatMap(region => region === selected ? separated : [region]) });
    setSelection(separated[0].shape.id);
  }
  function reorder(delta: number) {
    if (!selected) return;
    const regions = [...project.regions], index = regions.indexOf(selected);
    if (!regions[index + delta]) return;
    [regions[index], regions[index + delta]] = [regions[index + delta], regions[index]];
    commit({ ...project, regions });
  }
  async function finishSaving() {
    if (loaded) {
      let copy: typeof working.current;
      do {
        copy = working.current;
        if (!await saveLocal(copy.project, copy.profiles)) return false;
      } while (copy.project !== working.current.project || copy.profiles !== working.current.profiles);
    }
    return true;
  }

  return <>
    {createPortal(<div className="project-toolbar" role="group" aria-label={t('Project controls')}>
      <div className="project-tools">
        {panelToken && <button className="suite-button primary" disabled={!loaded || !!draft} onClick={()=>{
          if (!window.opener || window.opener.closed) {setLinkStatus('Reopen this face from PanelCraft to connect the editor.');return;}
          applying.current=history.project;
          setLinkStatus('Applying design…');
          window.opener.postMessage({type:'panel-inlay-apply',token:panelToken,project:history.project},location.origin);
          window.setTimeout(()=>{if(applying.current===history.project)setLinkStatus('Reopen this face from PanelCraft to connect the editor.');},4000);
        }}>{t('Apply to PanelCraft')}</button>}
        {!panelToken && <ProjectButton icon="new" label={t('New project')} disabled={!loaded} onClick={() => setModal('new')}/>}
        <ProjectButton icon="open" label={t('Open project')} disabled={!loaded} onClick={() => openFile('project')}/>
        <ProjectButton icon="save" label={t('Save project')} disabled={!loaded} onClick={() => {
          downloadFile(JSON.stringify(history.project, null, 2), 'inlay-project.json', 'application/json');
          checkpoint.current = history.project;
        }}/>
        <ProjectButton icon="export" label={t('Export inlay')} disabled={!loaded} onClick={() => go('cut')}/>
      </div>
      <div className="project-tools">
        <ProjectButton icon="undo" label={t('Undo')} disabled={!history.undo.length} onClick={() => undo()}/>
        <ProjectButton icon="redo" label={t('Redo')} disabled={!history.redo.length} onClick={() => undo(true)}/>
      </div>
      <div className="project-tools project-exit"><ToolExit tool="InlayFit" label={t('Exit InlayFit')}
        needsConfirmation={() => history.project !== checkpoint.current} message="You have unsaved changes in this project." finishSaving={finishSaving}/></div>
    </div>, toolbar)}
    <input type="file" ref={fileInput} hidden onChange={event => void filesPicked(event)}/>
    <div className="inlay-workbench">
      {panelToken && (panelLabel || linkStatus) && <div className="panel-link-status" role="status">{panelLabel && panelLabel.name+' · '+t(panelLabel.side)}{linkStatus && '  '+t(linkStatus)}</div>}
      <WorkspaceTabs prefix="inlay" label={t('InlayFit workflow')} active={view} onSelect={go}
        tabs={views.map(([id, title]) => ({ id, label: t(title) }))}/>
      {!loaded ? <p className="inlay-opening" role="status">{t('Opening InlayFit…')}</p> : <div id="inlay-panel" role="tabpanel"
        aria-labelledby={`inlay-tab-${view}`} className={`inlay-layout inlay-layout--${view}`}>
        {view === 'fit' ? <FitTest project={project} stock={active.id === project.base.id ? project.stocks[0] : active}
          profiles={profiles} onStock={setStockId} onApply={applyProfile} onSave={profile => setProfiles(current => [profile, ...current.filter(item => item.name !== profile.name)].slice(0, 30))}/> :
          <>
            <aside className="inlay-sidebar" aria-label={t(view === 'design' ? 'Design controls' : view === 'stock' ? 'Stock controls' : 'Cut layout settings')}>
              {view === 'design' && <>
                <section>
                  <label className="field">{t('Project name')}<input value={project.name} maxLength={80}
                    onChange={event => commit({ ...project, name: event.currentTarget.value })}/></label>
                  <div className="inlay-section-heading"><h2>{t('Regions')}</h2>
                    <button type="button" className="suite-button primary" disabled={project.regions.length >= 40}
                      onClick={() => setModal('shapes')}>{t('Add shape')}</button></div>
                  <div className="inlay-list">
                    {[...project.regions].reverse().map(region => {
                      const stock = project.stocks.find(stock => stock.id === region.stockId)!;
                      return <div className="inlay-region-row" key={region.shape.id}><button type="button" aria-pressed={selection === region.shape.id}
                        onClick={() => chooseRegion(region.shape.id)}>
                        <i className="inlay-swatch" style={{ background: stock.color }}/><span>{region.shape.name}</span><small>{stock.name}</small>
                      </button><TrashButton label={t('Delete {name}', { name: region.shape.name })} onClick={() => deleteRegion(region.shape.id)}/></div>;
                    })}
                    {!project.regions.length && <p className="inlay-hint">{t('Add a shape or import artwork to start.')}</p>}
                  </div>
                </section>
                {selected && <section key={selected.shape.id} className="inlay-properties">
                  <div className="inlay-section-heading"><h2>{t('Region properties')}</h2>
                    <div className="inlay-inline">
                      <button type="button" className="suite-button square" aria-label={t('Raise region')} disabled={project.regions.at(-1) === selected} onClick={() => reorder(1)}>↑</button>
                      <button type="button" className="suite-button square" aria-label={t('Lower region')} disabled={project.regions[0] === selected} onClick={() => reorder(-1)}>↓</button>
                    </div>
                  </div>
                  <label className="field">{t('Name')}<input value={selected.shape.name} maxLength={80} onChange={event =>
                    updateRegion(selected.shape.id, { shape: { ...selected.shape, name: event.currentTarget.value } })}/></label>
                  <label className="field">{t('Insert stock')}<select value={selected.stockId} onChange={event => {
                    updateRegion(selected.shape.id, { stockId: event.currentTarget.value }); setStockId(event.currentTarget.value);
                  }}>{project.stocks.map(stock => <option key={stock.id} value={stock.id}>{stock.name}</option>)}</select></label>
                  <div className="inlay-form-row">
                    <Field title="Rotation (°)" value={selected.shape.rotation} min={-180} max={180}
                      set={rotation => updateRegion(selected.shape.id, { shape: { ...selected.shape, rotation } })}/>
                    <Field title="Grain angle (°)" value={selected.grain} min={-180} max={180}
                      set={grain => updateRegion(selected.shape.id, { grain })}/>
                  </div>
                  <div className="inlay-form-row">
                    <Field title="X (mm)" value={selected.shape.x} min={-positionLimit} max={positionLimit} step={.5}
                      set={x => updateRegion(selected.shape.id, { shape: { ...selected.shape, x } })}/>
                    <Field title="Y (mm)" value={selected.shape.y} min={-positionLimit} max={positionLimit} step={.5}
                      set={y => updateRegion(selected.shape.id, { shape: { ...selected.shape, y } })}/>
                  </div>
                  {loose.length > 1 && <button type="button" className="suite-button"
                    disabled={project.regions.length + loose.length - 1 > 40} onClick={separatePieces}>{t('Separate loose pieces')}</button>}
                  <Field title="Corner radius (mm)" value={selected.shape.cornerRadius ?? 0} min={0} max={1200} step={.1}
                    set={cornerRadius => updateRegion(selected.shape.id, { shape: { ...selected.shape, cornerRadius } })}/>
                  <ProceduralShapeFields layer={selected.shape} onChange={shape => updateRegion(selected.shape.id, { shape })}/>
                  <details className="shape-fill-options" key={selected.shape.id}><summary>{t('Fill pattern')}</summary>
                    <ShapeFillFields layer={selected.shape} inlays onChange={patch =>
                      updateRegion(selected.shape.id, { shape: { ...selected.shape, ...patch } })}/>
                  </details>
                </section>}
                <p className="inlay-hint" role="status">{t(status)}</p>
              </>}
              {view !== 'design' && <StockList project={project} active={active} onStock={setStockId} onNew={view === 'stock' ? stockActions : undefined}/>}
              {view === 'stock' && <section key={active.id}>
                <h2>{t('Stock properties')}</h2>
                <label className="field">{t('Name')}<input value={active.name} maxLength={80} onChange={event => updateStock(active.id, { name: event.currentTarget.value })}/></label>
                <div className="inlay-form-row">
                  {!(active === project.base && project.panelOutline) && <Field title="Width (mm)" value={active.width} min={10} max={active === project.base ? 400 : 1000} step={.1} set={width => updateStock(active.id, { width })}/>}
                  {!(active === project.base && project.panelOutline) && <Field title="Height (mm)" value={active.height} min={10} max={active === project.base ? 400 : 1000} step={.1} set={height => updateStock(active.id, { height })}/>}
                  <Field title="Thickness (mm)" value={active.thickness} min={.1} max={100} step={.1} set={thickness => updateStock(active.id, { thickness })}/>
                  <Field title="Measured kerf (mm)" value={active.kerf} min={0} max={2} step={.01} set={kerf => updateStock(active.id, { kerf })}/>
                </div>
                <div className="inlay-form-row">
                  <label className="field">{t('Finish')}<select value={active.finish} onChange={event => {
                    const finish = event.currentTarget.value as Finish;
                    updateStock(active.id, { finish, color: palette[finish] });
                  }}>{finishes.map(finish => <option key={finish} value={finish}>{t(label(finish))}</option>)}</select></label>
                  <label className="field">{t('Color')}<input type="color" value={active.color} onChange={event => updateStock(active.id, { color: event.currentTarget.value })}/></label>
                </div>
                <div className="inlay-inline">
                  <button type="button" className="suite-button" onClick={() => openFile('photo')}>{t(active.photo ? 'Replace stock photo' : 'Add stock photo')}</button>
                  {active.photo && <button type="button" className="suite-button" onClick={() => updateStock(active.id, { photo: undefined })}>{t('Remove photo')}</button>}
                </div>
                {active.id !== project.base.id && <>
                  <button type="button" className="suite-button" onClick={() => commit(arrange(project, active.id))}>{t('Arrange this stock')}</button>
                  {project.stocks.length > 1 && !project.regions.some(region => region.stockId === active.id) &&
                    <button type="button" className="suite-button" onClick={() => {
                      commit({ ...project, stocks: project.stocks.filter(stock => stock.id !== active.id) }); setStockId(undefined);
                    }}>{t('Remove unused stock')}</button>}
                </>}
              </section>}
              {view === 'stock' && selected?.stockId === active.id && <section>
                <h2>{selected.shape.name}</h2>
                <div className="inlay-form-row">
                  <Field title="Stock X (mm)" value={selected.stockX} min={-1000} max={2000} step={.1}
                    set={stockX => updateRegion(selected.shape.id, { stockX })}/>
                  <Field title="Stock Y (mm)" value={selected.stockY} min={-1000} max={2000} step={.1}
                    set={stockY => updateRegion(selected.shape.id, { stockY })}/>
                </div>
                <Field title="Grain angle (°)" value={selected.grain} min={-180} max={180}
                  set={grain => updateRegion(selected.shape.id, { grain })}/>
              </section>}
              {view === 'cut' && <section>
                <h2>{t('Fabrication')}</h2>
                <label className="field">{t('Receiving geometry')}<select value={project.mode} onChange={event =>
                  commit({ ...project, mode: event.currentTarget.value === 'cnc' ? 'cnc' : 'laser' })}>
                  <option value="laser">{t('Laser openings')}</option><option value="cnc">{t('CNC pockets')}</option>
                </select></label>
                <Field title="Clearance per edge (mm)" value={project.clearance} min={-.3} max={1} step={.01}
                  set={clearance => commit({ ...project, clearance })}/>
                {project.mode === 'cnc' && <>
                  <Field title="Pocket depth (mm)" value={project.depth} min={.1} max={50} step={.1} set={depth => commit({ ...project, depth })}/>
                  <p className="inlay-hint">{t('Set pocket depth and cutter compensation in CAM. Inserts use laser kerf.')}</p>
                </>}
                <label className="inlay-check"><input type="checkbox" checked={project.guide} onChange={event =>
                  commit({ ...project, guide: event.currentTarget.checked })}/>{t('Include grey stock outline as a guide')}</label>
                <button type="button" className="suite-button primary" disabled={!canExport} onClick={downloadJob}>{t('Download job (ZIP)')}</button>
                <button type="button" className="suite-button" disabled={!canExport || (active !== project.base && !geometry.parts.some(part => part.stock.id === active.id))} onClick={() => {
                  const filename = active.id === project.base.id ? project.mode === 'cnc' ? 'base-pockets.svg' : 'base-openings.svg' :
                    `insert-stock-${project.stocks.indexOf(active) + 1}.svg`;
                  const sheet = jobSheets(project, geometry).find(item => item.name === filename);
                  if (sheet) downloadFile(sheet.contents, sheet.name, 'image/svg+xml');
                }}>{t('Download selected SVG')}</button>
                {!geometry.parts.length && !project.panelOutline && <p className="inlay-hint">{t('Add artwork before exporting.')}</p>}
              </section>}
              {view === 'cut' && fabricationNotes(project, geometry).map(note => <p key={note} className="inlay-hint">{t(note)}</p>)}
              {view !== 'design' && !!geometry.issues.length && <ul className="inlay-warnings" aria-label={t('Layout issues')}>
                {geometry.issues.slice(0, 8).map((issue, index) => <li key={index}>{t(issue.message, issue.name ? { name: issue.name } : undefined)}</li>)}
              </ul>}
              {message && <p role="status" className="inlay-warnings">{t(message)}</p>}
            </aside>
            <BoardView key={`${view}:${view === 'design' ? project.base.id : active.id}`} project={project} geometry={geometry}
              stock={active} mode={view} selected={selected?.shape.id} onSelect={chooseRegion} onPlace={place} onFinish={finishPlacement}/>
          </>}
      </div>}
    </div>

    {modal === 'shapes' && <Suspense><ShapePicker t={t} slots={40 - project.regions.length} output="inlays"
      maxImportSize={Math.max(8, Math.min(project.base.width, project.base.height) * .8)}
      colors={{ base: project.base.color, insert: (project.stocks.find(stock => stock.id === selected?.stockId) ??
        project.stocks.find(stock => stock.id === active.id) ?? project.stocks[0]).color }}
      shapeSize={Math.max(8, Math.round(Math.min(project.base.width, project.base.height) * .35))}
      onClose={() => setModal(undefined)} onArtwork={addArtwork} onModel={(_selection, artwork) => addArtwork(artwork)}
      onShape={layer => {
        const offset = Math.min(project.regions.length * 3, 18);
        append([{ ...layer, x: project.base.width / 2 + offset, y: project.base.height / 2 }]);
        setModal(undefined);
      }}/></Suspense>}
    {photo && <StockPhotoDialog file={photo.file} stock={photo.stock} fixedSize={!!project.panelOutline && photo.stock.id===project.base.id} max={photo.stock.id === project.base.id ? 400 : 1000}
      onClose={() => setPhoto(undefined)} onUse={patch => { updateStock(photo.stock.id, patch); setPhoto(undefined); }}/>}
    {modal === 'new' && <dialog className="suite-dialog inlay-confirm" ref={confirmation}
      aria-labelledby="inlay-confirm-title" onCancel={() => setModal(undefined)}>
      <h2 id="inlay-confirm-title">{t('New inlay project')}</h2>
      <p>{t('Start with an empty board or reopen the sample design.')}</p>
      <div className="inlay-inline">
        <button type="button" className="suite-button" onClick={() => setModal(undefined)}>{t('Cancel')}</button>
        {[false, true].map(example => <button type="button" key={String(example)} className="suite-button"
          onClick={() => { commit(example ? arrange(newProject(true)) : newProject()); setSelection(undefined); setStockId(undefined); setModal(undefined); go('design'); }}>
          {t(example ? 'Open sample design' : 'Start empty')}</button>)}
      </div>
    </dialog>}
  </>;
}
