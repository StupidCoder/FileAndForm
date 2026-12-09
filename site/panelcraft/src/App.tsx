import {JoinParts} from './JoinParts';
import {resizeAssemblyHeight} from './walls';
import {panelBends, combineBends} from './bends';
import {defaultStock, stockAllowance, withStockFit, type Stock} from './stockFits';
import {MaterialTests} from './MaterialTests';
import {BendEditor} from './BendEditor';
import {SidebarSection} from './SidebarSection';
import {JointEditor} from './JointEditor';
import type {AssemblyEdit} from './assemblyResize';
import {pageSvg, sheetFilename, hasScores, type CutLayout} from './cutPages';
import {zipFiles} from '../../slicestack/src/export/zip';
import {downloadFile} from '../../slicestack/src/export/download';
import {useInlayEditor} from './useInlayEditor';
import type {PanelSide} from './panelInlays';
import {faceDirections, outwardFace} from './veneerFaces';
import {SplitEditor} from './SplitEditor';
import {copyPart, detachProfile} from './profiles';
import {includeMembers, deletionBlock, deletePart, moveScenePart, type TreeDestination} from './sceneParts';
import {editableShapes} from './panelDesign';
import {lazy, Suspense, useEffect, useMemo, useReducer, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {
  boolean,
  bounds,
  rect,
  components,
  filledShapeOutline,
  pathData,
  clipLines,
} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {artworkShape} from '../../shared/artwork-shape';
import type {TracedArtwork} from '../../shared/TraceDialog';
import {ProjectButton} from '../../shared/ProjectButton';
import {ToolExit} from '../../shared/ToolExit';
import {WorkspaceTabs} from '../../shared/WorkspaceTabs';
import {NumberField} from '../../shared/NumberField';
import {useSvgView} from '../../shared/useSvgView';
import {useLanguage} from '../../shared/locale';
import {
  compile,
  outline,
  makeAssembly,
  groupMounted,
  makeLayeredPanel,
  appendPanelLayer,
  memberAtScope,
  cabinetBase,
  cutSheets,
  descendants,
  emptyScene,
  exportSvg,
  finishes,
  makePart,
  positionParent,
  makePlaceholder,
  makeShelf,
  isPlaceholder,
  oppositeWalls,
  retainingRing,
  readProject,
  maxProjectSize,
  type Part,
  type Project,
  type Scene,
} from './model';
import {Views} from './Views';
import {PartsTree} from './PartsTree';
import {t} from './i18n';
import {PlaceholderEditor} from './PlaceholderEditor';
import {PanelDesigner} from './PanelDesigner';
import {LayerEditor} from './LayerEditor';

import type {Face, ScoreLines} from './scoring';
import {ScrewMountEditor} from './ScrewMountEditor';

const ShapePicker = lazy(() => import('../../shared/ShapePicker'));
const storageKey = 'fileandform.panelcraft.v1';
type Step = 'Design' | 'Construction' | 'Cut layout';
function recover() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return readProject(saved);
  } catch {
    /* usable starter if recovery is unavailable */
  }
  return emptyScene();
}
function initialSelection(project: Project) {
  return (
    (
      project.parts.find((p) => p.stack && !p.owner) ??
      project.parts.find((p) => p.kind === 'assembly' && !p.owner) ??
      project.parts.find((p) => p.kind === 'shelf') ??
      project.parts[1] ??
      project.parts[0]
    )?.id ?? ''
  );
}
function download(name: string, content: string, mime: string) {
  const href = URL.createObjectURL(new Blob([content], {type: mime})),
    a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
function ScoreOverlay({lines}: {lines: ScoreLines[]}) {
  return (
    <g fill="none" stroke="var(--score-ink)" strokeWidth="1.25" pointerEvents="none">
      {lines.map((line) => (
        <path key={line.source} d={pathData(line.paths, false)} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  );
}
function Drawing({
  model,
  id,
  cutLayout,
  pageIndex,
  setPage,
  select,
  face,
  setFace,
  preview,
  overlay,
  extent = [],
}: {
  model: Scene;
  id: string;
  cutLayout?: CutLayout;
  pageIndex: number;
  setPage: (index: number) => void;
  select: (id: string, section?: string) => void;
  face: Face;
  setFace: (f: Face) => void;
  preview?: {material: Paths; scores: ScoreLines[]};
  overlay?: (zoom: number) => ReactNode;
  extent?: Paths;
}) {
  const nav = useSvgView();
  const layout = !!cutLayout;
  const page = cutLayout?.sheets[pageIndex];
  function showPage(index: number) {
    setPage(index);
    nav.fit();
  }
  const part = model.byId.get(id)!;
  const outlines = preview
    ? [preview.material]
    : model.solids.filter((s) => s.part.id === id).map((s) => s.paths);
  const b = layout
    ? {x: 0, y: 0, w: cutLayout.width, h: cutLayout.height}
    : bounds(preview ? extent : [...outlines.flat(), ...extent]);
  const w = Math.max(b.w, 5) * (preview ? 1.32 : 1.12),
    h = Math.max(b.h, 5) * (preview ? 1.32 : 1.12),
    c = nav.camera;
  return (
    <div className="scene-views">
      <div className="scene-tools">
        {layout && page ? (
          <div className="stock-page-picker">
            <button
              type="button"
              aria-label={t('Previous page')}
              title={t('Previous page')}
              disabled={pageIndex === 0}
              onClick={() => showPage(pageIndex - 1)}
            >
              ←
            </button>
            <select
              aria-label={t('Stock page')}
              value={pageIndex}
              onChange={(e) => showPage(Number(e.target.value))}
            >
              {cutLayout.sheets.map((sheet, i) => (
                <option key={i} value={i}>
                  {t('Page {page} of {total}', {page: i + 1, total: cutLayout.sheets.length})} ·{' '}
                  {t(sheet.stock.split(' · ')[0])} · {sheet.stock.split(' · ')[1]}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={t('Next page')}
              title={t('Next page')}
              disabled={pageIndex === cutLayout.sheets.length - 1}
              onClick={() => showPage(pageIndex + 1)}
            >
              →
            </button>
          </div>
        ) : (
          <strong>{layout ? t('Cut layout') : t(part.part.name)}</strong>
        )}
        {(layout || !isPlaceholder(part.part)) && (
          <select
            aria-label={t('Preview face')}
            value={face}
            onChange={(e) => setFace(Number(e.target.value) as Face)}
          >
            <option value={1}>{t('Front face')}</option>
            <option value={-1}>{t('Back face')}</option>
          </select>
        )}
        <button onClick={nav.fit}>{t('Fit')}</button>
        <button aria-label={t('Zoom out')} onClick={() => nav.move(0.8)}>
          −
        </button>
        <button aria-label={t('Zoom in')} onClick={() => nav.move(1.25)}>
          +
        </button>
      </div>
      <svg
        className="flat-preview"
        aria-label={t(layout ? 'Cut layout' : 'Part outline')}
        {...nav.svgProps}
        viewBox={[b.x + (b.w - w) / 2 + c.x * w, b.y + (b.h - h) / 2 + c.y * h, w / c.zoom, h / c.zoom].join(
          ' '
        )}
      >
        {layout ? (
          <g>
            <rect
              width={cutLayout.width}
              height={cutLayout.height}
              fill="var(--surface)"
              stroke="var(--frame)"
              vectorEffect="non-scaling-stroke"
            />
            {page?.items.map((item) => (
              <g
                key={JSON.stringify([item.id, item.section])}
                transform={face === -1 ? `translate(${cutLayout.width} 0) scale(-1 1)` : undefined}
              >
                <path
                  d={pathData(item.paths)}
                  onClick={() => select(item.id, item.section)}
                  fill="transparent"
                  stroke="var(--cut)"
                  strokeWidth="1.25"
                  fillRule="evenodd"
                  vectorEffect="non-scaling-stroke"
                >
                  <title>{t(item.name)}</title>
                </path>
                {item.section && (
                  <text
                    x={bounds(item.paths).x}
                    y={bounds(item.paths).y - 1}
                    fontSize={3}
                    fill="currentColor"
                    pointerEvents="none"
                    transform={
                      face === -1 ? `translate(${2 * bounds(item.paths).x} 0) scale(-1 1)` : undefined
                    }
                  >
                    {item.section}
                  </text>
                )}
                {!!item.kerfs.length && (
                  <path
                    d={pathData(item.kerfs, false)}
                    fill="none"
                    stroke="var(--cut)"
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                )}
                <ScoreOverlay lines={item.scores.filter((s) => s.face === face)} />
              </g>
            ))}
          </g>
        ) : (
          <g
            transform={
              face === -1 && !isPlaceholder(part.part)
                ? `translate(${2 * b.x + b.w} 0) scale(-1 1)`
                : undefined
            }
          >
            {outlines.map((paths, i) => (
              <path
                key={i}
                d={pathData(paths)}
                fill={isPlaceholder(part.part) ? '#688899' : finishes[part.part.stock]}
                stroke="#6b5034"
                strokeWidth="1.2"
                fillRule="evenodd"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <ScoreOverlay lines={(preview?.scores ?? part.scores).filter((s) => s.face === face)} />
            {overlay?.(nav.camera.zoom)}
            {part.part.screwMount?.centers.map(({x, y}, i) => (
              <text
                key={i}
                x={x}
                y={y + (y <= 0 ? 1 : -1) * (part.part.screwMount!.bore / 2 + 2.5)}
                fontSize={Math.min(3, part.part.width / 12)}
                dominantBaseline="central"
                textAnchor="middle"
                fill="currentColor"
              >
                {i + 1}
              </text>
            ))}
          </g>
        )}
      </svg>
    </div>
  );
}
export default function App({toolbar}: {toolbar: HTMLElement}) {
  useLanguage();
  const [project, setProject] = useState(recover),
    [selected, setSelected] = useState(initialSelection(project));
  const [step, setStep] = useState<Step>('Construction'),
    [picking, setPicking] = useState<'add' | 'glue' | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const hiddenMembers = useMemo(() => includeMembers(project.parts, hidden), [project.parts, hidden]);
  const [showInlays, setShowInlays] = useState(() => {
    try {
      return localStorage.getItem('panelcraft.showInlays') !== 'false';
    } catch {
      return true;
    }
  });
  function toggleInlays(value: boolean) {
    setShowInlays(value);
    try {
      localStorage.setItem('panelcraft.showInlays', String(value));
    } catch {
      /* Optional display preference. */
    }
  }
  const [faceCue, setFaceCue] = useState<{id:string;side:PanelSide} | null>(null);
  const [translucent, setTranslucent] = useState(false);
  function toggleVisibility(id: string) {
    setHidden((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const [previewFace, setPreviewFace] = useState<Face>(1);
  const [showTests, setShowTests] = useState(false);
  const [activeCurve, setActiveCurve] = useState({id: '', index: 0});
  const [bending, setBending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinTarget, setJoinTarget] = useState<string>();
  const [jointEditor, setJointEditor] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [requestedPage, setPage] = useState(0);
  const [cutSelection, setCutSelection] = useState({id: '', section: ''});
  const [designId, setDesignId] = useState('');
  const [editingPlaceholder, setEditingPlaceholder] = useState<string | null>(null);
  const [editingScope, setScope] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false),
    [revision, setRevision] = useState(0),
    [message, setMessage] = useState('');
  const distanceField = useRef<HTMLDivElement>(null);
  const assemblyDialog = useRef<HTMLDialogElement>(null);
  const [assemblyName, setAssemblyName] = useState('');
  const newDialog = useRef<HTMLDialogElement>(null),
    file = useRef<HTMLInputElement>(null);
  const [, refreshHistory] = useReducer((n: number) => n + 1, 0);
  const undo = useRef<Project[]>([]),
    redo = useRef<Project[]>([]),
    dragStart = useRef<Project | null>(null);
  const [dirty, setDirty] = useState(() => {
    try {
      return localStorage.getItem(storageKey + '.dirty') === '1';
    } catch {
      return false;
    }
  });
  const checkpoint = useRef(dirty ? '' : JSON.stringify(project));
  const live = useRef(project);
  live.current = project;
  const model = useMemo(() => compile(project), [project]),
    base = cabinetBase(project.parts);
  const scope =
    step !== 'Cut layout' && model.byId.get(editingScope ?? '')?.part.kind === 'assembly'
      ? editingScope
      : null;
  const layout = useMemo(() => (step === 'Cut layout' ? cutSheets(model) : undefined), [model, step]);
  const pageIndex = Math.min(requestedPage, Math.max(0, (layout?.sheets.length ?? 0) - 1));
  const stockPage = layout?.sheets[pageIndex];
  function locatePiece(id: string, section?: string) {
    const index = layout?.sheets.findIndex((s) =>
      s.items.some((item) => item.id === id && (section === undefined || section === item.section))
    );
    if (index !== undefined && index >= 0) setPage(index);
  }
  const visible = project.parts.filter((q) => step === 'Cut layout' || q.owner === scope);
  const visiblePart =
    visible.find((q) => q.id === selected) ?? visible[0] ?? model.byId.get(scope ?? '')?.part;
  const panels = project.parts.filter((q) => q.kind === 'panel' || q.kind === 'shelf');
  const panel = step === 'Design' ? (panels.find((q) => q.id === designId) ?? base) : visiblePart;
  const profileSource = model.byId.get(panel?.profileSource ?? '')?.part;
  const selectedPiece = model.byId.get(
    (step === 'Design' ? profileSource?.id : undefined) ?? panel?.id ?? ''
  );
  const panelCurves = panelBends(selectedPiece?.part.bend);
  const curveIndex = activeCurve.id === selectedPiece?.part.id ? Math.min(activeCurve.index, Math.max(0, panelCurves.length - 1)) : 0;
  const outward = useMemo(() => selectedPiece && outwardFace(selectedPiece, model), [model,selectedPiece]);
  const buttonSupport = selectedPiece?.part.kind === 'cylinder' ? model.supportFor(selectedPiece.part) : undefined;
  const buttonOutside = useMemo(() => buttonSupport && outwardFace(buttonSupport, model), [buttonSupport, model]);
  const designBase = useMemo(() => {
    if (step !== 'Design' || !selectedPiece) return [];
    const {part, span} = selectedPiece;
    return outline(part, span);
  }, [selectedPiece, step]);
  const designShapes = useMemo(
    () => (step === 'Design' && selectedPiece ? editableShapes(selectedPiece.part, designBase) : []),
    [selectedPiece, designBase, step]
  );
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(project));
      localStorage.setItem(storageKey + '.dirty', dirty ? '1' : '0');
    } catch {
      setMessage('Browser storage is full. Save a project file to keep these edits.');
    }
  }, [project, dirty]);
  function apply(next: Project) {
    live.current = next;
    setProject(next);
    setDirty(JSON.stringify(next) !== checkpoint.current);
  }
  function remember(before: Project) {
    undo.current = [...undo.current.slice(-39), before];
    redo.current = [];
  }
  function change(next: Project) {
    remember(live.current);
    apply(next);
    setMessage('');
  }
  function applyStockFit(stock: Stock, value: number) {
    const next = withStockFit(project, stock, value);
    if (next !== project) change(next);
  }
  const inlayEditor = useInlayEditor(live, change, setMessage);
  const actions = {
    selected: selectedPiece?.part.id ?? '',
    scope,
    placing,
    onSelect: select,
    joinTarget,
    onSelectJoinTarget: selectJoinTarget,
    onOpenAssembly: enterAssembly,
    onPlace: (placement: {parent: string; u: number; v: number; face: 1 | -1}) => {
      if (isPlaceholder(model.byId.get(placement.parent)!.part)) {
        setMessage('Choose a fabricated panel.');
        return;
      }
      if (!canMount(model.byId.get(placement.parent)!.part)) {
        setMessage('Choose a support outside this branch.');
        return;
      }
      edit({
        ...placement,
        freePlane: undefined,
        u: Math.round(placement.u * 10) / 10,
        v: Math.round(placement.v * 10) / 10,
      });
      setPlacing(false);
    },
    onTransform: (id: string, fields: AssemblyEdit, gesture: boolean) => {
      const before = live.current;
      const part = before.parts.find((q) => q.id === id);
      if (!part) return;
      const updated = {...part, ...fields};
      if (
        updated.u === part.u &&
        updated.v === part.v &&
        updated.angle === part.angle &&
        updated.clearance === part.clearance &&
        updated.protrusion === part.protrusion &&
        updated.width === part.width &&
        updated.height === part.height &&
        updated.bend === part.bend && updated.bendPlacement === part.bendPlacement && updated.stockOffset === part.stockOffset
      )
        return;
      const resizingBase = part.kind === 'panel' && !part.parent;
      const parts = before.parts.map((q) => {
        if (q === part) return updated;
        // Resizing the ground panel shifts its origin. Keep its mounted parts
        // in place as the stock grows around them.
        if (resizingBase && positionParent(q) === id)
          return {...q, u: q.u + (part.u - updated.u), v: q.v + (part.v - updated.v)};
        return q;
      });
      if (resizingBase && parts.some((q) => Math.abs(q.u) > 600 || Math.abs(q.v) > 600)) return;
      const next = {...before, parts};
      if (gesture) {
        dragStart.current ??= before;
        apply(next);
      } else change(next);
    },
    onFinish: (commit: boolean) => {
      if (!dragStart.current) return;
      const before = dragStart.current;
      dragStart.current = null;
      if (commit) {
        remember(before);
        refreshHistory();
      } else apply(before);
    },
  };
  const undoButton = undo.current.length > 0,
    redoButton = redo.current.length > 0;
  const sceneViews = (
    <Views
      focusDistance={() => {
        const input = distanceField.current?.querySelector('input');
        const section = input?.closest('details');
        if (section) section.open = true;
        input?.focus();
        input?.select();
      }}
      project={project}
      onWalls={(next, id) => {
        change(next);
        select(id);
      }}
      onHeight={(ids, value, gesture) => {
        const before = live.current;
        const next = resizeAssemblyHeight(gesture ? dragStart.current ?? before : before, ids, value);
        if (gesture) {
          dragStart.current ??= before;
          apply(next);
        } else change(next);
      }}
      curveIndex={curveIndex}
      onCurveIndex={(index) => setActiveCurve({id: actions.selected, index})}
      model={model}
      actions={actions}
      revision={revision}
      hidden={hiddenMembers}
      previewSide={faceCue?.id === selectedPiece?.part.id ? faceCue?.side : undefined}
      showInlays={showInlays}
      onShowInlays={toggleInlays}
      translucent={translucent}
      onTranslucent={setTranslucent}
    />
  );
  const projectControls = (
    <>
      {createPortal(
        <div className="project-toolbar">
          <div className="project-tools">
            <ProjectButton
              icon="new"
              label={t('New project')}
              onClick={() => (dirty ? newDialog.current?.showModal() : load(emptyScene()))}
            />
            <ProjectButton icon="open" label={t('Open project')} onClick={() => file.current?.click()} />
            <ProjectButton
              icon="save"
              label={t('Save project')}
              onClick={() => {
                const s = JSON.stringify(project);
                download('scene.panelcraft.json', s, 'application/json');
                checkpoint.current = s;
                setDirty(false);
              }}
            />
            <ProjectButton
              disabled={!base}
              icon="export"
              label={t('Cut layout')}
              onClick={() => switchStep('Cut layout')}
            />
          </div>
          <div className="project-tools">
            <ProjectButton icon="caliper" label={t('Material tests')} onClick={() => setShowTests(true)} />
            <ProjectButton
              icon="undo"
              label={t('Undo')}
              disabled={!undoButton}
              onClick={() => travel(true)}
            />
            <ProjectButton
              icon="redo"
              label={t('Redo')}
              disabled={!redoButton}
              onClick={() => travel(false)}
            />
          </div>
          <ToolExit
            tool="PanelCraft"
            label={t('Exit PanelCraft')}
            needsConfirmation={() => dirty}
            message="You have unsaved changes in this project."
          />
        </div>,
        toolbar
      )}
      <input
        type="file"
        ref={file}
        hidden
        accept=".json"
        onChange={async (e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!f) return;
          try {
            if (f.size > maxProjectSize * 4) throw Error();
            load(readProject(await f.text()));
          } catch {
            setMessage('Invalid scene file.');
          }
        }}
      />
      <dialog
        ref={newDialog}
        className="suite-dialog tool-exit-dialog"
        aria-labelledby="new-scene-title"
        aria-describedby="new-scene-description"
      >
        <h2 id="new-scene-title">{t('Start a new scene?')}</h2>
        <p id="new-scene-description">{t('You have unsaved changes in this project.')}</p>
        <div className="tool-exit-actions">
          <button
            type="button"
            className="suite-button tool-exit-stay"
            autoFocus
            onClick={() => newDialog.current?.close()}
          >
            {t('Keep editing')}
          </button>
          <button
            type="button"
            className="suite-button"
            onClick={() => {
              newDialog.current?.close();
              load(emptyScene());
            }}
          >
            {t('Start new scene')}
          </button>
        </div>
      </dialog>
      {picking && (
        <Suspense>
          <ShapePicker
            t={t}
            output="inlays"
            slots={60 - project.parts.length}
            onClose={() => setPicking(null)}
            onShape={(s) => accept([{name: s.name, paths: filledShapeOutline(s)}])}
            onArtwork={addArtwork}
            onModel={(_, art) => addArtwork(art)}
          />
        </Suspense>
      )}
      {showTests && <MaterialTests project={project}
        initial={panels.find(part=>part.id===selectedPiece?.part.id) ?? panels[0] ?? project.stockFits?.[0] ?? project.bendTrials?.[0] ?? defaultStock}
        initialBend={panelCurves[curveIndex]} update={change} close={()=>setShowTests(false)}/>}
      <WorkspaceTabs
        prefix="panelcraft"
        active={base ? step : 'Construction'}
        label={t('PanelCraft workflow')}
        onSelect={switchStep}
        tabs={(['Construction', 'Design', 'Cut layout'] as const).map((id) => ({
          id,
          label: t(id),
          disabled: !base && id !== 'Construction',
        }))}
      />
    </>
  );
  if (!base || !visiblePart || !panel || !selectedPiece) {
    return (
      <div className="scene-workbench">
        {projectControls}
        <div
          className="scene-layout"
          id="panelcraft-panel"
          role="tabpanel"
          aria-labelledby="panelcraft-tab-Construction"
        >
          <aside className="scene-sidebar">
            <SidebarSection title="Scene parts">
              <p>{t('Choose the first shape to use as your base panel.')}</p>
              <button onClick={() => setPicking('add')}>{t('Add base shape…')}</button>
              {message && <p role="status">{t(message)}</p>}
            </SidebarSection>
          </aside>
          {sceneViews}
        </div>
      </div>
    );
  }
  const root = base,
    scenePart = visiblePart,
    selectedPanel = panel,
    piece = selectedPiece,
    p = piece.part;
  const assembly = p.kind === 'assembly',
    emptyScope = visible.length === 0;
  const children = descendants(project.parts, p.id);
  function edit(changes: Partial<Part>) {
    if (changes.thickness !== undefined && p.protrusion !== undefined && changes.thickness < p.protrusion)
      changes = {...changes, protrusion: changes.thickness};
    if (
      p.bend && panelBends(p.bend).some((b) => b.testedRadius) &&
      ((changes.thickness !== undefined && changes.thickness !== p.thickness) ||
        (changes.stock !== undefined && changes.stock !== p.stock))
    ) {
      changes = {...changes, bend: combineBends(panelBends(p.bend).map((b) => ({...b, testedRadius: undefined})))};
    }
    change({...project, parts: project.parts.map((q) => (q.id === p.id ? {...q, ...changes} : q))});
  }
  function travel(back: boolean) {
    const from = back ? undo : redo,
      to = back ? redo : undo,
      next = from.current.pop();
    if (next) {
      to.current.push(project);
      const previous = project.parts.find((part) => part.id === selected);
      const restored = next.parts.find((part) => part.id === selected);
      if (step === 'Construction' && restored && previous?.owner === scope && restored.owner !== scope) {
        setScope(restored.owner);
      }
      apply(next);
      setPlacing(false);
      setMessage('');
    }
  }
  function load(next: Project) {
    setJoinTarget(undefined);
    setJoining(false);
    setFaceCue(null);
    inlayEditor.reset();
    const saved = JSON.stringify(next);
    if (JSON.stringify(project) !== saved) remember(project);
    setHidden(new Set());
    checkpoint.current = saved;
    apply(next);
    setEditingPlaceholder(null);
    setPicking(null);
    setJointEditor(false);
    setBending(false);
    setShowTests(false);
    setSplitting(false);
    setPreviewFace(1);
    setPage(0);
    setDesignId('');
    setScope(null);
    setSelected(initialSelection(next));
    setPlacing(false);
    setStep('Construction');
    setRevision((n) => n + 1);
    setMessage('');
  }
  function switchStep(s: Step, panel?: string) {
    setJoinTarget(undefined);
    if (!base) return;
    if (s === 'Cut layout' && step !== s) {
      const current = step === 'Design' ? selectedPanel : scenePart;
      const target = isPlaceholder(current) ? model.supportFor(current)?.part : current;
      const sheets = cutSheets(model).sheets;
      const index = sheets.findIndex((sheet) => sheet.items.some((item) => item.id === target?.id));
      setPage(Math.max(0, index));
      if (step === 'Design') select(current.id);
    }
    if (s === 'Design' && (step !== 'Design' || panel)) {
      const owned = panels.find((q) => q.owner === scenePart.id);
      const support = model.supportFor(scenePart)?.part;
      setDesignId(
        panel ?? (panels.includes(scenePart) ? scenePart.id : (owned?.id ?? support?.id ?? root.id))
      );
    }
    setEditingPlaceholder(null);
    setStep(s);
    setPlacing(false);
  }
  function selectJoinTarget(id: string) {
    if (step === 'Construction' && selectedPiece && !isPlaceholder(selectedPiece.part) &&
      !isPlaceholder(model.byId.get(id)!.part)) {
      setJoinTarget(previous => id === selectedPiece.part.id || id === previous ? undefined : id);
    }
  }
  function select(id: string) {
    setJoinTarget(undefined);
    setFaceCue(null);
    setSelected(id);
    setPlacing(false);
  }
  function openScope(id: string | null, preferred?: string) {
    setEditingPlaceholder(null);
    setScope(id);
    select(preferred ?? project.parts.find((q) => q.owner === id)?.id ?? id ?? root.id);
    setRevision((n) => n + 1);
  }
  function enterAssembly(id: string) {
    if (step === 'Cut layout') switchStep('Construction');
    const part = model.byId.get(id)!.part;
    if (isPlaceholder(part)) {
      openScope(part.owner, id);
      setEditingPlaceholder(id);
    } else openScope(id);
  }
  function removeScenePart(part: Part) {
    const next = deletePart(project, part);
    if (next === project) return;
    change(next);
    if (!next.parts.some((q) => q.id === p.id) || (scope && !next.parts.some((q) => q.id === scope))) {
      openScope(part.owner, part.parent ?? part.owner ?? root.id);
    }
  }
  function moveTreePart(id: string, destination: TreeDestination) {
    const next = moveScenePart(project, id, destination);
    if (next === project) return;
    change(next);
    if (step === 'Cut layout') {
      const index = cutSheets(compile(next)).sheets.findIndex((sheet) => sheet.items.some((item) => item.id === id));
      if (index >= 0) setPage(index);
      setCutSelection({id, section: ''});
    } else setScope(destination.owner);
    select(id);
  }
  function selectTreePart(part: Part) {
    if (step === 'Cut layout') {
      locatePiece(part.id);
      setCutSelection({id: part.id, section: ''});
    }
    if (step === 'Cut layout' || part.owner === scope) select(part.id);
    else openScope(part.owner, part.id);
  }
  function newStack(convert: boolean) {
    const support = !assembly && !isPlaceholder(p) ? p.id : (scope ?? root.id);
    const backing = convert ? p : makePart(t('Back plate'), [rect(0, 0, 1, 1)], 96, 70, support);
    if (!convert) {
      backing.owner = scope;
      backing.flat = true;
      const host = model.byId.get(support)!.part;
      if (host.kind !== 'assembly') {
        backing.v = centerV(support);
        backing.stock = host.stock;
        backing.thickness = host.thickness;
      }
    }
    const height = convert && piece.span ? piece.span : backing.height;
    const initial = convert ? project : {...project, parts: [...project.parts, backing]};
    const grouped = makeLayeredPanel(
      initial,
      backing,
      height,
      convert ? t(p.name) + ' · ' + t('Layered panel') : t('Layered panel')
    );
    const next = appendPanelLayer(grouped.project, grouped.assembly, backing.width, height, t('Panel layer'));
    change(next.project);
    openScope(grouped.assembly.id, next.part.id);
  }
  function newAssembly() {
    const name = assemblyName.trim();
    if (!name || project.parts.length >= 60) return;
    const group = makeAssembly(name, scope);
    assemblyDialog.current?.close();
    change({...project, parts: [...project.parts, group]});
    openScope(group.id, group.id);
  }
  const placeholder = isPlaceholder(p);
  const split = model.splits.get(p.id);
  const cutPiece =
    split?.leaves.find((leaf) => cutSelection.id === p.id && leaf.id === cutSelection.section) ??
    split?.leaves[0];
  function exportPiece(pass: 'front' | 'back') {
    if (!cutPiece) return;
    const filename = p.name.replace(/[^\p{L}\p{N}._-]+/gu, '-');
    download(
      filename + '-' + cutPiece.id + (pass === 'back' ? '-back-scores' : '') + '.svg',
      exportSvg(model, pass, {id: p.id, section: cutPiece.id}),
      'image/svg+xml'
    );
  }
  const layerStack = p.stack ? p : p.layer ? model.byId.get(p.owner!)!.part : undefined;

  const mount = p.parent ? model.byId.get(p.parent)! : undefined;
  const firstWall =
    p.kind === 'shelf' && mount ? {...mount, part: model.supportFor(p)?.part ?? mount.part} : piece;
  const walls =
    step === 'Construction' && !placeholder
      ? oppositeWalls(model, firstWall, p.kind === 'shelf' ? children : new Set())
      : [];
  function canMount(target: Part) {
    if (isPlaceholder(target) || children.has(target.id)) return false;
    if (target.kind === 'assembly' ? assembly || target.id !== scope : target.owner !== scope) return false;
    const branch = project.parts.filter((q) => q.kind === 'shelf' && q.opposite && children.has(q.opposite));
    return branch.every((q) => !descendants(project.parts, q.id).has(target.id));
  }
  function centerV(id: string) {
    const support = model.byId.get(id)!;
    return support.part.kind !== 'assembly' && !support.part.flat && support.part.parent
      ? -(support.span ?? support.part.height) / 2
      : 0;
  }
  function addMounted(q: Part) {
    q.owner = scope;
    q.v = centerV(q.parent!);
    if (!isPlaceholder(q)) q.stock = p.stock;
    change({...project, parts: [...project.parts, q]});
    select(q.id);
  }
  function addArtwork(art: TracedArtwork) {
    accept(
      art.regions.map((region) => ({name: region.name, paths: filledShapeOutline(artworkShape(art, region))}))
    );
  }
  function accept(input: {name: string; paths: Paths}[]) {
    setPicking(null);
    // A compound first shape is one base. Keep its contours, holes and relative positions.
    const designs = base
      ? input.flatMap((item) => components(item.paths).map((paths) => ({name: item.name, paths})))
      : [
          {
            name: input[0]?.name ?? '',
            paths: input.reduce<Paths>((result, item) => boolean(result, item.paths), []),
          },
        ];
    if (!designs.length || designs.some((d) => !d.paths.length || d.paths.flat().length > 20000)) {
      setMessage('Choose a simpler closed outline.');
      return;
    }
    if (designs.length + project.parts.length > 60) {
      setMessage('A scene can contain up to 60 parts.');
      return;
    }
    const added = designs.map(({name, paths}, i) => {
      const b = bounds(paths),
        q = makePart(
          name.slice(0, 100),
          paths,
          Math.max(1, Math.min(600, b.w)),
          Math.max(1, Math.min(600, b.h)),
          !base ? null : picking === 'glue' ? p.id : (scope ?? base.id)
        );
      q.owner = scope;
      if (base && picking === 'glue') {
        q.flat = true;
        q.glue = 'outline';
        q.stock = p.stock;
        q.thickness = p.thickness;
        q.v = centerV(p.id);
      } else if (base && scope && emptyScope) q.flat = true;
      q.u = Math.min(300, i * 15);
      return q;
    });
    change({...project, parts: [...project.parts, ...added]});
    if (!base) {
      setStep('Construction');
      setRevision((n) => n + 1);
    }
    select(added[0].id);
  }
  function duplicate(linked = false) {
    const name = linked ? t('{name} clone', {name: t(p.name)}) : t(p.name) + ' ' + t('copy');
    const copy = copyPart(project, selectedPanel, name, linked);
    change({...project, parts: [...project.parts, copy]});
    select(copy.id);
  }
  function number(
    key: 'width' | 'height' | 'thickness' | 'angle' | 'u' | 'v' | 'tabOffset' | 'tabWidth' | 'clearance',
    label: string,
    min: number,
    max: number,
    step = 1
  ) {
    return (
      <NumberField
        label={t(label)}
        value={p[key]}
        min={min}
        max={max}
        step={step}
        onChange={(v) => {
          if (v >= min && v <= max) edit({[key]: v});
        }}
      />
    );
  }
  const insidePlaceholder = editingPlaceholder === p.id && placeholder && step !== 'Cut layout';
  function renderDrawing(
    overlay?: (zoom: number) => ReactNode,
    extent?: Paths,
    preview?: {material: Paths; scores: ScoreLines[]}
  ) {
    return (
      <Drawing
        key={step === 'Design' ? p.id : step}
        overlay={overlay}
        extent={extent}
        model={model}
        id={p.id}
        cutLayout={layout}
        pageIndex={pageIndex}
        setPage={setPage}
        select={(id, section) => {
          select(id);
          setCutSelection({id, section: section ?? ''});
        }}
        face={previewFace}
        setFace={setPreviewFace}
        preview={preview}
      />
    );
  }
  return (
    <div className="scene-workbench">
      {projectControls}
      {bending && (
        <BendEditor
          key={p.id}
          index={curveIndex}
          scene={model}
          piece={piece}
          close={() => setBending(false)}
          project={project}
          save={(fields, testedProject) => {
            change({...testedProject, parts: testedProject.parts.map((part) => part.id === p.id ? {...part, ...fields} : part)});
            setBending(false);
          }}
        />
      )}
      {joining && <JoinParts project={project} scene={model} first={p.id} initialTarget={joinTarget}
        close={() => setJoining(false)} save={next => {change(next); setJoining(false);}} />}
      {jointEditor && (
        <JointEditor
          project={project}
          initial={p.id}
          close={() => setJointEditor(false)}
          save={(next) => {
            if (next !== project) change(next);
            setJointEditor(false);
          }}
        />
      )}
      {splitting && (
        <SplitEditor
          key={p.id}
          piece={piece}
          area={model.workArea}
          initialSection={
            step === 'Cut layout' && cutSelection.id === p.id && split?.nodes.has(cutSelection.section)
              ? cutSelection.section
              : ''
          }
          close={() => setSplitting(false)}
          save={(seams, workArea) => {
            change({
              ...project,
              workArea,
              parts: project.parts.map((part) =>
                part.id === p.id ? {...part, seams: seams.length ? seams : undefined} : part
              ),
            });
            setSplitting(false);
          }}
        />
      )}
      <dialog ref={assemblyDialog} className="suite-dialog scene-new">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            newAssembly();
          }}
        >
          <h2>{t('New sub-assembly')}</h2>
          <label>
            {t('Assembly name')}
            <input
              autoFocus
              required
              maxLength={100}
              value={assemblyName}
              onChange={(e) => setAssemblyName(e.target.value)}
            />
          </label>
          <button type="submit" disabled={!assemblyName.trim()}>
            {t('Create assembly')}
          </button>
          <button type="button" onClick={() => assemblyDialog.current?.close()}>
            {t('Cancel')}
          </button>
        </form>
      </dialog>
      <div
        className="scene-layout"
        id="panelcraft-panel"
        role="tabpanel"
        aria-labelledby={'panelcraft-tab-' + step}
      >
        {step === 'Design' ? (
          <PanelDesigner
            key={p.id}
            shapes={designShapes}
            panelPicker={
              <>
                <label>
                  {t('Panel')}
                  <select
                    aria-label={t('Panel')}
                    value={selectedPanel.id}
                    onChange={(e) => setDesignId(e.target.value)}
                  >
                    {panels.map((panel) => (
                      <option key={panel.id} value={panel.id}>
                        {panel.owner ? t(model.byId.get(panel.owner)!.part.name) + ' / ' : ''}
                        {t(panel.name)}
                      </option>
                    ))}
                  </select>
                </label>
                {profileSource && (
                  <p>{t('Editing the original design of {name}.', {name: t(profileSource.name)})}</p>
                )}
              </>
            }
            face={previewFace}
            setFace={setPreviewFace}
            base={designBase}
            update={(design) => edit({design, orderedDesign: true, marks: undefined})}
            draw={renderDrawing}
          />
        ) : insidePlaceholder ? (
          <PlaceholderEditor
            key={p.id}
            part={p}
            edit={edit}
            close={() => setEditingPlaceholder(null)}
            issues={model.issues
              .filter((i) => i.id === p.id || i.other === p.id)
              .map((i) =>
                t(i.message, {
                  other: t(model.byId.get(i.id === p.id ? (i.other ?? '') : i.id)?.part.name ?? ''),
                })
              )}
          />
        ) : (
          <>
            <aside className="scene-sidebar">
              {layout && (
                <SidebarSection
                  title="Stock size"
                  summary={layout.oversized.length ? t('Too large for this stock') : undefined}
                >
                  <div className="scene-fields">
                    {(['width', 'height'] as const).map((key) => (
                      <NumberField
                        key={key}
                        label={t(key === 'width' ? 'Stock width (mm)' : 'Stock height (mm)')}
                        value={layout[key]}
                        min={1}
                        max={2400}
                        step={0.1}
                        onChange={(n) => {
                          if (n >= 1 && n <= 2400 && n !== layout[key])
                            change({...project, workArea: {...model.workArea, [key]: n}});
                        }}
                      />
                    ))}
                  </div>
                  <label className="scene-check">
                    <input
                      type="checkbox"
                      checked={model.workArea.allowRotation !== false}
                      onChange={(e) =>
                        change({...project, workArea: {...model.workArea, allowRotation: e.target.checked}})
                      }
                    />
                    {t('Allow 90° rotation')}
                  </label>
                  {layout.oversized.length > 0 && (
                    <div className="stock-warning">
                      <strong role="status">{t('Too large for this stock')}</strong>
                      <p>{t('Increase the stock size or select a piece below to split it.')}</p>
                      {layout.oversized.map((item) => (
                        <button
                          key={item.id + '-' + item.section}
                          className="issue"
                          onClick={() => {
                            select(item.id);
                            setCutSelection({id: item.id, section: item.section});
                            setSplitting(true);
                          }}
                        >
                          {t(model.byId.get(item.id)!.part.name)}
                          {item.section && ' · ' + item.section} · {Number(item.width.toFixed(2))} ×{' '}
                          {Number(item.height.toFixed(2))} mm
                        </button>
                      ))}
                    </div>
                  )}
                </SidebarSection>
              )}
              <SidebarSection title="Scene parts">
                {step === 'Construction' && (
                  <div className="scene-create-actions" role="group" aria-label={t('Scene parts')}>
                    <ProjectButton
                      icon="addPart"
                      label={t('Add part…')}
                      disabled={project.parts.length >= 60}
                      onClick={() => setPicking('add')}
                    />
                    <ProjectButton
                      icon="addAssembly"
                      label={t('New sub-assembly')}
                      disabled={project.parts.length >= 60}
                      onClick={() => {
                        setAssemblyName('');
                        assemblyDialog.current?.showModal();
                      }}
                    />
                    <ProjectButton
                      icon="addLayers"
                      label={t('New layered panel')}
                      disabled={project.parts.length > 57}
                      onClick={() => newStack(false)}
                    />
                    <button type="button" disabled={placeholder || panels.length < 2}
                      title={t('Join two parts or assemblies. Ctrl-click or Cmd-click to select a second part.')}
                      onClick={() => setJoining(true)}>{t('Join')}</button>
                  </div>
                )}
                <PartsTree
                  key={root.id}
                  project={project}
                  selected={p.id}
                  secondary={step === 'Construction' ? joinTarget : undefined}
                  onSecondary={step === 'Construction' ? part => selectJoinTarget(part.id) : undefined}
                  scope={scope}
                  onSelect={selectTreePart}
                  onOpen={enterAssembly}
                  hidden={hiddenMembers}
                  onToggleVisibility={toggleVisibility}
                  deletionBlock={(part) => deletionBlock(project, part)}
                  onDelete={removeScenePart}
                  onMove={moveTreePart}
                />
                {emptyScope && <p>{t('Add a shape or create a nested assembly here.')}</p>}
              </SidebarSection>
              {assembly && !emptyScope && step !== 'Cut layout' && (
                <SidebarSection title="Assembly">
                  <label>
                    {t('Name')}
                    <input maxLength={100} value={p.name} onChange={(e) => edit({name: e.target.value})} />
                  </label>
                  <button onClick={() => openScope(p.id)}>{t('Open assembly')}</button>
                  <label>
                    {t('Enclosing assembly')}
                    <select
                      value={p.owner ?? ''}
                      onChange={(e) => {
                        const owner = e.target.value || null;
                        moveTreePart(p.id, {owner, before: null});
                      }}
                    >
                      <option value="">{t('Project')}</option>
                      {project.parts
                        .filter(
                          (q) =>
                            q.kind === 'assembly' &&
                            !children.has(q.id) &&
                            !memberAtScope(model.byId, q.id, p.id)
                        )
                        .map((q) => (
                          <option key={q.id} value={q.id}>
                            {t(q.name)}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    {t('Mount assembly on')}
                    <select
                      value={p.parent ?? (p.freePlane !== undefined ? 'retained-plane' : '')}
                      onChange={(e) =>
                        edit({
                          parent: e.target.value || null,
                          freePlane: undefined,
                          u: 0,
                          v: e.target.value ? centerV(e.target.value) : 0,
                        })
                      }
                    >
                      {p.freePlane !== undefined && (
                        <option value="retained-plane" disabled>
                          {p.freePlane ? t(model.byId.get(p.freePlane)!.part.name) : t('Project workplane')}
                        </option>
                      )}
                      {p.parent &&
                        p.parent !== scope &&
                        (mount?.part.kind === 'assembly' || mount?.part.owner !== scope) && (
                          <option value={p.parent}>{t(mount!.part.name)}</option>
                        )}
                      <option value="" disabled={!!scope && children.has(scope)}>
                        {t('Free workplane')}
                      </option>
                      {scope && (
                        <option value={scope} disabled={children.has(scope)}>
                          {t('Assembly mounting plane')}
                        </option>
                      )}
                      {visible
                        .filter((q) => q.kind !== 'assembly' && canMount(q))
                        .map((q) => (
                          <option key={q.id} value={q.id}>
                            {t(q.name)}
                          </option>
                        ))}
                    </select>
                  </label>
                  {p.parent && (
                    <label>
                      {t('Mounting face')}
                      <select
                        aria-label={t('Mounting face')}
                        value={p.face}
                        onChange={(e) => edit({face: Number(e.target.value) as Part['face']})}
                      >
                        <option value={1}>{t('Front face')}</option>
                        <option value={-1}>{t('Back face')}</option>
                      </select>
                    </label>
                  )}
                  <div className="scene-fields">
                    {number('u', 'Across face (mm)', -600, 600, 0.5)}
                    {number('v', 'Along face (mm)', -600, 600, 0.5)}
                  </div>
                  {number('angle', 'Rotation (°)', -360, 360)}
                </SidebarSection>
              )}
              {step !== 'Cut layout' && layerStack && (
                <LayerEditor
                  key={layerStack.id}
                  project={project}
                  model={model}
                  editPanel={(id) => switchStep('Design', id)}
                  stack={layerStack}
                  selected={p}
                  change={change}
                  select={(id) => openScope(layerStack.id, id)}
                />
              )}
              {step === 'Construction' && !assembly && (
                <SidebarSection title="Part properties">
                  {p.kind === 'cylinder' && mount && (
                    <button
                      disabled={project.parts.length >= 60 || p.width > 593 || p.height > 593}
                      onClick={() => {
                        const ring = retainingRing(p, model.supportFor(p)?.part ?? mount.part);
                        change({...project, parts: [...project.parts, ring]});
                        select(ring.id);
                      }}
                    >
                      {t('Add retaining ring')}
                    </button>
                  )}
                  {placeholder && (
                    <button onClick={() => enterAssembly(p.id)}>{t('Edit placeholder')}</button>
                  )}
                  {!placeholder && <button onClick={() => setJointEditor(true)}>{t('Edit joints')}</button>}
                  {!placeholder && (
                    <button onClick={() => setBending(true)}>
                      {t(p.bend ? 'Edit bend…' : 'Bend panel…')}
                    </button>
                  )}
                  {!placeholder && <button onClick={() => setSplitting(true)}>{t('Split panel…')}</button>}
                  <label>
                    {t('Name')}
                    <input value={p.name} maxLength={100} onChange={(e) => edit({name: e.target.value})} />
                  </label>
                  {profileSource && (
                    <div>
                      <p>{t('Design linked to {name}', {name: t(profileSource.name)})}</p>
                      <div className="scene-fields">
                        <button onClick={() => switchStep('Design', p.id)}>{t('Edit shared design')}</button>
                        <button onClick={() => edit(detachProfile(project, selectedPanel))}>
                          {t('Make independent')}
                        </button>
                      </div>
                    </div>
                  )}
                  <fieldset className="scene-fields profile-size" disabled={!!profileSource}>
                    {number('width', p.kind === 'shelf' ? 'Shelf depth (mm)' : 'Width (mm)', 1, 600)}
                    {p.kind === 'shelf' ? (
                      <span>
                        {t('Wall span')} · {piece.span?.toFixed(1) ?? '—'} mm
                      </span>
                    ) : (
                      number('height', p.parent && !placeholder ? 'Height (mm)' : 'Depth (mm)', 1, 600)
                    )}
                  </fieldset>
                  {!placeholder && (
                    <label>
                      {t('Material')}
                      <select
                        aria-label={t('Material')}
                        value={p.stock}
                        onChange={(e) => edit({stock: e.target.value as Part['stock']})}
                      >
                        {Object.keys(finishes).map((k) => (
                          <option key={k} value={k}>
                            {t(k)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {number(
                    'thickness',
                    placeholder ? 'Placeholder height (mm)' : 'Stock thickness (mm)',
                    0.5,
                    placeholder ? 600 : 20,
                    placeholder ? 0.1 : 0.01
                  )}
                  {!placeholder && (
                    <NumberField
                      label={t('Slot allowance for {stock} · {thickness} mm', {stock: t(p.stock), thickness: p.thickness})}
                      min={-0.4}
                      max={2}
                      step={0.01}
                      value={stockAllowance(project, p)}
                      onChange={(v) => {
                        if (v >= -0.4 && v <= 2) applyStockFit(p, v);
                      }}
                    />
                  )}
                  <div className="scene-fields">
                    {p.parent && !p.layer && (
                      <button disabled={project.parts.length >= 60} onClick={() => duplicate()}>
                        {t('Duplicate part')}
                      </button>
                    )}
                    {!placeholder && (
                      <button disabled={project.parts.length >= 60} onClick={() => duplicate(true)}>
                        {t('Create linked clone')}
                      </button>
                    )}
                  </div>
                  {!placeholder && !p.layer && p.parent && (
                    <button disabled={project.parts.length > 58} onClick={() => newStack(true)}>
                      {t('Build layers on this panel')}
                    </button>
                  )}
                  {!p.layer && p.parent && project.parts.length < 60 && (
                    <button
                      onClick={() => {
                        const result = groupMounted(project, p, t(p.name) + ' · ' + t('Assembly'));
                        change(result.project);
                        select(result.assembly.id);
                      }}
                    >
                      {t('Group mounted branch')}
                    </button>
                  )}
                </SidebarSection>
              )}
              {step === 'Construction' && !assembly && !p.layer && (
                <SidebarSection title={placeholder ? 'Placement' : 'Attachment'}>
                  {p.parent ? (
                    <>
                      <label>
                        {t('Support')}
                        <select
                          aria-label={t('Support')}
                          value={p.parent}
                          disabled={p.kind === 'shelf'}
                          onChange={(e) => {
                            const target = model.byId.get(e.target.value)!.part;
                            edit({parent: target.id, u: 0, v: centerV(target.id), face: 1});
                          }}
                        >
                          {project.parts
                            .filter((q) => q.id === p.parent || canMount(q))
                            .map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.id === scope ? t('Assembly mounting plane') : t(q.name)}
                              </option>
                            ))}
                        </select>
                      </label>
                      {p.kind === 'panel' && (
                        <label>
                          {t('Panel mounting')}
                          <select
                            aria-label={t('Panel mounting')}
                            value={p.glue ? 'glue' : p.flat ? 'flat' : 'tab'}
                            onChange={(e) =>
                              edit({
                                flat: e.target.value !== 'tab',
                                glue: e.target.value === 'glue' ? 'outline' : undefined,
                                clearance: 0,
                              })
                            }
                          >
                            <option value="tab">{t('Upright with tab')}</option>
                            <option value="flat">{t('Lay flat (no joint)')}</option>
                            <option value="glue">{t('Glue to face')}</option>
                          </select>
                        </label>
                      )}
                      {p.kind === 'cylinder' && (
                        <label className="mount-toggle">
                          <input type="checkbox" checked={p.protrusion !== undefined}
                            onChange={e => edit({protrusion: e.target.checked ? Math.min(5, p.thickness) : undefined})} />
                          {t('Mount through panel')}
                        </label>
                      )}
                      {placeholder && p.protrusion === undefined && (
                        <label>
                          {t('Score footprint on support')}
                          <select
                            aria-label={t('Score footprint on support')}
                            value={p.footprintScore ?? ''}
                            onChange={(e) =>
                              edit({
                                footprintScore: (e.target.value || undefined) as Part['footprintScore'],
                              })
                            }
                          >
                            <option value="">{t('Off')}</option>
                            <option value="outline">{t('Outline')}</option>
                            <option value="crosshatch">{t('Crosshatch')}</option>
                          </select>
                        </label>
                      )}
                      {p.glue && (
                        <label className="mount-toggle">
                          <input
                            type="checkbox"
                            checked={p.glue === 'outline'}
                            onChange={(e) => edit({glue: e.target.checked ? 'outline' : 'plain'})}
                          />
                          {t('Score glue outline on support')}
                        </label>
                      )}
                      {p.kind === 'shelf' ? (
                        <label>
                          {t('Opposite wall')}
                          <select
                            value={p.opposite!}
                            onChange={(e) => {
                              const wall = walls.find((w) => w.part.id === e.target.value)!;
                              edit({opposite: wall.part.id, face: wall.face});
                            }}
                          >
                            {!walls.some((w) => w.part.id === p.opposite) && (
                              <option value={p.opposite!}>{t(model.byId.get(p.opposite!)!.part.name)}</option>
                            )}
                            {walls.map((w) => (
                              <option key={w.part.id} value={w.part.id}>
                                {t(w.part.name)}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <>
                          <label>
                            {t('Mounting face')}
                            <select
                              aria-label={t('Mounting face')}
                              value={p.face}
                              onChange={(e) => edit({face: Number(e.target.value) as Part['face']})}
                            >
                              {(['front', 'back'] as const).map(side => (
                                <option key={side} value={side === 'front' ? 1 : -1}>
                                  {t(side === 'front' ? 'Front face' : 'Back face')}
                                  {buttonOutside && p.parent === buttonSupport?.part.id
                                    ? ' · ' + t(side === buttonOutside ? 'Outward' : 'Inward') : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            aria-pressed={placing}
                            onClick={() => {
                              setPlacing(!placing);
                              setMessage('');
                            }}
                          >
                            {t(placing ? 'Cancel placement' : 'Pick supporting face')}
                          </button>
                        </>
                      )}
                      <div className="scene-fields">
                        {number('u', 'Across face (mm)', -600, 600, 0.5)}
                        {p.kind === 'shelf' && mount?.part.parent && mount.part.kind === 'panel' ? (
                          <NumberField
                            label={t('Height from wall base (mm)')}
                            value={-p.v}
                            min={-600}
                            max={600}
                            step={0.5}
                            onChange={(v) => {
                              if (v >= -600 && v <= 600) edit({v: -v});
                            }}
                          />
                        ) : (
                          number('v', 'Along face (mm)', -600, 600, 0.5)
                        )}
                      </div>
                      {number('angle', 'Rotation (°)', -360, 360)}
                      {p.protrusion !== undefined ? (
                        <>
                          {number('thickness', 'Total depth (mm)', 0.5, 600, 0.1)}
                          <div ref={distanceField}>
                            <NumberField label={t('Protrusion from selected face (mm)')} min={0} max={p.thickness}
                              step={0.1} value={p.protrusion} onChange={v => {
                                if (v >= 0 && v <= p.thickness) edit({protrusion: v});
                              }} />
                          </div>
                          {buttonSupport && <p>{t('{n} mm beyond the opposite face', {
                            n: Number(Math.max(0, p.thickness - p.protrusion - buttonSupport.part.thickness).toFixed(2))
                          })}</p>}
                        </>
                      ) : placeholder || (p.flat && !p.glue)
                        ? <div ref={distanceField}>{number('clearance', 'Distance from face (mm)', 0, 600, 0.5)}</div>
                        : !p.flat && (
                            <details>
                              <summary>{t('Joint dimensions')}</summary>
                              <div className="scene-fields">
                                {number('tabWidth', 'Tab width (mm)', 1, 200, 0.5)}
                                {p.kind !== 'shelf' && number('tabOffset', 'Tab offset (mm)', -300, 300, 0.5)}
                              </div>
                            </details>
                          )}
                    </>
                  ) : (
                    <p>{t('The base rests on the work surface. Select another part to place it.')}</p>
                  )}
                </SidebarSection>
              )}
              {step !== 'Cut layout' && placeholder && (
                <ScrewMountEditor key={p.id} board={p} update={(screwMount) => edit({screwMount})} />
              )}
              {step === 'Construction' && !assembly && !placeholder && (
                <SidebarSection title="Mount on panel">
                  <button disabled={project.parts.length >= 60} onClick={() => setPicking('glue')}>
                    {t('Add glued shape')}
                  </button>
                  <div className="scene-fields">
                    {(['box', 'cylinder'] as const).map((kind) => (
                      <button
                        key={kind}
                        disabled={project.parts.length >= 60}
                        onClick={() => addMounted(makePlaceholder(kind, p.id))}
                      >
                        {t(kind === 'box' ? 'Add box placeholder' : 'Add cylinder placeholder')}
                      </button>
                    ))}
                  </div>
                  {p.kind === 'panel' && (
                    <label>
                      {t('Shelf between walls')}
                      <select
                        value=""
                        disabled={!walls.length || project.parts.length >= 60}
                        onChange={(e) => {
                          const wall = walls.find((w) => w.part.id === e.target.value)!;
                          addMounted(makeShelf(p.id, wall.part.id, wall.face));
                        }}
                      >
                        <option value="">{t('Choose opposite wall…')}</option>
                        {walls.map((w) => (
                          <option key={w.part.id} value={w.part.id}>
                            {t(w.part.name)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </SidebarSection>
              )}
              {!!model.issues.length && (
                <SidebarSection title="Check fit" summary={model.issues.length}>
                  {model.issues.map((q, i) => (
                    <button
                      className="issue"
                      key={i}
                      onClick={() => {
                        switchStep('Construction');
                        openScope(model.byId.get(q.id)!.part.owner, q.id);
                      }}
                    >
                      {t(model.byId.get(q.id)!.part.name)} ·{' '}
                      {t(q.message, {other: q.other ? t(model.byId.get(q.other)!.part.name) : ''})}
                    </button>
                  ))}
                </SidebarSection>
              )}
              {step === 'Cut layout' && (
                <SidebarSection title="Cut sheets">
                  <button onClick={() => setShowTests(true)}>{t('Joint fit test…')}</button>
                  {!assembly && !placeholder && (
                    <button onClick={() => setSplitting(true)}>{t('Split panel…')}</button>
                  )}
                  {cutPiece && split && !split.error && (
                    <div className="split-download">
                      <label>
                        {t('Cut piece')}
                        <select
                          value={cutPiece.id}
                          onChange={(e) => {
                            setCutSelection({id: p.id, section: e.target.value});
                            locatePiece(p.id, e.target.value);
                          }}
                        >
                          {split.leaves.map((leaf) => (
                            <option key={leaf.id} value={leaf.id}>
                              {t(p.name)} · {leaf.id}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        disabled={model.issues.some((i) => !i.clearance)}
                        onClick={() => exportPiece('front')}
                      >
                        {t('Export piece SVG')}
                      </button>
                      {piece.scores.some(
                        (s) => s.face === -1 && clipLines(s.paths, cutPiece.paths).length > 0
                      ) && (
                        <button
                          disabled={model.issues.some((i) => !i.clearance)}
                          onClick={() => exportPiece('back')}
                        >
                          {t('Export piece back scores')}
                        </button>
                      )}
                    </div>
                  )}
                  {layout && stockPage && (
                    <>
                      <button
                        disabled={model.issues.some((i) => !i.clearance)}
                        onClick={() =>
                          download(
                            sheetFilename(layout, pageIndex, 'front'),
                            pageSvg(layout, pageIndex),
                            'image/svg+xml'
                          )
                        }
                      >
                        {t('Export page SVG')}
                      </button>
                      {hasScores(stockPage, 1) && (
                        <p>{t('Blue lines score the front face. Red lines cut through the stock.')}</p>
                      )}
                      {hasScores(stockPage, -1) && (
                        <>
                          <p>
                            {t(
                              'Align both jobs to the same page. Score the back first, then flip the stock left to right around the page center for the front scores and cuts.'
                            )}
                          </p>
                          <button
                            disabled={model.issues.some((i) => !i.clearance)}
                            onClick={() =>
                              download(
                                sheetFilename(layout, pageIndex, 'back'),
                                pageSvg(layout, pageIndex, 'back'),
                                'image/svg+xml'
                              )
                            }
                          >
                            {t('Export back scores')}
                          </button>
                        </>
                      )}
                      {layout.sheets.length > 1 && (
                        <button
                          disabled={!!layout.oversized.length || model.issues.some((i) => !i.clearance)}
                          onClick={() => {
                            try {
                              const files = layout.sheets.flatMap((sheet, index) => {
                                const passes: ('front' | 'back')[] = hasScores(sheet, -1)
                                  ? ['front', 'back']
                                  : ['front'];
                                return passes.map((pass) => ({
                                  name: sheetFilename(layout, index, pass),
                                  contents: pageSvg(layout, index, pass),
                                }));
                              });
                              downloadFile(zipFiles(files), 'panelcraft-pages.zip', 'application/zip');
                            } catch (error) {
                              setMessage(error instanceof Error ? error.message : String(error));
                            }
                          }}
                        >
                          {t('Export all pages (ZIP)')}
                        </button>
                      )}
                    </>
                  )}
                </SidebarSection>
              )}
              {step === 'Construction' && !assembly && !placeholder && (
                <SidebarSection title="Veneer" summary="InlayFit">
                  <div className="veneer-face-actions">
                    {(['front', 'back'] as const).map((side) => {
                      const design = p.inlays?.[side];
                      const label = t(side === 'front' ? 'Edit front in InlayFit' : 'Edit back in InlayFit');
                      const orientation = outward
                        ? t(side === outward ? 'Outward' : 'Inward')
                        : faceDirections(piece, side)
                            .map((key) => t(key))
                            .join(' · ');
                      return (
                        <div key={side} className="veneer-face-action">
                          <button
                            type="button"
                            disabled={!piece.veneerPaths.length}
                            title={label}
                            aria-label={label}
                            aria-describedby={'veneer-direction-' + side}
                            onPointerEnter={(e) => {
                              if (e.pointerType !== 'touch') setFaceCue({id: p.id, side});
                            }}
                            onPointerLeave={() => setFaceCue(null)}
                            onFocus={() => setFaceCue({id: p.id, side})}
                            onBlur={() => setFaceCue(null)}
                            onClick={() => {
                              setFaceCue(null);
                              inlayEditor.open(piece, side);
                            }}
                          >
                            <strong>{t(side === 'front' ? 'Edit front' : 'Edit back')}</strong>
                            <span id={'veneer-direction-' + side}>{orientation}</span>
                          </button>
                          {design && (
                            <>
                              <p>{t('Inlay · {name}', {name: design.name})}</p>
                              <button
                                type="button"
                                className="veneer-remove"
                                aria-label={t(side === 'front' ? 'Remove front inlay' : 'Remove back inlay')}
                                onClick={() => {
                                  const inlays = {...p.inlays};
                                  delete inlays[side];
                                  edit({inlays});
                                }}
                              >
                                {t('Remove inlay')}
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </SidebarSection>
              )}
              {message && <p role="status">{t(message)}</p>}
            </aside>
            {step === 'Construction' ? sceneViews : renderDrawing()}
          </>
        )}
      </div>
    </div>
  );
}
