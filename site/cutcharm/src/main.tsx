import { t } from './i18n';
import { useLanguage } from '../../shared/locale';
import { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, type PointerEvent as ReactPointerEvent, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    initial, scoreLayer, woodLayer, layerFillPattern, parseProject, uid, hasResizableAxes, shapeAspect,
    MIN_SHAPE_SIZE, MAX_SHAPE_SIZE, WOOD_LIMIT, DEFAULT_WASTE_RELIEF, DEFAULT_STAND, type StandingBase, type Paths,
    type Project, type Layer, type ShapeLayer, type WoodLayer, type Bridge, type Point, type WasteRelief,
} from './model';
import { boolean, components, fit as fitOutline, pathData, svgExport, cutLayout, layerOutline, bounds, patternOrigin, patternCenters, transform } from './geometry';
import { textPaths } from './import';
import { Preview } from './Preview';
import { perimeter } from './perimeter';
import { useGeometry, bridgeSuggestions } from './useGeometry';
import { LayerStack, LayerProperties, WoodProperties, Num, type LayerDrop } from './EditorControls';
import { traceLayer } from './TraceImport';
import type { ModelFiles, ModelSelection } from '../../shared/model-recipe';
import type { TracedArtwork, VectorizationSettings } from '../../shared/TraceDialog';
import type { ModelTrace } from './ModelTrace';
import { FirstOrnamentGuide, guideSteps } from './FirstOrnamentGuide';
import { ProjectToolbar } from './ProjectToolbar';
import { ConnectionIssues, CutLayoutControls } from './WorkflowControls';
import { WorkspaceTabs } from '../../shared/WorkspaceTabs';
import { mountHeader } from '../../shared/header.js';
import { mountFooter } from '../../shared/footer.js';
import '../../shared/editor-header.css';
import './style.css';

const ModelSelector = lazy(() => import('../../shared/ModelSelector'));
const ShapePicker = lazy(() => import('../../shared/ShapePicker'));
const brandMark = new URL('./ornament-mark.svg', import.meta.url).href;
const recoveryKey = 'playground-ornament-v2';
const recoveryDirtyKey = 'cutcharm.recoveryDirty';
const defaultFrame = { x: -75, y: -75, w: 150, h: 150 };
const defaultCamera = { zoom: 1, offset: { X: 0, Y: 0 } };
const defaultCameras = { material: defaultCamera, cut: defaultCamera, top: defaultCamera };
const workflow = [
    { id: 'material', label: 'Design' }, { id: 'cut', label: 'Cut layout' },
] as const;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const arrows: Record<string, Point> = {
    ArrowLeft: { X: -1, Y: 0 }, ArrowRight: { X: 1, Y: 0 },
    ArrowUp: { X: 0, Y: -1 }, ArrowDown: { X: 0, Y: 1 },
};
type View = typeof workflow[number]['id'];
const compactWorkspace = '(max-width: 800px)';
type Drag = { project: Project; pointer: number; moved: boolean } & (
    { kind: 'stand'; top: boolean; start: Point } |
    { kind: 'loop'; start: Point; track: ReturnType<typeof perimeter> } |
    { kind: 'bridge'; start: Point; woodId: string; bridge: Bridge; endpoint: 'a' | 'b' } |
    { kind: 'pattern'; start: Point; layer: ShapeLayer } |
    { kind: 'layer'; start: Point; layer: Layer; mode: 'move' | 'rotate' | 'scale'; alignment?: { offset: Point; target: Point } }
);

function load(): { project: Project; checkpoint: string | null } {
    try {
        const value = localStorage.getItem(recoveryKey);
        if (value) {
            const project = parseProject(value);
            return { project, checkpoint: localStorage.getItem(recoveryDirtyKey) === 'true' ? null : JSON.stringify(project) };
        }
    } catch { /* A corrupt local copy should not block the editor. */ }
    const project = initial();
    return { project, checkpoint: JSON.stringify(project) };
}

function download(text: string, filename: string, type: string) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function center(paths: Point[][]): Point {
    const b = bounds(paths);
    return { X: b.x + b.w / 2, Y: b.y + b.h / 2 };
}

function changeWood(project: Project, id: string, changes: Partial<WoodLayer>): Project {
    return { ...project, woods: project.woods.map(wood => wood.id === id ? { ...wood, ...changes } : wood) };
}

function changeLayer(project: Project, layer: Layer): Project {
    const wood = project.woods.find(wood => wood.layers.some(item => item.id === layer.id));
    return wood ? changeWood(project, wood.id, { layers: wood.layers.map(item => item.id === layer.id ? layer : item) }) : project;
}

