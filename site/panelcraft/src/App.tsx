import {canGlue, glueContact, type FaceGlue} from './faceGlue';
import {JointControls} from './JointControls';
import {canTransformFreely, freePosition, relativePose} from './position';
import {panelFacePaths} from './panelInlays';
import {veneerSides} from './placeholderVeneer';
import {JoinParts} from './JoinParts';
import {assemblyHeight, resizeAssemblyHeight} from './walls';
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
import {copyAssembly, includeMembers, deletionBlock, deletePart, linkedAssemblyMembers, moveScenePart, syncLinkedAssemblies, type TreeDestination} from './sceneParts';
import {assemblyCopyPosition} from './assemblyPlacement';
import {editableShapes, validDesign, type PanelShape} from './panelDesign';
import {lazy, Suspense, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {
  boolean,
  bounds,
  components,
  filledShapeOutline,
  pathData,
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
  memberAtScope,
  cabinetBase,
  cutSheets,
  descendants,
  emptyScene,
  exportSvg,
  finishes,
  makePart,
  positionParent,
  isPlaceholder,
  retainingRing,
  readProject,
  syncAssemblyOwners,
  maxProjectSize,
  maxSceneNameLength,
  type Part,
  type Piece,
  type Project,
  type Scene,
} from './model';
import {Views, type ViewportDesignPreview} from './Views';
import {useViewportLayout} from './ViewportLayout';
import {PartsTree} from './PartsTree';
import {t} from './i18n';
import {PlaceholderEditor} from './PlaceholderEditor';
import {PlaceholderPicker} from './PlaceholderPicker';
import {PlaceholderFields} from './PlaceholderFields';
import {PanelDesigner, type PanelDesignPreview} from './PanelDesigner';
import {LayerEditor} from './LayerEditor';

import {clipScore, type Face, type ScoreLines} from './scoring';
import {ScrewMountEditor} from './ScrewMountEditor';

const AssemblyVerification = lazy(() => import('./VerificationWorkspace').then(module => ({default: module.AssemblyVerification})));
const ShapePicker = lazy(() => import('../../shared/ShapePicker'));
const storageKey = 'fileandform.panelcraft.v1';
type Step = 'Construction' | 'Verification' | 'Cut layout';
function recover() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return readProject(saved);
  } catch {
    /* usable starter if recovery is unavailable */
  }
  return emptyScene('overlap');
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
        <path key={line.source} d={pathData(line.paths, !!line.filled)}
          fill={line.filled ? 'var(--score-ink)' : undefined}
          stroke={line.filled ? 'none' : undefined}
          fillRule={line.filled ? 'evenodd' : undefined}
          vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  );
}
function PreviewFacePicker({face, setFace}: {face: Face; setFace: (face: Face) => void}) {
  return <select aria-label={t('Preview face')} value={face}
    onChange={event => setFace(Number(event.target.value) as Face)}>
    <option value={1}>{t('Front face')}</option>
    <option value={-1}>{t('Back face')}</option>
  </select>;
}

function Drawing({
  model,
  id,
  cutLayout,
  pageIndex = 0,
  setPage,
  select,
  face,
  setFace,
  preview,
  jointGuides = [],
  showToolbar = true,
  overlay,
  extent = [],
}: {
  model: Scene;
  id: string;
  cutLayout?: CutLayout;
  pageIndex?: number;
  setPage?: (index: number) => void;
  select?: (id: string, section?: string) => void;
  face: Face;
  setFace: (f: Face) => void;
  preview?: {material: Paths; scores: ScoreLines[]};
  jointGuides?: Paths;
  showToolbar?: boolean;
  overlay?: (zoom: number) => ReactNode;
  extent?: Paths;
}) {
  const nav = useSvgView();
  const layout = !!cutLayout;
  const page = cutLayout?.sheets[pageIndex];
  function showPage(index: number) {
    setPage?.(index);
    nav.fit();
  }
  const part = model.byId.get(id)!;
  const outlines = preview
    ? [part.placeholderOpenings ? boolean(preview.material, part.placeholderOpenings, 'difference') : preview.material]
    : model.solids.filter((s) => s.part.id === id).map((s) => s.paths);
  const b = layout
    ? {x: 0, y: 0, w: cutLayout.width, h: cutLayout.height}
    : bounds(preview ? extent : [...outlines.flat(), ...extent]);
  const w = Math.max(b.w, 5) * (preview ? 1.32 : 1.12),
    h = Math.max(b.h, 5) * (preview ? 1.32 : 1.12),
    c = nav.camera;
  return (
    <div className="scene-views">
      {showToolbar && <div className="scene-tools">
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
        {(layout || !isPlaceholder(part.part)) && <PreviewFacePicker face={face} setFace={setFace} />}
        <button onClick={nav.fit}>{t('Fit')}</button>
        <button aria-label={t('Zoom out')} onClick={() => nav.move(0.8)}>
          −
        </button>
        <button aria-label={t('Zoom in')} onClick={() => nav.move(1.25)}>
          +
        </button>
      </div>}
      <svg
        className="flat-preview"
        aria-label={showToolbar ? t(layout ? 'Cut layout' : 'Part outline')
          : t('Design for {name}', {name: t(part.part.name)})}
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
                  onClick={() => select?.(item.id, item.section)}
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
            <ScoreOverlay lines={(preview
              ? [...preview.scores, ...part.scores.filter(score => !preview.scores.some(mark => mark.source === score.source))]
              : part.scores).filter(score => score.face === face)} />
            {jointGuides.length > 0 && (
              <path className="design-joint-guides" d={pathData(jointGuides)} vectorEffect="non-scaling-stroke"
                aria-label={t('Joint guides')} />
            )}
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
function ViewportDesignDrawing({project, scene, id, preview, side, onPreview, draw}: {
  project: Project;
  scene: Scene;
  id: string;
  preview: PanelDesignPreview;
  side: PanelSide;
  onPreview: (value: ViewportDesignPreview | null) => void;
  draw: (model: Scene, jointGuides: Paths) => ReactNode;
}) {
  const {draft} = preview;
  const model = useMemo(() => {
    if (!draft || !validDesign([draft])) return scene;
    const piece = scene.byId.get(id)!;
    const design = editableShapes(piece.part, outline(piece.part, piece.span))
      .map(shape => shape.id === draft.id ? draft : shape);
    const preview = syncLinkedAssemblies({...project, parts: project.parts.map(part => part.id === id
      ? {...part, design, orderedDesign: true, marks: undefined}
      : part)});
    return preview ? compile(preview) : scene;
  }, [project, scene, id, draft]);
  const jointGuides = useMemo(() => {
    const part = model.byId.get(id)!;
    const cuts = model.overlaps.flatMap(join => join.a.part.id === id ? join.cuts[0]
      : join.b.part.id === id ? join.cuts[1] : []);
    const joinery = project.joinery === 'overlap'
      ? boolean(cuts, part.designPaths, 'intersection') : part.tabs;
    return boolean([...part.slots.flat(), ...joinery]);
  }, [model, id, project.joinery]);
  useLayoutEffect(() => {
    onPreview({source: scene, model, side, highlight: preview.highlight});
    return () => onPreview(null);
  }, [model, scene, side, preview.highlight, onPreview]);
  return draw(model, jointGuides);
}

function ViewportPanelDesigner({project, scene, piece, linkedName, fitRevision, snap, onPreview, update}: {
  project: Project;
  scene: Scene;
  piece: Piece;
  linkedName?: string;
  fitRevision: number;
  snap: boolean;
  onPreview: (value: ViewportDesignPreview | null) => void;
  update: (design: PanelShape[]) => void;
}) {
  const [face, setFace] = useState<Face>(1);
  const base = useMemo(() => outline(piece.part, piece.span), [piece]);
  const shapes = useMemo(() => editableShapes(piece.part, base), [piece.part, base]);
  const id = piece.part.id;
  return <PanelDesigner base={base} shapes={shapes} face={face} snap={snap} setFace={setFace} update={update}
    panelPicker={<>
      <label>{t('Preview face')}<PreviewFacePicker face={face} setFace={setFace} /></label>
      {linkedName && <p>{t('Editing the original design of {name}.', {name: linkedName})}</p>}
    </>}
    draw={(overlay, extent, preview) => (
      <ViewportDesignDrawing project={project} scene={scene} id={id} preview={preview} onPreview={onPreview}
        side={face === 1 ? 'front' : 'back'}
        draw={(model, jointGuides) => <Drawing key={fitRevision} model={model} id={id} showToolbar={false}
          overlay={overlay} extent={extent} preview={preview} jointGuides={jointGuides} face={face} setFace={setFace} />}
      />
    )} />;
}

export default function App({toolbar}: {toolbar: HTMLElement}) {
  useLanguage();
  const [project, setProject] = useState(recover),
    [selected, setSelected] = useState(initialSelection(project));
  const automatic = project.joinery === 'overlap';
  const viewports = useViewportLayout();
  const [step, setStep] = useState<Step>('Construction'),
    [picking, setPicking] = useState<'add' | 'placeholder' | null>(null);
  const [visibility, setVisibility] = useState<{hidden: Set<string>; isolate: string | null}>(
    () => ({hidden: new Set(), isolate: null})
  );
  const isolated = visibility.isolate && project.parts.some(part => part.id === visibility.isolate)
    ? visibility.isolate : null;
  const hiddenMembers = useMemo(() => {
    const branch = (ids: Iterable<string>) => {
      if (!automatic) return includeMembers(project.parts, ids);
      const members = new Set<string>();
      for (const id of ids) {
        for (const child of descendants(project.parts, id)) members.add(child);
      }
      return members;
    };
    if (!isolated) return branch(visibility.hidden);
    const shown = branch([isolated]);
    return new Set(project.parts.filter(part => !shown.has(part.id)).map(part => part.id));
  }, [project.parts, visibility.hidden, isolated, automatic]);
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
  const [faceCue, setFaceCue] = useState<{id: string; side: PanelSide; opening?: Paths} | null>(null);
  const [translucent, setTranslucent] = useState(false);
  function toggleVisibility(part: Part) {
    const id = part.id;
    if (isolated === id) {
      setVisibility({...visibility, isolate: null});
      return;
    }
    const hidden = new Set(visibility.hidden);
    if (isolated || hidden.has(id)) {
      hidden.delete(id);
      setVisibility({hidden, isolate: id});
      if (step === 'Construction') selectTreePart(part);
    } else {
      hidden.add(id);
      setVisibility({hidden, isolate: null});
    }
  }
  const [previewFace, setPreviewFace] = useState<Face>(1);
  const [showTests, setShowTests] = useState(false);
  const [activeCurve, setActiveCurve] = useState({id: '', index: 0});
  const [constructionActions, setConstructionActions] = useState<HTMLDivElement | null>(null);
  const [bending, setBending] = useState(false);
  const [glueSource, setGlueSource] = useState<string>();
  const [joining, setJoining] = useState(false);
  const [joinTarget, setJoinTarget] = useState<string>();
  const [jointEditor, setJointEditor] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [requestedPage, setPage] = useState(0);
  const [cutSelection, setCutSelection] = useState({id: '', section: ''});
  const [editingPlaceholder, setEditingPlaceholder] = useState<string | null>(null);
  const [editingScope, setScope] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false),
    [revision, setRevision] = useState(0),
    [message, setMessage] = useState('');
  const distanceField = useRef<HTMLDivElement>(null);
  const wallHeightField = useRef<HTMLDivElement>(null);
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
    base = cabinetBase(project.parts) ?? project.parts.find(p => p.kind === 'panel');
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
  const panel = visiblePart;
  const linkedMembers = useMemo(() => linkedAssemblyMembers(project), [project.parts]);
  const linkedSource = linkedMembers.get(panel?.id ?? '');
  const blockedDestination = (id: string | null | undefined) =>
    !!id && (linkedMembers.has(id) || !!project.parts.find(part => part.id === id)?.assemblyLink);
  // The overlap tree can place a panel under an assembly even when its
  // organizational owner is elsewhere. Create next to the selected part in
  // that tree. An assembly opened for editing remains its own workspace.
  let creationScope = scope;
  if (automatic && visiblePart && visiblePart.id !== scope) {
    for (let parent = positionParent(visiblePart); parent;) {
      const part = model.byId.get(parent)?.part;
      if (!part) break;
      if (part.kind === 'assembly') {
        creationScope = part.id;
        break;
      }
      parent = positionParent(part);
    }
  }
  const profileSource = model.byId.get(panel?.profileSource ?? '')?.part;
  const selectedPiece = model.byId.get(panel?.id ?? '');
  const selectedId = selectedPiece?.part.id;
  const wallHeight = useMemo(() => selectedId && !linkedSource && !panel?.assemblyLink
    ? assemblyHeight(model, selectedId) : undefined, [model, selectedId, linkedSource, panel?.assemblyLink]);
  const panelCurves = panelBends(selectedPiece?.part.bend);
  const curveIndex = activeCurve.id === selectedPiece?.part.id ? Math.min(activeCurve.index, Math.max(0, panelCurves.length - 1)) : 0;
  const outward = useMemo(() => selectedPiece && outwardFace(selectedPiece, model), [model,selectedPiece]);
  const buttonSupport = selectedPiece?.part.kind === 'cylinder' ? model.supportFor(selectedPiece.part) : undefined;
  const buttonOutside = useMemo(() => buttonSupport && outwardFace(buttonSupport, model), [buttonSupport, model]);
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
    const updated = syncLinkedAssemblies(syncAssemblyOwners(next));
    if (!updated) {
      setMessage('This edit cannot be applied to all linked assemblies.');
      return live.current;
    }
    remember(live.current);
    apply(updated);
    setMessage('');
    return updated;
  }
  function applyStockFit(stock: Stock, value: number) {
    const next = withStockFit(project, stock, value);
    if (next !== project) change(next);
  }
  const inlayEditor = useInlayEditor(live, change, setMessage);
  const pickingGlue = step === 'Construction' && glueSource !== undefined && glueSource === selectedPiece?.part.id;
  const instance = linkedSource && project.parts.find(part =>
    part.assemblyLink?.members[linkedSource] === selectedPiece?.part.id);
  const inheritedMembers = new Set(instance ? Object.values(instance.assemblyLink!.members) : []);
  const canEditJoint = (other: string) => !inheritedMembers.has(other);
  const panelGlues = (project.faceGlues ?? []).filter(joint => joint.source === selectedPiece?.part.id);
  const hasEditableGlue = panelGlues.some(joint => canEditJoint(joint.target));
  function glueCandidates(source: Piece): FaceGlue[] {
    return model.pieces.flatMap(target => {
      if (hiddenMembers.has(target.part.id) || !canEditJoint(target.part.id)) return [];
      return ([1, -1] as const).flatMap(targetFace => {
        const contact = glueContact(source, target, targetFace);
        return contact ? [{source: source.part.id, sourceFace: contact.sourceFace, target: target.part.id, targetFace}] : [];
      });
    });
  }
  function saveFaceGlue(joint: FaceGlue) {
    setGlueSource(undefined);
    if (!canEditJoint(joint.target) || hasEditableGlue) return;
    change({...project, faceGlues: [...(project.faceGlues ?? []), joint]});
  }
  function startFaceGlue(source: Piece) {
    const contacts = glueCandidates(source);
    if (contacts.length === 1) saveFaceGlue(contacts[0]);
    else if (contacts.length) {
      setPlacing(false);
      setMessage('');
      setGlueSource(source.part.id);
    } else setMessage('Bring two flat panel faces into contact before gluing.');
  }

  const actions = {
    selected: selectedPiece?.part.id ?? '',
    editLocked: !!linkedSource,
    scope,
    placing: placing || pickingGlue,
    pickingGlue,
    onSelect: automatic ? selectViewportPart : select,
    joinTarget,
    onSelectJoinTarget: automatic ? undefined : selectJoinTarget,
    onOpenAssembly: enterAssembly,
    onPlace: (placement: {parent: string; u: number; v: number; face: 1 | -1}) => {
      if (pickingGlue) {
        const joint = glueCandidates(selectedPiece!).find(candidate =>
          candidate.target === placement.parent && candidate.targetFace === placement.face);
        if (joint) saveFaceGlue(joint);
        else setMessage('Choose a face touching the selected panel.');
        return;
      }
      if (isPlaceholder(model.byId.get(placement.parent)!.part)) {
        setMessage('Choose a fabricated panel.');
        return;
      }
      if (!canMount(model.byId.get(placement.parent)!.part)) {
        setMessage('Choose a support outside this branch.');
        return;
      }
      if (automatic && !isPlaceholder(selectedPiece!.part) && !selectedPiece!.part.layer) {
        const moving = freePosition(selectedPiece!.part, model);
        const support = model.byId.get(placement.parent)!;
        const pose = relativePose(selectedPiece!, support);
        edit({...moving, ...pose, ...placement});
        setPlacing(false);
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
      if (!part || linkedMembers.has(id)) return;
      const source = automatic && fields.pose && !part.pose ? freePosition(part, model) : part;
      const updated = {...source, ...fields};
      if (
        updated.u === part.u &&
        updated.v === part.v &&
        updated.angle === part.angle && updated.pose === part.pose &&
        updated.clearance === part.clearance &&
        updated.protrusion === part.protrusion &&
        updated.width === part.width &&
        updated.height === part.height &&
        updated.bend === part.bend && updated.bendPlacement === part.bendPlacement && updated.stockOffset === part.stockOffset
      )
        return;
      const resizingBase = !automatic && part.kind === 'panel' && !part.parent;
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
        const updated = syncLinkedAssemblies(next);
        if (updated) apply(updated);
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
  function focusSidebarField(field: HTMLDivElement | null) {
    const input = field?.querySelector('input');
    const section = input?.closest('details');
    if (section) section.open = true;
    input?.focus();
    input?.select();
  }
  function resizeWalls(ids: Set<string>, value: number, gesture = false) {
    if ([...ids].some(id => linkedMembers.has(id))) return;
    const before = live.current;
    const next = resizeAssemblyHeight(gesture ? dragStart.current ?? before : before, ids, value);
    if (next === before) return;
    if (gesture) {
      dragStart.current ??= before;
      const updated = syncLinkedAssemblies(next);
      if (updated) apply(updated);
    } else change(next);
  }
  const sceneViews = (
    <Views
      viewports={viewports}
      constructionActions={constructionActions}
      renderDesign={(onPreview, fitRevision, snap) => {
        if (linkedSource) return <p className="scene-hint viewport-empty">{t('Edit the source part to update this linked assembly.')}</p>;
        if (!panel || (panel.kind !== 'panel' && panel.kind !== 'shelf'))
          return <p className="scene-hint viewport-empty">{t('Select a panel to edit its design.')}</p>;
        const designPiece = model.byId.get(profileSource?.id ?? panel.id)!;
        const id = designPiece.part.id;
        return <ViewportPanelDesigner key={panel.id} project={project} scene={model} piece={designPiece}
          fitRevision={fitRevision} snap={snap} onPreview={onPreview}
          linkedName={profileSource && t(profileSource.name)}
          update={design => {
            const before = live.current;
            change({...before, parts: before.parts.map(part => part.id === id
              ? {...part, design, orderedDesign: true, marks: undefined}
              : part)});
          }} />;
      }}
      onPickDesignPanel={selectViewportPart}
      focusDistance={() => focusSidebarField(distanceField.current)}
      focusWallHeight={() => focusSidebarField(wallHeightField.current)}
      wallHeight={wallHeight}
      project={project}
      onWalls={(next, id) => {
        if (change(next).parts.some(part => part.id === id)) select(id);
      }}
      onHeight={resizeWalls}
      curveIndex={curveIndex}
      onCurveIndex={(index) => setActiveCurve({id: actions.selected, index})}
      model={model}
      actions={actions}
      revision={revision}
      hidden={hiddenMembers}
      previewSide={faceCue?.id === selectedPiece?.part.id ? faceCue?.side : undefined}
      previewOpening={faceCue?.id === selectedPiece?.part.id ? faceCue?.opening : undefined}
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
              onClick={() => (dirty ? newDialog.current?.showModal() : load(emptyScene('overlap')))}
            />
            <ProjectButton icon="open" label={t('Open project')} onClick={() => file.current?.click()} />
            <ProjectButton
              icon="save"
              label={t('Save project')}
              onClick={() => {
                const s = JSON.stringify(project);
                const stem = project.name?.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim().replace(/\.+$/, '');
                download((stem || 'scene') + '.panelcraft.json', s, 'application/json');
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
              load(emptyScene('overlap'));
            }}
          >
            {t('Start new scene')}
          </button>
        </div>
      </dialog>
      {picking === 'placeholder' && <PlaceholderPicker close={() => setPicking(null)} add={addPlaceholder} />}
      {picking === 'add' && (
        <Suspense>
          <ShapePicker
            t={t}
            output="inlays"
            slots={60 - project.parts.length}
            customOutline={{
              apply: (outline, paths) => accept([{name: outline.name, paths, outline}]),
              submitLabel: 'Create panel',
              maxSize: 600,
            }}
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
        tabs={(['Construction', 'Verification', 'Cut layout'] as const).map((id) => ({
          id,
          label: t(id),
          disabled: !base && id !== 'Construction',
        }))}
      />
    </>
  );
  const sceneNameField = (
    <label className="inline-name-field">
      <span>{t('Scene name')}</span>
      <input value={project.name ?? ''} maxLength={maxSceneNameLength} placeholder={t('Untitled scene')}
        onChange={event => change({...project, name: event.target.value || undefined})} />
    </label>
  );
  function sceneCreateActions(showJoin = false, joinDisabled = false) {
    const disabled = project.parts.length >= 60 || blockedDestination(creationScope);
    return (
      <div className="scene-create-actions" role="group" aria-label={t('Parts')}>
        <ProjectButton icon="addPart" label={t('Add Part')}
          disabled={disabled} onClick={() => setPicking('add')} />
        <ProjectButton icon="addAssembly" label={t('Add Assembly')}
          disabled={disabled} onClick={newAssembly} />
        <ProjectButton icon="addPlaceholder" label={t('Add placeholder')}
          disabled={disabled} onClick={() => setPicking('placeholder')} />
        {showJoin && <button type="button" disabled={joinDisabled}
          title={t('Join two parts or assemblies. Ctrl-click or Cmd-click to select a second part.')}
          onClick={() => setJoining(true)}>{t('Join')}</button>}
      </div>
    );
  }
  if (!visiblePart || !panel || !selectedPiece) {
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
            {sceneNameField}
            <SidebarSection title="Parts">
              {sceneCreateActions()}
              <div role="tree" aria-label={t('Parts')} />
              {message && <p role="status">{t(message)}</p>}
            </SidebarSection>
          </aside>
          {sceneViews}
        </div>
      </div>
    );
  }
  const root = base ?? visiblePart,
    scenePart = visiblePart,
    selectedPanel = panel,
    piece = selectedPiece,
    p = piece.part;
  const assembly = p.kind === 'assembly',
    emptyScope = visible.length === 0;
  const assemblyMembers = assembly ? includeMembers(project.parts, [p.id]) : undefined;
  const copyExceedsLimit = project.parts.length + (assemblyMembers?.size ?? 1) > 60;
  const children = descendants(project.parts, p.id);
  function edit(changes: Partial<Part>) {
    if (linkedSource) return;
    if (changes.pose && (Math.abs(changes.pose.z) > 600 ||
      Math.abs(changes.u ?? p.u) > 600 || Math.abs(changes.v ?? p.v) > 600)) return;
    if (changes.thickness !== undefined && p.protrusion !== undefined && changes.thickness < p.protrusion)
      changes = {...changes, protrusion: changes.thickness};
    if (
      p.bend && panelBends(p.bend).some((b) => b.testedRadius) &&
      ((changes.thickness !== undefined && changes.thickness !== p.thickness) ||
        (changes.stock !== undefined && changes.stock !== p.stock))
    ) {
      changes = {...changes, bend: combineBends(panelBends(p.bend).map((b) => ({...b, testedRadius: undefined})))};
    }
    const next = change({...project, parts: project.parts.map((q) => (q.id === p.id ? {...q, ...changes} : q))});
    if (automatic && step === 'Construction') {
      const updated = next.parts.find(part => part.id === p.id)!;
      if (updated.owner !== p.owner) setScope(updated.owner);
    }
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
    setGlueSource(undefined);
    setJoinTarget(undefined);
    setJoining(false);
    setFaceCue(null);
    inlayEditor.reset();
    const saved = JSON.stringify(next);
    if (JSON.stringify(project) !== saved) remember(project);
    setVisibility({hidden: new Set(), isolate: null});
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
    setScope(null);
    setSelected(initialSelection(next));
    setPlacing(false);
    setStep('Construction');
    setRevision((n) => n + 1);
    setMessage('');
  }
  function switchStep(s: Step) {
    setGlueSource(undefined);
    setJoinTarget(undefined);
    if (!base) return;
    if (s === 'Cut layout' && step !== s) {
      const target = isPlaceholder(scenePart) ? model.supportFor(scenePart)?.part : scenePart;
      const sheets = cutSheets(model).sheets;
      const index = sheets.findIndex(sheet => sheet.items.some(item => item.id === target?.id));
      setPage(Math.max(0, index));
    }
    setEditingPlaceholder(null);
    setStep(s);
    setPlacing(false);
  }
  function editPanelDesign(id: string) {
    const part = model.byId.get(id)?.part;
    if (!part || (part.kind !== 'panel' && part.kind !== 'shelf')) return;
    switchStep('Construction');
    if (part.owner === scope) select(id);
    else openScope(part.owner, id);
    viewports.showDesign();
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
    if (linkedMembers.has(id) && isPlaceholder(part)) return;
    if (isPlaceholder(part)) {
      if (part.fastener) return;
      openScope(part.owner, id);
      setEditingPlaceholder(id);
    } else openScope(id);
  }
  function removeScenePart(part: Part) {
    if (linkedMembers.has(part.id)) return;
    const next = deletePart(project, part);
    if (next === project) return;
    change(next);
    if (!next.parts.some((q) => q.id === p.id) || (scope && !next.parts.some((q) => q.id === scope))) {
      openScope(part.owner, part.parent ?? part.owner ?? root.id);
    }
  }
  function withParent(current: Scene['pieces'][number], parent: string | null) {
    if (blockedDestination(parent)) return;
    if (parent && descendants(project.parts, current.part.id).has(parent)) return;
    if (positionParent(current.part) === parent) return current.part;
    const frame = model.byId.get(parent ?? '');
    if (parent && (!frame || isPlaceholder(frame.part))) return;
    const transform = relativePose(current, frame);
    if (Math.max(Math.abs(transform.u), Math.abs(transform.v), Math.abs(transform.pose!.z)) > 600) {
      setMessage('The part is too far from the new parent.');
      return;
    }
    return {
      ...freePosition(current.part, model), ...transform, parent,
      freePlane: current.part.kind === 'assembly' && parent === null ? null : undefined,
    };
  }
  function moveTreePart(id: string, destination: TreeDestination) {
    if (linkedMembers.has(id) || blockedDestination(destination.parent ?? destination.owner)) return;
    let next: Project;
    if (automatic && destination.parent !== undefined) {
      const moving = model.byId.get(id);
      if (!moving || !canTransformFreely(moving.part)) return;
      const moved = withParent(moving, destination.parent);
      if (!moved) return;
      const parts = project.parts.filter(part => part.id !== id);
      const before = destination.before && parts.findIndex(part => part.id === destination.before);
      parts.splice(typeof before === 'number' && before >= 0 ? before : parts.length, 0, moved);
      next = {...project, parts};
    } else next = moveScenePart(project, id, destination);
    if (next === project) return;
    next = change(next);
    if (step === 'Cut layout') {
      const index = cutSheets(compile(next)).sheets.findIndex((sheet) => sheet.items.some((item) => item.id === id));
      if (index >= 0) setPage(index);
      setCutSelection({id, section: ''});
    } else setScope(next.parts.find(part => part.id === id)?.owner ?? null);
    select(id);
  }
  function selectViewportPart(id: string) {
    selectTreePart(model.byId.get(id)!.part);
  }
  function selectTreePart(part: Part) {
    setGlueSource(undefined);
    if (step === 'Cut layout') {
      locatePiece(part.id);
      setCutSelection({id: part.id, section: ''});
    }
    if (step === 'Cut layout' || part.owner === scope) select(part.id);
    else if (automatic) {
      // Changing the active part leaves the visible scene and camera in place.
      setScope(part.owner);
      select(part.id);
    } else openScope(part.owner, part.id);
  }
  function addPlaceholder(configured: Part) {
    setPicking(null);
    if (project.parts.length >= 60) return;
    const part = {...configured, parent: creationScope, owner: creationScope, pose: {z: 0, tiltX: 0, tiltY: 0}};
    if (!creationScope && base) part.u = Math.min(600, base.u + (base.width + part.width) / 2 + 5);
    if (change({...project, parts: [...project.parts, part]}) === project) return;
    if (scope !== creationScope) openScope(creationScope, part.id);
    else select(part.id);
  }
  function newAssembly() {
    if (project.parts.length >= 60) return;
    const names = new Set(project.parts.map(part => t(part.name)));
    const generic = t('Assembly');
    let name = generic;
    for (let suffix = 2; names.has(name); suffix++) name = generic + ' ' + suffix;
    const group = makeAssembly(name, creationScope);
    if (change({...project, parts: [...project.parts, group]}) === project) return;
    openScope(group.id, group.id);
  }
  const placeholder = isPlaceholder(p);
  const freeTransform = canTransformFreely(p) && (automatic || !!p.pose);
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
  function canParent(target: Part) {
    return !blockedDestination(target.id) && !isPlaceholder(target) && !children.has(target.id);
  }
  function canMount(target: Part) {
    if (blockedDestination(target.id) || isPlaceholder(target) || children.has(target.id)) return false;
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
  function addArtwork(art: TracedArtwork) {
    accept(
      art.regions.map((region) => ({name: region.name, paths: filledShapeOutline(artworkShape(art, region))}))
    );
  }
  function accept(input: {name: string; paths: Paths; outline?: PanelShape}[]) {
    setPicking(null);
    const designs: typeof input = automatic || base
      ? input.flatMap(item => item.outline ? [item] : components(item.paths).map(paths => ({name: item.name, paths})))
      : input[0]?.outline ? input
        : [{name: input[0]?.name ?? '', paths: input.reduce<Paths>((result, item) => boolean(result, item.paths), [])}];
    if (!designs.length || designs.some((d) => !d.paths.length || d.paths.flat().length > 20000)) {
      setMessage('Choose a simpler closed outline.');
      return;
    }
    if (designs.length + project.parts.length > 60) {
      setMessage('A scene can contain up to 60 parts.');
      return;
    }
    const added = designs.map(({name, paths, outline}, i) => {
      const b = bounds(paths),
        q = makePart(
          name.slice(0, 100),
          paths,
          Math.max(1, Math.min(600, b.w)),
          Math.max(1, Math.min(600, b.h)),
          automatic ? creationScope : base ? creationScope ?? base.id : null
        );
      q.owner = creationScope;
      if (automatic) {
        q.pose = {z: 0, tiltX: 0, tiltY: 0};
        q.stock = base?.stock ?? q.stock;
        q.thickness = base?.thickness ?? q.thickness;
      } else if (base && scope && emptyScope) q.flat = true;
      if (outline) {
        q.orderedDesign = true;
        q.design = [{
          ...outline,
          id: q.id + '-outline',
          x: outline.x - b.x - b.w / 2,
          y: outline.y - b.y - (q.pose || q.flat || !q.parent ? b.h / 2 : b.h),
        }];
      }
      q.u = automatic && base && !creationScope
        ? Math.min(600, base.u + (base.width + q.width) / 2 + 5 + i * 15)
        : Math.min(300, i * 15);
      return q;
    });
    if (change({...project, parts: [...project.parts, ...added]}) === project) return;
    if (!base) setStep('Construction');
    if (!base || scope !== creationScope) openScope(creationScope, added[0].id);
    else select(added[0].id);
  }
  function duplicate(linked = false) {
    if (copyExceedsLimit) return;
    const name = linked ? t('{name} clone', {name: t(p.name)}) : t(p.name) + ' ' + t('copy');
    if (assemblyMembers) {
      const copy = copyAssembly(project, p, assemblyMembers, name, linked, assemblyCopyPosition(model, p));
      if (change(copy.project) === project) return;
      if (p.owner === scope) select(copy.root);
      else openScope(p.owner, copy.root);
      return;
    }
    const copy = copyPart(project, selectedPanel, name, linked);
    if (change({...project, parts: [...project.parts, copy]}) === project) return;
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
  function renderCutLayout() {
    return <Drawing model={model} id={p.id} cutLayout={layout} pageIndex={pageIndex}
      setPage={setPage} select={(id, section) => {
        select(id);
        setCutSelection({id, section: section ?? ''});
      }} face={previewFace} setFace={setPreviewFace} />;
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
      {!automatic && joining && <JoinParts project={project} scene={model} first={p.id} initialTarget={joinTarget}
        close={() => setJoining(false)} save={next => {change(next); setJoining(false);}} />}
      {!automatic && jointEditor && (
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
      <div
        className={step === 'Verification' ? 'verification-layout' : 'scene-layout'}
        id="panelcraft-panel"
        role="tabpanel"
        aria-labelledby={'panelcraft-tab-' + step}
      >
        {step === 'Verification' ? (
          <Suspense fallback={<p role="status">{t('Checking assembly…')}</p>}>
            <AssemblyVerification project={project} scene={model} />
          </Suspense>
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
                            if (!linkedMembers.has(item.id)) setSplitting(true);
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
              {sceneNameField}
              <SidebarSection title="Parts">
                {step === 'Construction' && sceneCreateActions(!automatic, placeholder || panels.length < 2)}
                <PartsTree
                  key={root.id}
                  project={project}
                  selected={p.id}
                  secondary={!automatic && step === 'Construction' ? joinTarget : undefined}
                  onSecondary={!automatic && step === 'Construction' ? part => selectJoinTarget(part.id) : undefined}
                  scope={scope}
                  onSelect={selectTreePart}
                  onOpen={enterAssembly}
                  hidden={hiddenMembers}
                  isolated={isolated}
                  onToggleVisibility={toggleVisibility}
                  linkedMembers={linkedMembers}
                  deletionBlock={(part) => linkedMembers.has(part.id)
                    ? 'Edit the source part to update this linked assembly.' : deletionBlock(project, part)}
                  onDelete={removeScenePart}
                  onMove={moveTreePart}
                />
                {emptyScope && <p>{t('Add a shape or create a nested assembly here.')}</p>}
              </SidebarSection>
              {linkedSource && (
                <SidebarSection title="Properties" initiallyOpen>
                  <p>{t('Edit the source part to update this linked assembly.')}</p>
                  <button onClick={() => {
                    switchStep('Construction');
                    const source = project.parts.find(part => part.id === linkedSource);
                    if (source) openScope(source.owner, source.id);
                  }}>{t('Select source part')}</button>
                </SidebarSection>
              )}
              {!linkedSource && <>
              {assembly && !automatic && step === 'Construction' && (
                <SidebarSection title="Attachment">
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
                  editPanel={editPanelDesign}
                  stack={layerStack}
                  selected={p}
                  change={change}
                  select={(id) => openScope(layerStack.id, id)}
                />
              )}
              {step === 'Construction' && (
                <SidebarSection title="Properties">
                  <label className="inline-name-field">
                    <span>{t('Name')}</span>
                    <input value={p.name} maxLength={100} onChange={(e) => edit({name: e.target.value})} />
                  </label>
                  {p.assemblyLink && <button onClick={() => {
                    const source = project.parts.find(part => part.id === p.assemblyLink!.source);
                    if (source) openScope(source.owner, source.id);
                  }}>{t('Select source assembly')}</button>}
                  {wallHeight && (
                    <div ref={wallHeightField}>
                      <NumberField label={t('Wall height (mm)')} value={wallHeight.height}
                        min={wallHeight.min} max={600} step={1} onChange={value => {
                          if (value >= wallHeight.min && value <= 600 && value !== wallHeight.height)
                            resizeWalls(wallHeight.ids, value);
                        }} />
                    </div>
                  )}
                  {placeholder && (<>
                    <div className="scene-fields">
                      <PlaceholderFields part={p} edit={edit} />
                    </div>
                    <label className="mount-toggle">
                      <input type="checkbox" checked={!!p.cutPanels} onChange={event => edit({cutPanels: event.target.checked})} />
                      {t('Cut through intersecting panels')}
                    </label>
                    {p.cutPanels && (
                      <div className="cut-clearance-field">
                        <NumberField label={t('Clearance (mm)')} value={p.cutClearance ?? 0} min={0} max={600} step={0.1}
                          onChange={cutClearance => {
                            if (cutClearance >= 0 && cutClearance <= 600) edit({cutClearance});
                          }} />
                      </div>
                    )}
                  </>)}
                  {!assembly && !placeholder && <>
                    {profileSource && (
                      <div>
                        <p>{t('Design linked to {name}', {name: t(profileSource.name)})}</p>
                        <div className="scene-fields">
                          <button onClick={() => editPanelDesign(p.id)}>{t('Edit shared design')}</button>
                          <button onClick={() => edit(detachProfile(project, selectedPanel))}>
                            {t('Make independent')}
                          </button>
                        </div>
                      </div>
                    )}
                    <fieldset className="scene-fields profile-size" disabled={!!profileSource}>
                      {number('width', p.kind === 'shelf' ? 'Shelf depth (mm)' : 'Width (mm)', 1, 600)}
                      {p.kind === 'shelf' ? (
                        <span>{t('Wall span')} · {piece.span?.toFixed(1) ?? '—'} mm</span>
                      ) : number('height', p.parent ? 'Height (mm)' : 'Depth (mm)', 1, 600)}
                    </fieldset>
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
                    {number('thickness', 'Stock thickness (mm)', 0.5, 20, 0.01)}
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
                  </>}
                </SidebarSection>
              )}
              </>}
              {step === 'Construction' && automatic && !assembly && !placeholder && (
                <JointControls project={project} model={model} part={p} update={change}
                  canEdit={canEditJoint}
                  glues={panelGlues.map(glue => ({
                    id: glue.target,
                    name: t(model.byId.get(glue.target)!.part.name),
                    face: t(glue.targetFace === 1 ? 'Front face' : 'Back face'),
                    remove: canEditJoint(glue.target) ? () => change({...project,
                      faceGlues: project.faceGlues?.filter(joint => joint !== glue),
                    }) : undefined,
                  }))}>
                  {!p.glue && canGlue(piece) && !hasEditableGlue && !pickingGlue && (
                    <button onClick={() => startFaceGlue(piece)}>{t('Glue to face')}</button>
                  )}
                  {pickingGlue && <>
                    <p role="status">{t('Click a touching face in a Construction view.')}</p>
                    {glueCandidates(piece).map(joint => (
                      <button key={joint.target + joint.targetFace} onClick={() => saveFaceGlue(joint)}>
                        {t(model.byId.get(joint.target)!.part.name)} · {t(joint.targetFace === 1 ? 'Front face' : 'Back face')}
                      </button>
                    ))}
                    <button onClick={() => {setGlueSource(undefined); setMessage('');}}>{t('Cancel glue')}</button>
                  </>}
                </JointControls>
              )}
              {!linkedSource && <>
              {step === 'Construction' && (
                <SidebarSection title="Actions">
                  <div className="scene-fields">
                    {p.kind === 'cylinder' && !p.fastener && buttonSupport && (
                      <button
                        disabled={project.parts.length >= 60 || p.width > 593 || p.height > 593}
                        onClick={() => {
                          const ring = retainingRing(p, buttonSupport.part);
                          change({...project, parts: [...project.parts, ring]});
                          select(ring.id);
                        }}
                      >
                        {t('Add retaining ring')}
                      </button>
                    )}
                    {placeholder && !p.fastener && (
                      <button onClick={() => enterAssembly(p.id)}>{t('Edit placeholder')}</button>
                    )}
                    {!assembly && !automatic && !placeholder && <button onClick={() => setJointEditor(true)}>{t('Edit joints')}</button>}
                    {!assembly && !placeholder && (
                      <button onClick={() => setBending(true)}>
                        {t(p.bend ? 'Edit bend…' : 'Bend panel…')}
                      </button>
                    )}
                    {!assembly && !placeholder && <button onClick={() => setSplitting(true)}>{t('Split panel…')}</button>}
                    {(assembly || automatic || p.parent || placeholder) && !p.layer && (
                      <button disabled={copyExceedsLimit} onClick={() => duplicate()}>
                        {t(assembly ? 'Duplicate assembly' : 'Duplicate part')}
                      </button>
                    )}
                    {!placeholder && (
                      <button disabled={copyExceedsLimit} onClick={() => duplicate(true)}>
                        {t('Create linked clone')}
                      </button>
                    )}
                  </div>
                  {!assembly && <div className="scene-fields" ref={setConstructionActions} />}
                </SidebarSection>
              )}
              {step === 'Construction' && freeTransform && (
                <SidebarSection title="Position and rotation" initiallyOpen>
                  {p.kind !== 'shelf' && (
                    <label>
                      {t('Position relative to')}
                      <select value={positionParent(p) ?? ''} onChange={event => {
                        const next = withParent(piece, event.target.value || null);
                        if (next && next !== p) edit(next);
                      }}>
                        <option value="">{t('Scene origin')}</option>
                        {project.parts.filter(q => q.id === positionParent(p) || canParent(q)).map(q => (
                          <option key={q.id} value={q.id}>{t(q.name)}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="scene-fields">
                    {(['u', 'v', 'z', 'tiltX', 'tiltY', 'angle'] as const).map((axis, i) => {
                      const moving = freePosition(p, model);
                      const pose = moving.pose!;
                      const maximum = i < 3 ? 600 : 360;
                      const value = axis === 'u' || axis === 'v' || axis === 'angle' ? moving[axis] : pose[axis];
                      return <div key={axis} ref={axis === 'z' ? distanceField : undefined}><NumberField
                        label={t(['X (mm)', 'Y (mm)', 'Z (mm)', 'Rotate X (°)', 'Rotate Y (°)', 'Rotate Z (°)'][i])}
                        min={-maximum} max={maximum} step={i < 3 ? 0.5 : 1} value={value}
                        onChange={value => {
                          if (Math.abs(value) > maximum) return;
                          if (axis === 'u' || axis === 'v' || axis === 'angle') edit({...moving, [axis]: value});
                          else edit({...moving, pose: {...pose, [axis]: value}});
                        }} /></div>;
                    })}
                  </div>
                </SidebarSection>
              )}
              {step === 'Construction' && !assembly && !p.layer && (placeholder ? !!p.parent : !automatic || !!p.glue) && (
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
                            if (p.pose) {
                              const next = withParent(piece, target.id);
                              if (next && next !== p) edit(next);
                            } else edit({parent: target.id, u: 0, v: centerV(target.id), face: 1});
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
                      {p.kind === 'cylinder' && !p.fastener && !p.cutPanels && (buttonSupport || p.protrusion !== undefined) && (
                        <label className="mount-toggle">
                          <input type="checkbox" checked={p.protrusion !== undefined}
                            onChange={e => edit({pose: undefined, protrusion: e.target.checked ? Math.min(5, p.thickness) : undefined})} />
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
                        <p>{t('Opposite wall')} · {t(model.byId.get(p.opposite!)!.part.name)}</p>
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
                    !placeholder && <p>{t('The base rests on the work surface. Select another part to place it.')}</p>
                  )}
                </SidebarSection>
              )}
              {step !== 'Cut layout' && placeholder && !p.fastener && (
                <ScrewMountEditor key={p.id} board={p} update={(screwMount) => edit({screwMount})} />
              )}
              </>}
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
                  {!linkedSource && !assembly && !placeholder && (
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
                        (s) => s.face === -1 && clipScore(s, cutPiece.paths).length > 0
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
                        <p>{t('Blue marks score the front face. Red lines cut through the stock.')}</p>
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
              {step === 'Construction' && !linkedSource && !assembly && !placeholder && (
                <SidebarSection title="Veneer">
                  {() => <>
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
                            disabled={!panelFacePaths(piece, side).length}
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
                  {veneerSides.map(side => {
                    const openings = piece.veneerOpenings?.filter(opening => opening.faces[side]);
                    if (!openings?.length) return null;
                    return <fieldset key={side} className="veneer-openings">
                      <legend>{t(side === 'front' ? 'Front face openings' : 'Back face openings')}</legend>
                      {openings.map(opening => {
                        const face = opening.faces[side]!;
                        const source = t(model.byId.get(opening.source)!.part.name);
                        const multiple = piece.veneerOpenings!.some(other =>
                          other.source === opening.source && other.index !== opening.index);
                        const label = multiple ? source + ' ' + (opening.index + 1) : source;
                        const show = () => setFaceCue({id: p.id, side, opening: face.paths});
                        return <div key={JSON.stringify([opening.source, opening.index])} className="veneer-opening"
                          onPointerEnter={event => {if (event.pointerType !== 'touch') show();}}
                          onPointerLeave={() => setFaceCue(null)}>
                          <label>
                            <span>{label}</span>
                            <select aria-label={t('{name} · {side}', {name: label,
                              side: t(side === 'front' ? 'Front face' : 'Back face')})}
                              value={face.covered ? 'cover' : 'open'} onFocus={show} onBlur={() => setFaceCue(null)}
                              onChange={event => {
                                const veneerCovers = (project.veneerCovers ?? []).filter(cover => cover.panel !== p.id ||
                                  cover.source !== opening.source || cover.opening !== opening.index || cover.side !== side);
                                if (event.target.value === 'cover') {
                                  veneerCovers.push({panel: p.id, source: opening.source, opening: opening.index, side});
                                }
                                change({...project, veneerCovers});
                              }}>
                              <option value="open">{t('Keep open')}</option>
                              <option value="cover">{t('Cover with veneer')}</option>
                            </select>
                          </label>
                          {face.protrudes && <p className="veneer-opening-warning" role="status">
                            {t('{other} protrudes through this veneer face.', {other: source})}
                          </p>}
                        </div>;
                      })}
                    </fieldset>;
                  })}
                  </>}
                </SidebarSection>
              )}
              {message && <p role="status">{t(message)}</p>}
            </aside>
            {step === 'Construction' ? sceneViews : renderCutLayout()}
          </>
        )}
      </div>
    </div>
  );
}