function App({ toolbar }: { toolbar: HTMLElement }) {
    useLanguage();
    const [recovery] = useState(load);
    const [p, setP] = useState(recovery.project);
    const checkpoint = useRef(recovery.checkpoint);
    const [woodId, setWoodId] = useState(() => p.woods.at(-1)!.id);
    const [selected, setSelected] = useState<string | null>(() => p.woods.at(-1)!.layers.at(-1)?.id ?? null);
    const [selectedBridge, setSelectedBridge] = useState<string | null>(null);
    const [editingBridge, setEditingBridge] = useState(false);
    const [compact, setCompact] = useState(() => matchMedia(compactWorkspace).matches);
    const [deferInspector, setDeferInspector] = useState(false);
    const [view, setView] = useState<View>('material');
    const [guide, setGuide] = useState<number | null>(null);
    const [layersExpanded, setLayersExpanded] = useState(true);
    const guideTrigger = useRef<HTMLElement | null>(null);
    const closeGuide = useCallback(() => {
        setGuide(null);
        guideTrigger.current?.focus({ preventScroll: true });
    }, []);
    function guideTo(index: number) {
        setStandView('front');
        const step = guideSteps[index];
        selectView(step.view);
        setShowPreview(false);
        if (step.id === 'stack' || step.id === 'fill') setLayersExpanded(true);
        setGuide(index);
    }
    const [showPreview, setShowPreview] = useState(false);
    const [selectedIssue, setSelectedIssue] = useState<number>();
    const [previewUnavailable, setPreviewUnavailable] = useState(false);
    const [sway, setSway] = useState(true);
    const [message, setMessage] = useState<string | { key: string; count: number }>('');
    const notice = typeof message === 'string' ? t(message) : t(message.key, { count: message.count });
    const [proposals, setProposals] = useState<Bridge[]>([]);
    const [bridgeStart, setBridgeStart] = useState<Point | null>(null);
    const [drawingBridge, setDrawingBridge] = useState(false);
    const [frame, setFrame] = useState(defaultFrame);
    const [canvasAspect, setCanvasAspect] = useState(1);
    const [cameras, setCameras] = useState(defaultCameras);
    const [standView, setStandView] = useState<'front' | 'top'>('front');
    const [pickingBase, setPickingBase] = useState(false);
    const stand = p.stand ?? DEFAULT_STAND;
    const planView = view === 'material' && stand.enabled && standView === 'top';
    const cameraKey = planView ? 'top' : view;
    const camera = cameras[cameraKey];
    const setCamera = useCallback((update: SetStateAction<typeof defaultCamera>) =>
        setCameras(previous => ({ ...previous, [cameraKey]: typeof update === 'function' ? update(previous[cameraKey]) : update })), [cameraKey]);
    const [panMode, setPanMode] = useState(false);
    const [spaceHeld, setSpaceHeld] = useState(false);
    const [panning, setPanning] = useState(false);
    const [guides, setGuides] = useState<Partial<Point>>({});
    const [searchingBridges, setSearchingBridges] = useState(false);
    const [pickerMaterialId, setPickerMaterialId] = useState<string>();
    const [modelImport, setModelImport] = useState<{ materialId: string; trace: ModelTrace }>();
    const modelFiles = useRef(new Map<string, ModelFiles>());
    const undo = useRef<Project[]>([]), redo = useRef<Project[]>([]);
    const svg = useRef<SVGSVGElement>(null);
    const canvasHost = useRef<HTMLDivElement>(null);
    const workspace = useRef<HTMLDivElement>(null);
    const connections = useRef<HTMLDetailsElement>(null);
    const propertiesSheet = useRef<HTMLDialogElement>(null);
    const drag = useRef<Drag | null>(null);
    const panDrag = useRef<{ pointer: number; start: Point; offset: Point; units: number; deselectOnClick: boolean; moved: boolean } | null>(null);
    const fitPending = useRef(true);
    const projectFile = useRef<HTMLInputElement>(null);
    const current = useRef(p);
    current.current = p;

    const activeWood = p.woods.find(wood => wood.id === selected || wood.layers.some(layer => layer.id === selected)) ??
        p.woods.find(wood => wood.id === woodId) ?? p.woods.at(-1)!;
    const activeWoodRef = useRef(activeWood.id);
    activeWoodRef.current = activeWood.id;
    const pickerMaterial = p.woods.find(wood => wood.id === pickerMaterialId);
    const chosen = activeWood.layers.find(layer => layer.id === selected);
    const chosenWood = activeWood.id === selected ? activeWood : undefined;
    const chosenModelTrace = chosen && p.modelTraces?.find(trace => Object.values(trace.layers).includes(chosen.id));
    const chosenBridge = activeWood.bridges.find(bridge => bridge.id === selectedBridge);
    const showInspector = view === 'material' && !planView && !deferInspector && !!(chosen || chosenWood || chosenBridge);
    const layerCount = p.woods.reduce((sum, wood) => sum + wood.layers.length, 0);
    const bridgeCount = p.woods.reduce((sum, wood) => sum + wood.bridges.length, 0);
    const { result: r, pending, error } = useGeometry(p);
    const layout = useMemo(() => r && cutLayout(p.woods, r), [p.woods, r]);
    const viewport = planView ? { x: -stand.width / 2, y: -stand.depth / 2, w: stand.width, h: stand.depth } : view === 'cut' ? layout?.bounds ?? defaultFrame : frame;
    const baseSpan = view !== 'material'
        ? Math.max(viewport.w / Math.max(1, canvasAspect), viewport.h / Math.max(1, 1 / canvasAspect), 24) * 1.22
        : Math.max(viewport.w, viewport.h, 24) * 1.22;
    const activeCut = r?.woods.find(wood => wood.id === activeWood.id);
    const wasteRelief = p.wasteRelief ?? DEFAULT_WASTE_RELIEF;
    const hanging = p.hanger ? r?.hanging : null;
    const preview3d = view === 'material' && showPreview;
    const track = useMemo(() => hanging && perimeter(hanging.track), [hanging]);
    const loopPosition = p.hangerPosition ?? hanging?.position ?? 0;
    const showLoop = track && view === 'material' && p.hangerMode === 'manual' && !drawingBridge;
    const loopPoint = showLoop && p.hangerPosition !== undefined ? track.at(loopPosition) : hanging?.pivot;
    const tilt = (hanging?.angle ?? 0) * 180 / Math.PI;
    const angle = Math.abs(tilt).toFixed(1);
    const resting = Math.abs(tilt) < .1 ? t("Hangs upright") : t(tilt > 0 ? "Hangs {angle}° counterclockwise" : "Hangs {angle}° clockwise", { angle });
    const visibleLayers = useMemo(() => p.woods.filter(wood => wood.visible).flatMap(wood => wood.layers.filter(layer => layer.visible)), [p.woods]);
    const outlines = useMemo(() => new Map(visibleLayers.map(layer => [layer.id, layerOutline(layer)])), [visibleLayers]);
    const selectedOutline = chosen && outlines.get(chosen.id);
    const resizeInLocalAxes = hasResizableAxes(chosen);
    const selectionTransform = resizeInLocalAxes ? `translate(${chosen.x} ${chosen.y}) rotate(${chosen.rotation})` : undefined;
    const selectedBounds = selectedOutline?.length ? resizeInLocalAxes
        ? { x: -chosen.size / 2, y: -chosen.size * chosen.aspect / 2, w: chosen.size, h: chosen.size * chosen.aspect }
        : bounds(selectedOutline) : undefined;
    const patterned = selectedOutline && chosen?.type === 'shape' && layerFillPattern(chosen) ? chosen : null;
    const centers = useMemo(() => patterned ? patternCenters(patterned) : [], [patterned]);

    function remember(previous: Project) {
        undo.current.push(previous);
        if (undo.current.length > 80) undo.current.shift();
        redo.current = [];
    }

    function previewEdit(next: Project) {
        setP(next);
        setProposals([]);
        setSelectedIssue(undefined);
    }

    function update(next: Project) {
        remember(p);
        previewEdit(next);
    }

    const patch = (changes: Partial<Project>) => update({ ...p, ...changes });
    const patchStand = (changes: Partial<StandingBase>) => patch({ stand: { ...stand, ...changes } });
    function chooseBase(paths: Paths) {
        setPickingBase(false);
        const parts = components(paths);
        if (parts.length !== 1 || parts[0].flat().length > 20000)
            return setMessage('Choose a connected base shape.');
        patchStand({ outline: fitOutline(parts[0], 100) });
        setMessage('');
    }
    function chooseBaseArtwork(art: TracedArtwork) {
        chooseBase(art.regions.reduce<Paths>((out, region) => boolean(out, region.paths), []));
    }
    const patchWood = (changes: Partial<WoodLayer>) => update(changeWood(p, activeWood.id, changes));
    const edit = (layer: Layer) => update(changeLayer(p, layer));

    function selectLayer(id: string | null) {
        const wood = p.woods.find(wood => wood.id === id || wood.layers.some(layer => layer.id === id));
        if (wood) {
            setWoodId(wood.id);
            if (wood.id !== activeWood.id) {
                setProposals([]);
                setDrawingBridge(false);
                setBridgeStart(null);
            }
        }
        setSelected(id);
        setSelectedBridge(null);
        setEditingBridge(false);
        setSelectedIssue(undefined);
    }

    function selectBridge(id: string) {
        setSelected(null);
        setSelectedBridge(id);
        setEditingBridge(false);
        setSelectedIssue(undefined);
    }

    function deleteBridge(id: string) {
        const sheetWasOpen = propertiesSheet.current?.open;
        if (sheetWasOpen) propertiesSheet.current?.close();
        patchWood({ bridges: activeWood.bridges.filter(bridge => bridge.id !== id) });
        selectLayer(null);
        if (sheetWasOpen) focusDrawing();
    }

    function applyHistory(back: boolean) {
        const source = back ? undo.current : redo.current;
        const destination = back ? redo.current : undo.current;
        const next = source.pop();
        if (!next) return;
        destination.push(p);
        previewEdit(next);
        setMessage('');
    }

    function act(action: () => void) {
        try {
            action();
            setMessage('');
        } catch (error) {
            setMessage((error as Error).message);
        }
    }

    const saveRecovery = useCallback(() => {
        try {
            const text = JSON.stringify(current.current);
            localStorage.setItem(recoveryKey, text);
            if (text === checkpoint.current) localStorage.removeItem(recoveryDirtyKey);
            else localStorage.setItem(recoveryDirtyKey, 'true');
        } catch { setMessage('Local recovery could not save. Use Save project to keep your work.'); }
    }, []);

    useEffect(() => {
        const timer = setTimeout(saveRecovery, 300);
        window.addEventListener('pagehide', saveRecovery);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('pagehide', saveRecovery);
        };
    }, [p, saveRecovery]);

    useEffect(() => {
        if (pending || drag.current || editingBridge || !r?.detachedBridgeIds.length) return;
        const detached = new Set(r.detachedBridgeIds);
        // The geometry edit already has an undo entry. Keep bridge cleanup in that same edit.
        setP(project => project === p ? { ...project, woods: project.woods.map(wood => wood.bridges.some(bridge => detached.has(bridge.id))
            ? { ...wood, bridges: wood.bridges.filter(bridge => !detached.has(bridge.id)) } : wood) } : project);
        if (selectedBridge && detached.has(selectedBridge)) setSelectedBridge(null);
        setMessage(detached.size === 1 ? 'Removed a detached bridge.' : { key: "Removed {count} detached bridges.", count: detached.size });
    });

    function fitDesign() {
        const visible = [...outlines.values()].flat();
        setFrame(visible.length ? bounds([...visible, ...(r?.material ?? [])]) : defaultFrame);
        setCameras(previous => ({ ...previous, material: defaultCamera }));
    }

    function fit() {
        if (view === 'material' && !planView) fitDesign();
        else setCamera(defaultCamera);
    }

    useEffect(() => {
        if (fitPending.current && !pending && r) {
            fitDesign();
            fitPending.current = false;
        }
    }, [r, pending, outlines]);

    const zoomBy = useCallback((factor: number, anchor: Point = { X: 0, Y: 0 }) => {
        setCamera(previous => {
            const zoom = clamp(previous.zoom * factor, .25, 12);
            const delta = baseSpan * (1 / previous.zoom - 1 / zoom);
            return { zoom, offset: { X: previous.offset.X + anchor.X * delta, Y: previous.offset.Y + anchor.Y * delta } };
        });
    }, [baseSpan, setCamera]);

    useEffect(() => {
        const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
            if (width > 0 && height > 0) setCanvasAspect(width / height);
        });
        observer.observe(canvasHost.current!);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const node = svg.current;
        if (!node || preview3d) return;
        const wheel = (event: WheelEvent) => {
            event.preventDefault();
            if (drag.current || panDrag.current) return;
            const box = node.getBoundingClientRect();
            const side = Math.min(box.width, box.height);
            if (!side) return;
            const anchor = { X: (event.clientX - box.left - box.width / 2) / side, Y: (event.clientY - box.top - box.height / 2) / side };
            const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? side : 1);
            zoomBy(Math.exp(clamp(-pixels * .002, -1, 1)), anchor);
        };
        node.addEventListener('wheel', wheel, { passive: false });
        return () => node.removeEventListener('wheel', wheel);
    }, [preview3d, view, zoomBy]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const editing = event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable],dialog[open],.ornament-guide');
            if (event.defaultPrevented || editing || pickerMaterial || modelImport || document.querySelector('dialog[open]')) return;
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                applyHistory(!event.shiftKey);
                return;
            }
            if (event.code === 'Space' && !preview3d && !(event.target instanceof Element && event.target.closest('button,a,summary'))) {
                event.preventDefault();
                setSpaceHeld(true);
                return;
            }
            if (planView) return;
            if (view === 'material' && (chosenBridge || chosen) && !drag.current && !drawingBridge &&
                (event.key === 'Delete' || event.key === 'Backspace')) {
                event.preventDefault();
                if (chosenBridge) deleteBridge(chosenBridge.id);
                else deleteSelection();
                return;
            }
            const delta = arrows[event.key];
            if (!delta || !activeWood.visible || !chosen?.visible || view !== 'material' || preview3d ||
                drag.current || drawingBridge || event.altKey || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            const step = event.shiftKey ? 5 : .5;
            edit({ ...chosen, x: clamp(chosen.x + delta.X * step, -400, 400), y: clamp(chosen.y + delta.Y * step, -400, 400) });
        };
        const onKeyUp = (event: KeyboardEvent) => { if (event.code === 'Space') setSpaceHeld(false); };
        const onBlur = () => setSpaceHeld(false);
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('keyup', onKeyUp);
            window.removeEventListener('blur', onBlur);
        };
    });

    useLayoutEffect(() => {
        // The guide scrolls its highlighted control into view when switching tabs.
        if (guide === null) workspace.current?.scrollTo(0, 0);
    }, [view]);

    useEffect(() => {
        const query = matchMedia(compactWorkspace);
        const sync = () => {
            setCompact(query.matches);
            setEditingBridge(false);
        };
        sync();
        query.addEventListener('change', sync);
        return () => query.removeEventListener('change', sync);
    }, []);

    function selectView(next: View) {
        if (next === view) return;
        if (guide !== null) setGuide(guideSteps.findIndex(step => step.view === next));
        setView(next);
        setShowPreview(false);
        setEditingBridge(false);
        setDrawingBridge(false);
        setBridgeStart(null);
    }

    const fallbackTo2d = useCallback(() => {
        setPreviewUnavailable(true);
        setShowPreview(false);
        setMessage('3D preview needs WebGL.');
    }, []);

    function sharedIssueMaterial(index: number | undefined) {
        const group = index === undefined ? undefined : r?.assembly[index];
        return group?.materialIds.find(id =>
            r?.assembly.some(neighbor => neighbor !== group && neighbor.materialIds.includes(id)));
    }

    function locateIssue(index: number) {
        setStandView('front');
        const group = r?.assembly[index];
        if (!group) return;
        const materialId = sharedIssueMaterial(index) ?? group.materialIds[0];
        selectLayer(null);
        setWoodId(materialId);
        if (materialId !== activeWood.id) setProposals([]);
        setDrawingBridge(false);
        setBridgeStart(null);
        setSelectedIssue(index);
        setShowPreview(false);
        fitDesign();
    }

    function openConnections() {
        selectView('material');
        if (r && r.assembly.length > 1) locateIssue(selectedIssue ?? 1);
        requestAnimationFrame(() => {
            const panel = connections.current;
            if (!panel) return;
            panel.open = true;
            panel.querySelector('summary')?.focus({ preventScroll: true });
            panel.scrollIntoView({ block: 'nearest' });
        });
    }

    function focusDrawing() {
        requestAnimationFrame(() => {
            svg.current?.focus({ preventScroll: true });
            svg.current?.scrollIntoView({ block: 'nearest' });
        });
    }

    function toggleBridgeDrawing() {
        setDrawingBridge(!drawingBridge);
        setBridgeStart(null);
        setPanMode(false);
        if (!drawingBridge) {
            setStandView('front');
            setShowPreview(false);
            focusDrawing();
        }
    }

    function newProject(next: Project) {
        setStandView('front');
        setPickerMaterialId(undefined);
        checkpoint.current = JSON.stringify(next);
        fitPending.current = true;
        update(next);
        const wood = next.woods.at(-1)!;
        setWoodId(wood.id);
        setSelected(wood.layers.at(-1)?.id ?? null);
        setSelectedBridge(null);
        setDeferInspector(false);
        setEditingBridge(false);
        setDrawingBridge(false);
        setBridgeStart(null);
        setCameras(defaultCameras);
        setShowPreview(false);
        selectView('material');
        setMessage('');
    }

    function appendLayers(layers: Layer[], materialId: string) {
        setStandView('front');
        if (layerCount + layers.length > 40) throw Error('This project has reached the 40-shape limit.');
        const destination = p.woods.find(wood => wood.id === materialId);
        if (!destination) throw Error('The destination material layer is no longer available.');
        update(changeWood(p, materialId, { layers: [...destination.layers, ...layers] }));
        setWoodId(materialId);
        selectLayer(layers[0].id);
        selectView('material');
        if (!layerCount) fitPending.current = true;
    }

    function append(layer: Layer, materialId = activeWood.id) {
        appendLayers([layer], materialId);
    }

    function applyModelTrace(materialId: string, selection: ModelSelection, artwork: TracedArtwork,
        vectorization: VectorizationSettings, previous?: ModelTrace) {
        if (!p.woods.some(wood => wood.id === materialId)) throw Error('The destination material layer is no longer available.');
        const knownLayers = new Map(p.woods.flatMap(wood => wood.layers.map(layer => [layer.id, layer] as const)));
        const replacements = new Map<string, Layer>();
        const additions: Layer[] = [];
        const related: Record<string, string> = {};
        for (const region of artwork.regions) {
            const generated = traceLayer(artwork, region);
            const id = previous?.layers[region.key];
            const existing = id ? knownLayers.get(id) : undefined;
            if (existing?.type === 'shape' && generated.type === 'shape') {
                const size = clamp(existing.size * generated.size / previous!.vectorization.settings.size, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE);
                replacements.set(existing.id, { ...existing, size, paths: generated.paths, svgViewBox: generated.svgViewBox });
                related[region.key] = existing.id;
            } else if (existing?.type === 'score' && generated.type === 'score') {
                replacements.set(existing.id, { ...existing, paths: generated.paths });
                related[region.key] = existing.id;
            } else {
                additions.push(generated);
                related[region.key] = generated.id;
            }
        }
        const replaced = new Set(previous ? Object.values(previous.layers) : []);
        const woods = p.woods.map(wood => ({
            ...wood,
            layers: [
                ...wood.layers.flatMap(layer => {
                    const next = replacements.get(layer.id);
                    return next ? [next] : replaced.has(layer.id) ? [] : [layer];
                }),
                ...(wood.id === materialId ? additions : []),
            ],
        }));
        const visibleIds = new Set(woods.flatMap(wood => wood.layers.map(layer => layer.id)));
        if (visibleIds.size > 40) throw Error('This project has reached the 40-shape limit.');
        const traces = p.modelTraces?.filter(trace => trace !== previous && Object.values(trace.layers).some(id => visibleIds.has(id))) ?? [];
        // Each revision keeps its source association so Undo restores the previous import settings and file.
        const id = uid();
        traces.push({ id, model: selection.recipe, vectorization, layers: related });
        if (selection.files) modelFiles.current.set(id, selection.files);
        update({ ...p, woods, modelTraces: traces });
        setWoodId(materialId);
        selectLayer(Object.values(related)[0]);
        setModelImport(undefined);
        setPickerMaterialId(undefined);
        selectView('material');
        if (!previous) fitPending.current = true;
    }

    function addWood() {
        if (p.woods.length >= WOOD_LIMIT) return;
        let number = p.woods.length + 1;
        while (p.woods.some(wood => wood.name === t("Material {count}", { count: number }))) number++;
        const wood = { ...woodLayer(t("Material {count}", { count: number })), color: p.woods.length % 2 ? '#925e3d' : '#e4c28c' };
        patch({ woods: [...p.woods, wood] });
        selectLayer(wood.id);
        setWoodId(wood.id);
        setDrawingBridge(false);
        setBridgeStart(null);
    }

    function placeLayer(id: string, target: LayerDrop) {
        const destination = p.woods.find(wood => wood.id === target.woodId);
        if (!destination || id === target.layerId || id === destination.id) return;
        const movingWood = p.woods.find(wood => wood.id === id);
        if (movingWood) {
            const woods = p.woods.filter(wood => wood !== movingWood);
            woods.splice(woods.indexOf(destination) + (target.after ? 0 : 1), 0, movingWood);
            if (woods.some((wood, index) => wood !== p.woods[index])) patch({ woods });
            selectLayer(id);
            return;
        }
        const source = p.woods.find(wood => wood.layers.some(layer => layer.id === id));
        const moved = source?.layers.find(layer => layer.id === id);
        if (!moved) return;
        const layers = destination.layers.filter(layer => layer.id !== id);
        const index = target.layerId ? layers.findIndex(layer => layer.id === target.layerId) : layers.length;
        if (index < 0) return;
        layers.splice(index + (target.layerId && !target.after ? 1 : 0), 0, moved);
        if (source === destination && layers.every((layer, i) => layer === source.layers[i])) return;
        patch({ woods: p.woods.map(wood => wood === destination ? { ...wood, layers } : wood === source ?
            { ...wood, layers: wood.layers.filter(layer => layer.id !== id) } : wood) });
        selectLayer(id);
        setWoodId(destination.id);
        setDrawingBridge(false);
        setBridgeStart(null);
    }

    function setVisibility(id: string, visible: boolean) {
        if (p.woods.some(wood => wood.id === id)) update(changeWood(p, id, { visible }));
        else {
            const layer = p.woods.flatMap(wood => wood.layers).find(layer => layer.id === id);
            if (layer) edit({ ...layer, visible });
        }
    }

    function deleteSelection(id = selected) {
        const owner = p.woods.find(wood => wood.layers.some(layer => layer.id === id));
        if (owner) {
            update(changeWood(p, owner.id, { layers: owner.layers.filter(layer => layer.id !== id) }));
            if (id !== selected) return;
        }
        else if (chosenWood && p.woods.length > 1) {
            const woods = p.woods.filter(wood => wood !== activeWood);
            patch({ woods, stand: p.stand && { ...p.stand, tabLayer: stand.tabLayer === activeWood.id ? undefined : stand.tabLayer, baseLayer: stand.baseLayer === activeWood.id ? undefined : stand.baseLayer }, hangerLayerId: p.hangerLayerId === activeWood.id ? undefined : p.hangerLayerId });
            setWoodId(woods.at(-1)!.id);
        } else return;
        selectLayer(null);
        setDrawingBridge(false);
        setBridgeStart(null);
    }

    async function openProject(input: HTMLInputElement) {
        const source = input.files?.[0];
        input.value = '';
        if (!source) return;
        try {
            const next = parseProject(await source.text());
            if (p !== current.current) throw Error('The project changed while the file was opening. Choose the file again.');
            newProject(next);
            setMessage('Project opened.');
        } catch (error) {
            setMessage((error as Error).message);
        }
    }

    function canvasPoint(e: ReactPointerEvent) {
        const inverse = svg.current!.getScreenCTM()!.inverse();
        const cursor = new DOMPoint(e.clientX, e.clientY).matrixTransform(inverse);
        return { X: cursor.x, Y: cursor.y };
    }

    function startPan(e: ReactPointerEvent<SVGSVGElement>, deselectOnClick = false) {
        e.preventDefault();
        e.currentTarget.focus();
        panDrag.current = { pointer: e.pointerId, start: { X: e.clientX, Y: e.clientY }, offset: camera.offset,
            units: 1 / Math.abs(e.currentTarget.getScreenCTM()!.a), deselectOnClick, moved: false };
        if (!deselectOnClick) setPanning(true);
        e.currentTarget.setPointerCapture(e.pointerId);
    }

    function pointerDown(e: ReactPointerEvent<SVGSVGElement>) {
        if (drag.current || panDrag.current || (e.button !== 0 && e.button !== 1)) return;
        if (e.button === 1 || spaceHeld || panMode || view !== 'material' || planView) return startPan(e);
        if (drawingBridge) {
            if (pending || !activeCut) return;
            const point = canvasPoint(e);
            if (!bridgeStart) setBridgeStart(point);
            else {
                patchWood({ bridges: [...activeWood.bridges, { id: uid(), a: bridgeStart, b: point, width: p.bridgeWidth }] });
                setBridgeStart(null);
                setDrawingBridge(false);
            }
            return;
        }
        e.currentTarget.focus();
        const target = e.target instanceof Element ? e.target : null;
        const bridgeId = target?.closest('[data-canvas-bridge]')?.getAttribute('data-canvas-bridge');
        if (bridgeId) {
            selectBridge(bridgeId);
            return;
        }
        const hit = target?.closest('[data-canvas-layer]')?.getAttribute('data-canvas-layer');
        const layer = visibleLayers.find(item => item.id === hit);
        if (!layer) return startPan(e, true);
        // Keep the drawing under the pointer until the gesture is finished.
        if (!compact && !showInspector) setDeferInspector(true);
        selectLayer(layer.id);

        const below = visibleLayers.slice(0, visibleLayers.indexOf(layer)).reverse().find(item => item.type === 'shape');
        const origin = center(outlines.get(layer.id) ?? []);
        const alignment = below ? { offset: { X: origin.X - layer.x, Y: origin.Y - layer.y }, target: center(outlines.get(below.id) ?? []) } : undefined;
        drag.current = { kind: 'layer', project: p, pointer: e.pointerId, moved: false, start: canvasPoint(e), layer, mode: 'move', alignment };
        e.currentTarget.setPointerCapture(e.pointerId);
    }

    function startStand(e: ReactPointerEvent<SVGElement>) {
        if (pending || drag.current || panDrag.current || e.button !== 0 || panMode || spaceHeld) return;
        e.stopPropagation();
        svg.current!.focus();
        svg.current!.setPointerCapture(e.pointerId);
        drag.current = { kind: 'stand', top: planView, project: p, pointer: e.pointerId, moved: false, start: canvasPoint(e) };
    }

    function startLoop(e: ReactPointerEvent<SVGCircleElement>) {
        if (!track || !loopPoint || pending || e.button !== 0 || drag.current || panDrag.current || panMode || spaceHeld) return;
        e.stopPropagation();
        const cursor = canvasPoint(e);
        drag.current = { kind: 'loop', project: p, pointer: e.pointerId, moved: false, track, start: { X: cursor.X - loopPoint.X, Y: cursor.Y - loopPoint.Y } };
        svg.current!.setPointerCapture(e.pointerId);
    }

    function startTransform(e: ReactPointerEvent<SVGCircleElement>, mode: 'rotate' | 'scale') {
        if (!chosen || drag.current || panDrag.current || e.button !== 0 || panMode || spaceHeld) return;
        e.stopPropagation();
        svg.current!.focus();
        svg.current!.setPointerCapture(e.pointerId);
        drag.current = { kind: 'layer', layer: chosen, project: p, pointer: e.pointerId, moved: false, start: canvasPoint(e), mode };
    }

    function startPatternDrag(e: ReactPointerEvent<SVGCircleElement>) {
        if (!patterned || drag.current || panDrag.current || e.button !== 0 || panMode || spaceHeld) return;
        e.stopPropagation();
        svg.current!.focus();
        svg.current!.setPointerCapture(e.pointerId);
        drag.current = { kind: 'pattern', layer: patterned, project: p, pointer: e.pointerId, moved: false, start: canvasPoint(e) };
    }

    function startBridgeDrag(e: ReactPointerEvent<SVGCircleElement>, bridge: Bridge, endpoint: 'a' | 'b') {
        if (drag.current || panDrag.current || e.button !== 0 || panMode || spaceHeld) return;
        e.stopPropagation();
        svg.current!.focus();
        svg.current!.setPointerCapture(e.pointerId);
        drag.current = { kind: 'bridge', woodId: activeWood.id, bridge, endpoint, project: p, pointer: e.pointerId, moved: false, start: canvasPoint(e) };
    }

    function pointerMove(e: ReactPointerEvent<SVGSVGElement>) {
        const pan = panDrag.current;
        if (pan?.pointer === e.pointerId) {
            const dx = e.clientX - pan.start.X, dy = e.clientY - pan.start.Y;
            if (pan.deselectOnClick && !pan.moved && Math.hypot(dx, dy) < 4) return;
            if (!pan.moved) setPanning(true);
            pan.moved = true;
            const offset = { X: pan.offset.X - dx * pan.units, Y: pan.offset.Y - dy * pan.units };
            setCamera(previous => ({ ...previous, offset }));
            return;
        }
        const gesture = drag.current;
        if (!gesture || gesture.pointer !== e.pointerId) return;
        const point = canvasPoint(e);
        const dx = point.X - gesture.start.X, dy = point.Y - gesture.start.Y;
        gesture.moved = true;
        if (gesture.kind === 'stand') {
            const original = gesture.project.stand!;
            const delta = gesture.top ? { slotX: clamp(original.slotX + dx, -200, 200), slotY: clamp(original.slotY + dy, -200, 200) }
                : { tabOffset: clamp(original.tabOffset + dx, -400, 400) };
            previewEdit({ ...gesture.project, stand: { ...original, ...delta } });
            return;
        }
        if (gesture.kind === 'loop') {
            previewEdit({ ...gesture.project, hangerPosition: gesture.track.nearest({ X: dx, Y: dy }) });
            return;
        }
        if (gesture.kind === 'bridge') {
            const { bridge, endpoint, project, woodId } = gesture;
            const origin = bridge[endpoint];
            const moved = { ...bridge, [endpoint]: { X: clamp(origin.X + dx, -500, 500), Y: clamp(origin.Y + dy, -500, 500) } };
            const wood = project.woods.find(item => item.id === woodId)!;
            previewEdit(changeWood(project, woodId, { bridges: wood.bridges.map(item => item.id === bridge.id ? moved : item) }));
            return;
        }
        const replaceDragged = (next: Layer) => previewEdit(changeLayer(gesture.project, next));
        if (gesture.kind === 'pattern') {
            const layer = gesture.layer;
            const offset = transform([[{ X: dx, Y: dy }]], { x: 0, y: 0, rotation: -layer.rotation })[0][0];
            const origin = patternOrigin(layer);
            replaceDragged({ ...layer, patternX: clamp(origin.X + offset.X, -400, 400), patternY: clamp(origin.Y + offset.Y, -400, 400) });
            return;
        }
        if (gesture.mode !== 'move') {
            const layer = gesture.layer;
            const u = { X: gesture.start.X - layer.x, Y: gesture.start.Y - layer.y };
            const v = { X: point.X - layer.x, Y: point.Y - layer.y };
            if (gesture.mode === 'rotate') {
                const turn = (Math.atan2(v.Y, v.X) - Math.atan2(u.Y, u.X)) * 180 / Math.PI;
                replaceDragged({ ...layer, rotation: clamp(layer.rotation + turn, -360, 360) });
            } else if (hasResizableAxes(layer) && layer.uniformScaling === false) {
                const delta = transform([[{ X: dx, Y: dy }]], { x: 0, y: 0, rotation: -layer.rotation })[0][0];
                const size = clamp(layer.size + 2 * delta.X, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE);
                const height = layer.size * layer.aspect + 2 * delta.Y;
                replaceDragged({ ...layer, size, aspect: shapeAspect(size, height) });
            } else {
                const factor = Math.hypot(v.X, v.Y) / Math.max(.1, Math.hypot(u.X, u.Y));
                replaceDragged(layer.type === 'shape' ? { ...layer, size: clamp(layer.size * factor, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE) } :
                    { ...layer, scale: clamp(layer.scale * factor, .05, 4) });
            }
            return;
        }
        let x = gesture.layer.x + dx, y = gesture.layer.y + dy;
        const lines: Partial<Point> = {};
        if (gesture.alignment && !e.altKey) {
            const { target, offset } = gesture.alignment;
            const tolerance = 8 / Math.abs(e.currentTarget.getScreenCTM()!.a);
            if (Math.abs(x + offset.X - target.X) <= tolerance) {
                x = target.X - offset.X;
                lines.X = target.X;
            }
            if (Math.abs(y + offset.Y - target.Y) <= tolerance) {
                y = target.Y - offset.Y;
                lines.Y = target.Y;
            }
        }
        setGuides(lines);
        replaceDragged({ ...gesture.layer, x: clamp(x, -400, 400), y: clamp(y, -400, 400) });
    }

    function finishDrag(pointer: number, commit: boolean) {
        const pan = panDrag.current;
        if (pan?.pointer === pointer) {
            panDrag.current = null;
            setPanning(false);
            if (commit && pan.deselectOnClick && !pan.moved) selectLayer(null);
            return;
        }
        const gesture = drag.current;
        if (gesture?.pointer !== pointer) return;
        drag.current = null;
        setDeferInspector(false);
        if (gesture.moved) {
            if (commit) remember(gesture.project);
            else previewEdit(gesture.project);
        }
        setGuides({});
    }

    async function findBridges() {
        const source = p;
        const id = activeWood.id;
        setSearchingBridges(true);
        try {
            const bridges = await bridgeSuggestions(source, id);
            if (source !== current.current || activeWoodRef.current !== id) return;
            setProposals(bridges);
            setDrawingBridge(false);
            setBridgeStart(null);
            if (bridges.length && preview3d) setShowPreview(false);
            setMessage(bridges.length ? 'Review and accept the blue bridges.' : 'Draw a bridge to connect the remaining pieces.');
        } catch (error) {
            if (source === current.current && activeWoodRef.current === id) setMessage((error as Error).message);
        } finally {
            setSearchingBridges(false);
        }
    }

    const span = baseSpan / camera.zoom;
    const left = viewport.x + viewport.w / 2 + camera.offset.X - span / 2;
    const top = viewport.y + viewport.h / 2 + camera.offset.Y - span / 2;
    const gridWidth = span * Math.max(1, canvasAspect);
    const gridHeight = span * Math.max(1, 1 / canvasAspect);
    const connected = r?.parts.length === 1;
    const pieceCount = r?.parts.length ?? 0;
    const renderedWoods = (view === 'cut' ? layout?.sections : r?.woods) ?? [];
    const displayBounds = view === 'cut' ? layout?.bounds : planView && !preview3d ? viewport : pieceCount ? r?.bounds : undefined;
    const separateMaterialIssue = selectedIssue !== undefined && !sharedIssueMaterial(selectedIssue);
    const loopStatus = connected ? resting : t("Connect loose pieces to confirm the hanging angle.");
    let stageHint = chosen ? 'Drag to move · Arrow keys nudge 0.5 mm' : 'Select a shape to edit';
    if (stand.enabled && view === 'material') stageHint = planView ? 'Drag the slot on the base' : 'Drag the tab under the ornament';
    if (showLoop) stageHint = 'Drag the loop along the outline';
    if (chosenBridge) stageHint = 'Drag the bridge ends · Delete to remove';
    if (view !== 'material' || panMode || spaceHeld || panning) stageHint = 'Drag to pan · Scroll to zoom';
    if (preview3d) stageHint = 'Drag to orbit · Scroll to zoom';
    if (drawingBridge) stageHint = bridgeStart ? 'Choose the second bridge endpoint' : 'Choose the first bridge endpoint';

    function exportLayout() {
        if (pending || !connected || !r || !layout?.bounds) return;
        act(() => download(svgExport(p, r, layout), 'ornament.svg', 'image/svg+xml'));
    }

    function updateWasteRelief(changes: Partial<WasteRelief>) {
        patch({ wasteRelief: { ...wasteRelief, ...changes } });
    }

    function saveProject() {
        download(JSON.stringify(p, null, 2), 'ornament.ornament.json', 'application/json');
        checkpoint.current = JSON.stringify(p);
        saveRecovery();
    }

    const inspectorFields = chosenBridge
        ? <BridgeControls key={chosenBridge.id} bridge={chosenBridge} index={activeWood.bridges.indexOf(chosenBridge)}
            onChange={next => patchWood({ bridges: activeWood.bridges.map(item => item.id === next.id ? next : item) })}
            onDelete={() => deleteBridge(chosenBridge.id)} onEdit={setEditingBridge}/>
        : chosen ? <LayerProperties key={chosen.id} layer={chosen} woods={p.woods} woodId={activeWood.id}
            onEditModel={chosenModelTrace && (() => {
                propertiesSheet.current?.close();
                setModelImport({ materialId: activeWood.id, trace: chosenModelTrace });
            })}
            onMove={woodId => placeLayer(chosen.id, { woodId, after: false })} onChange={edit} onText={(text, font) => {
                if (chosen.type === 'score') act(() => edit({ ...chosen, text, font, paths: textPaths(text, font === 'single') }));
            }}/>
        : chosenWood && <WoodProperties key={chosenWood.id} wood={chosenWood} onChange={patchWood}/>;

    return <div className="studio">
        {createPortal(<ProjectToolbar onGuide={event => {
            if (guide !== null) { closeGuide(); return; }
            guideTrigger.current = event.currentTarget;
            guideTo(0);
        }} onNew={() => newProject(initial([]))} onOpen={() => projectFile.current?.click()}
            onSave={saveProject} onExport={() => selectView('cut')} onUndo={() => applyHistory(true)} onRedo={() => applyHistory(false)}
            needsExitConfirmation={() => JSON.stringify(p) !== checkpoint.current} canUndo={!!undo.current.length} canRedo={!!redo.current.length}/>, toolbar)}
        {guide !== null && <FirstOrnamentGuide index={guide} onStep={guideTo} onClose={closeGuide}/>}
        <input hidden type="file" accept=".json" ref={projectFile} onChange={e => void openProject(e.currentTarget)}/>
        {pickingBase && <Suspense><ShapePicker t={t} outlineOnly slots={40} output="inlays"
            onClose={() => setPickingBase(false)} onShape={layer => chooseBase(layerOutline(layer))}
            onArtwork={chooseBaseArtwork} onModel={(_, art) => chooseBaseArtwork(art)}/></Suspense>}
        {pickerMaterial && <Suspense><ShapePicker t={t} slots={40 - layerCount} output="scoring"
            destination={t("Add to {name}", { name: pickerMaterial.name || t("Material layer") })}
            onClose={() => setPickerMaterialId(undefined)}
            onShape={layer => act(() => {
                append(layer, pickerMaterial.id);
                setPickerMaterialId(undefined);
            })}
            onArtwork={artwork => act(() => {
                appendLayers(artwork.regions.map(region => traceLayer(artwork, region)), pickerMaterial.id);
                fitPending.current = true;
                setPickerMaterialId(undefined);
            })}
            onSingleLine={(text, paths, size) => act(() => {
                const frame = bounds(paths);
                const scale = clamp(size / Math.max(frame.w, frame.h), .05, 4);
                append({ ...scoreLayer('text', paths), name: text.trim(), text, font: 'single', scale }, pickerMaterial.id);
                setPickerMaterialId(undefined);
            })}
            onModel={(selection, artwork, configuration) =>
                act(() => applyModelTrace(pickerMaterial.id, selection, artwork, configuration))}/></Suspense>}
        {modelImport && <Suspense><ModelSelector t={t} onClose={() => setModelImport(undefined)}
            initial={{ recipe: modelImport.trace.model, files: modelFiles.current.get(modelImport.trace.id) }}
            vector={{
                slots: 40 - layerCount,
                replaceSlots: p.woods.flatMap(wood => wood.layers)
                    .filter(layer => Object.values(modelImport.trace.layers).includes(layer.id)).length,
                configuration: modelImport.trace.vectorization,
                onApply: (selection, artwork, configuration, replace) =>
                    act(() => applyModelTrace(modelImport.materialId, selection, artwork, configuration, replace ? modelImport.trace : undefined)),
            }}/></Suspense>}
        <WorkspaceTabs prefix="cutcharm" label={t("CutCharm workflow")} active={view} onSelect={selectView}
            tabs={workflow.map(({ id, label }) => ({ id, label: t(label) }))}/>
        <div ref={workspace} className={`workspace${showInspector && !compact ? ' with-inspector' : ''}`}
            id="cutcharm-panel" role="tabpanel" aria-labelledby={`cutcharm-tab-${view}`}>
            <aside className="workbench-sidebar" aria-label={t("Design controls")} hidden={view !== 'material'}>
                <LayerStack expanded={layersExpanded} setExpanded={setLayersExpanded} woods={p.woods} activeWood={activeWood} selected={chosen?.id ?? chosenWood?.id ?? null} onSelect={selectLayer}
                    onVisibility={setVisibility} onDrop={placeLayer} onAddWood={addWood} onAddShape={setPickerMaterialId}
                    onDuplicate={() => chosen && act(() => append({ ...chosen, id: uid(), name: t("{name} copy", { name: chosen.name }).slice(0, 80) }))}
                    onDelete={deleteSelection}/>
                <details className="project-controls">
                    <summary data-guide="loop">{t("Mounting")}</summary>
                    <label className="field"><span>{t("Mount type")}</span><select aria-label={t("Mount type")} value={stand.enabled ? 'stand' : p.hanger ? 'loop' : 'none'}
                        onChange={e => {
                            const mode = e.currentTarget.value;
                            setStandView('front');
                            fitPending.current = true;
                            patch({ hanger: mode === 'loop', stand: { ...stand, enabled: mode === 'stand' } });
                        }}>
                        <option value="none">{t("None")}</option><option value="loop">{t("Hanging loop")}</option>
                        <option value="stand">{t("Standing base")}</option>
                    </select></label>
                    {stand.enabled && <>
                        {(['tabLayer', 'baseLayer'] as const).map(key => <label className="field" key={key}>
                            <span>{t(key === 'tabLayer' ? "Tab material" : "Base material")}</span>
                            <select aria-label={t(key === 'tabLayer' ? "Tab material" : "Base material")} value={stand[key] ?? ''} onChange={e => patchStand({ [key]: e.currentTarget.value || undefined })}>
                                <option value="">{t(key === 'tabLayer' ? "Backmost" : "Same as tab")}</option>
                                {[...p.woods].reverse().map(w => <option value={w.id} key={w.id}>{w.name}</option>)}
                            </select></label>)}
                        <div>
                            <Num label={t("Base width (mm)")} value={stand.width} min={5} max={400} onChange={width => patchStand({ width })}/>
                            <Num label={t("Base depth (mm)")} value={stand.depth} min={5} max={400} onChange={depth => patchStand({ depth })}/>
                        </div>
                        <button onClick={() => setPickingBase(true)}>{t("Change base shape…")}</button>
                        <Num label={t("Tab width (mm)")} value={stand.tabWidth} min={1} max={200} onChange={tabWidth => patchStand({ tabWidth })}/>
                        {r?.stand && !pending && <p className="hint">{t("Slot {length} × {width} mm · Tab insertion {depth} mm", {
                            length: +(stand.tabWidth + 2 * stand.endClearance).toFixed(3),
                            width: +bounds(r.stand.slot).h.toFixed(3), depth: r.stand.thickness,
                        })}</p>}
                        <details><summary>{t("Placement and fit")}</summary>
                            <Num label={t("Tab offset (mm)")} value={stand.tabOffset} min={-400} max={400} step={.5} onChange={tabOffset => patchStand({ tabOffset })}/>
                            <Num label={t("Slot offset across (mm)")} value={stand.slotX} min={-200} max={200} step={.5} onChange={slotX => patchStand({ slotX })}/>
                            <Num label={t("Slot offset forward (mm)")} value={stand.slotY} min={-200} max={200} step={.5} onChange={slotY => patchStand({ slotY })}/>
                            <Num label={t("Slot width allowance (mm)")} value={stand.allowance} min={-.4} max={2} step={.05} onChange={allowance => patchStand({ allowance })}/>
                            <Num label={t("Clearance per end (mm)")} value={stand.endClearance} min={0} max={2} step={.05} onChange={endClearance => patchStand({ endClearance })}/>
                        </details>
                    </>}
                    {p.hanger && <>
                        <label className="field"><span>{t("Loop placement")}</span><select value={p.hangerMode} onChange={e => {
                            if (e.currentTarget.value === 'auto') patch({ hangerMode: 'auto' });
                            else {
                                patch({ hangerMode: 'manual', hangerPosition: loopPosition });
                                setShowPreview(false);
                            }
                        }}><option value="auto">{t("Automatic")}</option><option value="manual">{t("Manual")}</option></select></label>
                        <label className="field"><span>{t("Loop material")}</span>
                            <select value={p.hangerLayerId ?? ''} onChange={e => patch({ hangerLayerId: e.currentTarget.value || undefined })}>
                                <option value="">{t("Backmost")}</option>
                                {[...p.woods].reverse().map(wood => <option key={wood.id} value={wood.id}>{wood.name}</option>)}
                            </select>
                        </label>
                        <Num label={t("Hole diameter (mm)")} value={p.hole} min={1} max={15} step={.5} onChange={hole => patch({ hole })}/>
                        <Num label={t("Loop wall (mm)")} value={p.rim} min={1} max={10} step={.5} onChange={rim => patch({ rim })}/>
                        {p.hangerLayerId !== undefined && !pending && !hanging &&
                            <p className="hint">{t("The selected layer needs visible material for the loop.")}</p>}
                        {hanging && !pending && <p className="hint">{loopStatus}</p>}
                    </>}
                </details>
                <details className="project-controls" ref={connections}>
                    <summary data-guide="connections">{t("Connections")} <span className={`connection-status ${connected ? 'good' : ''}`}>{connected ? t("Connected") : pieceCount ? t("{count} pieces", { count: pieceCount }) : ''}</span></summary>
                    <ConnectionIssues assembly={r?.assembly ?? []} woods={p.woods} pending={pending} selected={selectedIssue}
                        onSelect={index => index === selectedIssue ? setSelectedIssue(undefined) : locateIssue(index)}/>
                    {separateMaterialIssue && <p className="hint">{t("Move a shape so this piece overlaps its neighboring material.")}</p>}
                    <div className="pair connection-actions">
                        <button disabled={pending || searchingBridges || (activeCut?.parts.length ?? 0) < 2 || bridgeCount >= 100 || separateMaterialIssue}
                            onClick={() => void findBridges()}>{t("Suggest bridges")}</button>
                        <button disabled={!drawingBridge && (pending || !activeCut || bridgeCount >= 100 || separateMaterialIssue)}
                            onClick={toggleBridgeDrawing}>{drawingBridge ? t("Cancel bridge") : t("Draw bridge")}</button>
                    </div>
                    {!!proposals.length && <div className="pair">
                        <button onClick={() => { patchWood({ bridges: [...activeWood.bridges, ...proposals.slice(0, 100 - bridgeCount)] }); setMessage(''); }}>{t("Accept {count}", { count: Math.min(proposals.length, 100 - bridgeCount) })}</button>
                        <button onClick={() => { setProposals([]); setMessage(''); }}>{t("Discard")}</button>
                    </div>}
                </details>
            </aside>
            {view === 'cut' && <CutLayoutControls project={p} waste={wasteRelief} layout={layout} pending={pending} connected={connected}
                geometryError={error || r?.standError || ''} onChange={patch} onWasteChange={updateWasteRelief} onExport={exportLayout}
                onConnections={openConnections}/>}
            <div className="stage" role="region" aria-label={t("Drawing workspace")}>
                <div className="viewbar">
                    <h2>{t(preview3d ? "3D preview" : view === 'material' ? "Design canvas" : "Cut preview")}</h2>
                    <div className="stage-tools">
                        {view === 'material' && stand.enabled && !preview3d && <select aria-label={t("Design view")} value={standView}
                            onChange={e => { setStandView(e.currentTarget.value as 'front' | 'top'); setDrawingBridge(false); setBridgeStart(null); }}>
                            <option value="front">{t("Front view")}</option><option value="top">{t("Top view")}</option>
                        </select>}
                        {preview3d ? hanging && <label className="check"><input type="checkbox" checked={sway}
                            onChange={e => setSway(e.currentTarget.checked)}/>{t("Sway")}</label> : <div className="zoom">
                            {view === 'material' && <button className="pan-tool" aria-pressed={panMode} title={t("Pan canvas (hold Space or drag with middle button)")} onClick={() => setPanMode(!panMode)}>{t("Pan")}</button>}
                            <button aria-label={t("Zoom out")} onClick={() => zoomBy(1 / 1.2)}>−</button>
                            <button onClick={fit}>{t("Fit")}</button>
                            <button aria-label={t("Zoom in")} onClick={() => zoomBy(1.2)}>+</button>
                        </div>}
                        {view === 'material' && <button type="button" disabled={!preview3d && (!pieceCount || previewUnavailable || drawingBridge)}
                            onClick={() => setShowPreview(!showPreview)}>{t(preview3d ? "Back to drawing" : "3D preview")}</button>}
                        {compact && showInspector && <button type="button" className="properties-trigger" aria-haspopup="dialog"
                            aria-controls="cutcharm-properties-sheet" onClick={() => propertiesSheet.current?.showModal()}>{t("Properties")}</button>}
                    </div>
                </div>
                <div className="canvas" ref={canvasHost}>
                    {preview3d ? pieceCount > 0 && r && <Preview result={r} sway={sway} onUnavailable={fallbackTo2d}/> :
                    <svg ref={svg} tabIndex={0} role="img" aria-label={t("Ornament design preview")}
                        className={panning ? 'panning' : panMode || spaceHeld || view !== 'material' ? 'can-pan' : drawingBridge ? 'drawing-bridge' : undefined}
                        viewBox={`${left} ${top} ${span} ${span}`} onPointerDown={pointerDown} onPointerMove={pointerMove}
                        onPointerUp={e => finishDrag(e.pointerId, true)} onPointerCancel={e => finishDrag(e.pointerId, false)} onLostPointerCapture={e => finishDrag(e.pointerId, false)}>
                        <defs><pattern id="grid" x="-5" y="-5" width="10" height="10" patternUnits="userSpaceOnUse">
                            <path className="canvas-grid-line" d="M5 0v10M0 5h10" vectorEffect="non-scaling-stroke"/>
                        </pattern></defs>
                        <rect className="canvas-grid" x={left + (span - gridWidth) / 2} y={top + (span - gridHeight) / 2}
                            width={gridWidth} height={gridHeight} fill="url(#grid)"/>
                        {planView ? r?.stand && <g>
                            <path d={pathData(r.stand.plate)} fillRule="evenodd" fill={r.stand.color} stroke="#77512e" strokeWidth=".2"/>
                            {r.woods.flatMap(w => w.parts.map((part, i) => {
                                const b = bounds(part);
                                return <rect key={w.id + i} x={b.x - r.stand!.tabX + r.stand!.slotCenter.X}
                                    y={w.elevation - r.stand!.zCenter + r.stand!.slotCenter.Y} width={b.w} height={w.thickness}
                                    fill={w.color} fillOpacity=".3" stroke="#77512e" strokeWidth=".15" pointerEvents="none"/>;
                            }))}
                            <path d={pathData(r.stand.slot)} className="loop-track" vectorEffect="non-scaling-stroke" />
                            <circle cx={r.stand.slotCenter.X} cy={r.stand.slotCenter.Y} r={span * .012} className="loop-marker"/>
                            <path d={pathData(r.stand.slot)} fill="transparent" stroke="transparent" strokeWidth={span * .05}
                                className="loop-handle" onPointerDown={startStand}><title>{t("Drag the slot on the base")}</title></path>
                        </g> : <>
                        {renderedWoods.map(wood => <g key={wood.id} data-wood-preview={wood.id}>
                            <path className="material-path" d={pathData(wood.material)} fill={view === 'cut' ? 'none' : wood.color}
                                stroke={view === 'cut' ? p.cutColor : '#77512e'} strokeWidth={view === 'cut' ? 1 : .12}
                                vectorEffect={view === 'cut' ? 'non-scaling-stroke' : undefined}/>
                            {view === 'cut' && wasteRelief.enabled && !!wood.wasteCuts.length &&
                                <path className="waste-cuts" d={pathData(wood.wasteCuts, false)} fill="none"
                                    stroke={wasteRelief.color} strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
                            <path className="score-fill" d={pathData(wood.scoreFills.flat())} fill={view === 'cut' ? p.scoreColor : '#795031'}
                                fillOpacity={view === 'cut' ? 1 : .57} fillRule="evenodd"/>
                            <path className="score-path" d={pathData(wood.scores, false)} fill="none" stroke={view === 'cut' ? p.scoreColor : '#644226'}
                                strokeWidth={view === 'cut' ? 1 : .28} vectorEffect={view === 'cut' ? 'non-scaling-stroke' : undefined}/>
                        </g>)}
                        {view === 'cut' && layout && layout.sections.length > 1 && <g className="cut-layout-guides">
                            <path className="cut-layout-divider" d={pathData(layout.dividers, false)} vectorEffect="non-scaling-stroke"/>
                            {layout.sections.map(sheet => <g key={sheet.id} className="cut-layout-label">
                                <title>{sheet.name}</title>
                                <path d={pathData(sheet.label, false)} vectorEffect="non-scaling-stroke"/>
                            </g>)}
                        </g>}
                        {view !== 'cut' && r?.parts.slice(1).map((part, i) => <path key={i} d={pathData(part)}
                            className={selectedIssue === i + 1 ? 'connection-issue-path selected' : 'connection-issue-path'}
                            fillRule="evenodd" vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
                        {view === 'material' && proposals.map(bridge => <path key={bridge.id} d={pathData([[bridge.a, bridge.b]], false)} stroke="#3a91c1" opacity=".8" strokeWidth={bridge.width}/>)}
                        {view === 'material' && visibleLayers.map(layer => <path key={layer.id}
                            data-canvas-layer={layer.id} d={pathData(outlines.get(layer.id) ?? [], layer.type === 'shape')}
                            fill={layer.type === 'shape' ? 'transparent' : 'none'} stroke="transparent" strokeWidth={span / 75}/>)}
                        {view === 'material' && activeWood.visible && !drawingBridge && activeWood.bridges.map((bridge, i) => {
                            const line = pathData([[bridge.a, bridge.b]], false);
                            return <g className="canvas-bridge" key={bridge.id} data-canvas-bridge={bridge.id}>
                                <path className={bridge.id === selectedBridge ? 'bridge-line selected' : 'bridge-line'} d={line} vectorEffect="non-scaling-stroke"/>
                                <path className="bridge-hit" d={line} vectorEffect="non-scaling-stroke"><title>{t("Select bridge {number}", { number: i + 1 })}</title></path>
                            </g>;
                        })}
                        {view === 'material' && selectedBounds && !drawingBridge && <g className="selection" pointerEvents="none">
                            <path d={pathData(selectedOutline!, chosen?.type === 'shape')} vectorEffect="non-scaling-stroke"/>
                            <g transform={selectionTransform}>
                                <rect x={selectedBounds.x} y={selectedBounds.y} width={selectedBounds.w} height={selectedBounds.h} vectorEffect="non-scaling-stroke"/>
                                <circle className="scale-handle" cx={selectedBounds.x + selectedBounds.w} cy={selectedBounds.y + selectedBounds.h}
                                    r={span * .012} vectorEffect="non-scaling-stroke" onPointerDown={e => startTransform(e, 'scale')}><title>{t("Resize shape")}</title></circle>
                                <circle className="rotate-handle" cx={selectedBounds.x + selectedBounds.w / 2} cy={selectedBounds.y - span * .03}
                                    r={span * .012} vectorEffect="non-scaling-stroke" onPointerDown={e => startTransform(e, 'rotate')}><title>{t("Rotate shape")}</title></circle>
                            </g>
                        </g>}
                        {view === 'material' && !drawingBridge && centers.map((patternCenter, index) => <g key={index} className="pattern-origin" transform={`translate(${patternCenter.X} ${patternCenter.Y})`}>
                            <circle className="pattern-center-mark" r={span * .015} vectorEffect="non-scaling-stroke"/>
                            <path d={`M${-span * .01},0H${span * .01}M0,${-span * .01}V${span * .01}`} vectorEffect="non-scaling-stroke"/>
                            <circle className="pattern-center-handle" r={span * .03} fill="transparent" onPointerDown={startPatternDrag}><title>{t("Move pattern center")}</title></circle>
                        </g>)}
                        {guides.X !== undefined && <line className="snap-guide" x1={guides.X} x2={guides.X} y1={top} y2={top + span} vectorEffect="non-scaling-stroke"/>}
                        {guides.Y !== undefined && <line className="snap-guide" y1={guides.Y} y2={guides.Y} x1={left} x2={left + span} vectorEffect="non-scaling-stroke"/>}
                        {showLoop && hanging && loopPoint && <g>
                            <path d={pathData([hanging.track])} className="loop-track" vectorEffect="non-scaling-stroke"/>
                            <circle cx={loopPoint.X} cy={loopPoint.Y} r={span * .012} className="loop-marker" vectorEffect="non-scaling-stroke"/>
                            <circle cx={loopPoint.X} cy={loopPoint.Y} r={span * .035} fill="transparent" className="loop-handle" onPointerDown={startLoop}><title>{t("Drag hanging loop")}</title></circle>
                        </g>}
                        {view === 'material' && activeWood.visible && chosenBridge && !drawingBridge && (['a', 'b'] as const).map(endpoint => {
                            const { X, Y } = chosenBridge[endpoint];
                            return <g key={endpoint}>
                                <circle cx={X} cy={Y} r={span * .009} className="bridge-endpoint" vectorEffect="non-scaling-stroke"/>
                                <circle cx={X} cy={Y} r={span * .009} className="bridge-endpoint-handle" data-endpoint={endpoint}
                                    vectorEffect="non-scaling-stroke" onPointerDown={e => startBridgeDrag(e, chosenBridge, endpoint)}>
                                    <title>{endpoint === 'a' ? t("Drag bridge start") : t("Drag bridge end")}</title>
                                </circle>
                            </g>;
                        })}
                        {bridgeStart && <circle cx={bridgeStart.X} cy={bridgeStart.Y} r="1.5" fill="#237d75"/>}
                        {view === 'material' && r?.stand && !drawingBridge && <g>
                            <line x1={r.stand.tabX - r.stand.slotCenter.X - stand.width / 2} x2={r.stand.tabX - r.stand.slotCenter.X + stand.width / 2}
                                y1={r.stand.seat} y2={r.stand.seat} className="loop-track" vectorEffect="non-scaling-stroke"/>
                            <circle cx={r.stand.tabX} cy={r.stand.seat} r={span * .012} className="loop-marker"/>
                            <circle cx={r.stand.tabX} cy={r.stand.seat} r={span * .035} fill="transparent"
                                className="loop-handle" onPointerDown={startStand}><title>{t("Drag the tab under the ornament")}</title></circle>
                        </g>}
                        </>}
                    </svg>}
                    {!layerCount && <div className="empty-canvas">{t("Add a shape to start")}</div>}
                    {!!layerCount && view === 'cut' && !pending && !layout?.bounds && <div className="empty-canvas">{t("No cut paths in visible materials")}</div>}
                    {!!layerCount && preview3d && !pending && !pieceCount && <div className="empty-canvas">{t("No cut paths in visible materials")}</div>}
                </div>
                <div className="stage-footer">
                    <span>{displayBounds ? `${displayBounds.w.toFixed(1)} × ${displayBounds.h.toFixed(1)} mm` : t("Millimetres")}</span>
                    {preview3d && hanging && !pending && <span>{loopStatus}</span>}
                    <span>{t(stageHint)}</span>
                </div>
                <div className="notice" role="status" hidden={!pending && !error && !r?.standError && !message}>{pending ? t("Updating geometry…") : (error && t(error)) || (r?.standError && t(r.standError)) || notice}</div>
            </div>
            {showInspector && (compact ? <dialog ref={propertiesSheet} id="cutcharm-properties-sheet"
                className="suite-dialog properties-sheet" aria-labelledby="cutcharm-properties-title" onClose={() => setEditingBridge(false)}>
                <header className="inspector-header">
                    <h2 id="cutcharm-properties-title">{t("Properties")}</h2>
                    <button type="button" autoFocus aria-label={t("Close")} onClick={() => propertiesSheet.current?.close()}>✕</button>
                </header>
                <div className="inspector-fields">{inspectorFields}</div>
            </dialog> : <section className="design-inspector" aria-labelledby="cutcharm-properties-title">
                <header className="inspector-header">
                    <h2 id="cutcharm-properties-title">{t("Properties")}</h2>
                    <button type="button" aria-label={t("Clear selection")} title={t("Clear selection")}
                        onClick={() => { selectLayer(null); focusDrawing(); }}>✕</button>
                </header>
                <div className="inspector-fields">{inspectorFields}</div>
            </section>)}
        </div>
    </div>;
}

function BridgeControls({ bridge, index, onChange, onDelete, onEdit }: {
    bridge: Bridge; index: number; onChange: (bridge: Bridge) => void; onDelete: () => void; onEdit: (editing: boolean) => void;
}) {
    return <section className="bridge-properties" onFocus={e => { if (e.target instanceof HTMLInputElement) onEdit(true); }}
        onBlur={e => { if (!(e.relatedTarget instanceof HTMLInputElement && e.currentTarget.contains(e.relatedTarget))) onEdit(false); }}>
        <h3>{t("Bridge {number}", { number: index + 1 })}</h3>
        {(['a', 'b'] as const).flatMap(endpoint => (['X', 'Y'] as const).map(axis =>
            <Num key={endpoint + axis} label={t(endpoint === "a" ? "Start {axis}" : "End {axis}", { axis })} value={bridge[endpoint][axis]}
                min={-500} max={500} onChange={value => onChange({ ...bridge, [endpoint]: { ...bridge[endpoint], [axis]: value } })}/>))}
        <Num label={t("Width (mm)")} value={bridge.width} min={.5} max={10} step={.1} onChange={width => onChange({ ...bridge, width })}/>
        <button onClick={onDelete}>{t("Delete bridge")}</button>
    </section>;
}

const toolbar = mountHeader(document.getElementById('site-header')!, { title: 'File & Form - CutCharm', icon: brandMark })!;
mountFooter(document.getElementById('site-footer')!);
createRoot(document.getElementById('root')!).render(<App toolbar={toolbar}/>);
