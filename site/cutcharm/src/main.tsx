import { t } from './i18n';
import { useLanguage } from '../../shared/locale';
import { lazy, Suspense, useState, useEffect, useRef, useCallback, useMemo, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    initial, label, shapeLayer, scoreLayer, woodLayer, layerFillPattern, parseProject, uid, hasResizableAxes, shapeAspect,
    MIN_SHAPE_SIZE, MAX_SHAPE_SIZE, WOOD_LIMIT, SHAPES, DEFAULT_WASTE_RELIEF, MIN_WASTE_GRID_SPACING, MAX_WASTE_GRID_SPACING,
    type Project, type Layer, type ShapeLayer, type WoodLayer, type Bridge, type Point, type WasteRelief,
} from './model';
import { pathData, svgExport, cutLayout, layerOutline, bounds, patternOrigin, transform } from './geometry';
import { importSVG, textPaths } from './import';
import { Preview } from './Preview';
import { perimeter } from './perimeter';
import { useGeometry, bridgeSuggestions } from './useGeometry';
import { LayerStack, LayerProperties, WoodProperties, Num, type LayerDrop } from './EditorControls';
import { TraceImport, traceLayer, type TraceSource } from './TraceImport';
import { ShapePicker } from '../../shared/ShapePicker';
import type { ModelFiles, ModelSelection } from '../../shared/model-recipe';
import type { TracedArtwork, VectorizationSettings } from '../../shared/TraceDialog';
import type { ModelTrace } from './ModelTrace';
import { shapeIcons } from '../../shared/shape-icons';
import { ProjectToolbar } from './ProjectToolbar';
import { mountHeader } from '../../shared/header.js';
import { mountFooter } from '../../shared/footer.js';
import '../../shared/editor-header.css';
import './style.css';

const ModelSelector = lazy(() => import('../../shared/ModelSelector'));
const brandMark = new URL('./ornament-mark.svg', import.meta.url).href;
const recoveryKey = 'playground-ornament-v2';
const recoveryDirtyKey = 'cutcharm.recoveryDirty';
const defaultFrame = { x: -75, y: -75, w: 150, h: 150 };
const defaultCamera = { zoom: 1, offset: { X: 0, Y: 0 } };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const arrows: Record<string, Point> = {
    ArrowLeft: { X: -1, Y: 0 }, ArrowRight: { X: 1, Y: 0 },
    ArrowUp: { X: 0, Y: -1 }, ArrowDown: { X: 0, Y: 1 },
};
const importOptions = {
    bitmap: { label: "Bitmap (PNG, JPG)", accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp' },
    svg: { label: "Vector (SVG)", accept: '.svg,image/svg+xml' },
    scoring: { label: "Vector as scoring (SVG)", accept: '.svg,image/svg+xml' },
} as const;
type ImportKind = keyof typeof importOptions;
type ImportRequest = { materialId: string; kind: ImportKind };
type View = 'material' | 'cut' | '3d';
type Drag = { project: Project; pointer: number; moved: boolean } & (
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
    const exitDialog = useRef<HTMLDialogElement>(null);
    const [woodId, setWoodId] = useState(() => p.woods.at(-1)!.id);
    const [selected, setSelected] = useState<string | null>(() => p.woods.at(-1)!.layers.at(-1)?.id ?? null);
    const [selectedBridge, setSelectedBridge] = useState<string | null>(null);
    const [editingBridge, setEditingBridge] = useState(false);
    const [view, setView] = useState<View>('material');
    const [sway, setSway] = useState(true);
    const [message, setMessage] = useState<string | { key: string; count: number }>('');
    const notice = typeof message === 'string' ? t(message) : t(message.key, { count: message.count });
    const [proposals, setProposals] = useState<Bridge[]>([]);
    const [bridgeStart, setBridgeStart] = useState<Point | null>(null);
    const [drawingBridge, setDrawingBridge] = useState(false);
    const [frame, setFrame] = useState(defaultFrame);
    const [canvasAspect, setCanvasAspect] = useState(1);
    const [camera, setCamera] = useState(defaultCamera);
    const [panMode, setPanMode] = useState(false);
    const [spaceHeld, setSpaceHeld] = useState(false);
    const [panning, setPanning] = useState(false);
    const [guides, setGuides] = useState<Partial<Point>>({});
    const [searchingBridges, setSearchingBridges] = useState(false);
    const [pickerMaterialId, setPickerMaterialId] = useState<string>();
    const [modelImport, setModelImport] = useState<{ materialId: string; trace?: ModelTrace }>();
    const modelFiles = useRef(new Map<string, ModelFiles>());
    const [traceSource, setTraceSource] = useState<TraceSource & { materialId: string }>();
    const undo = useRef<Project[]>([]), redo = useRef<Project[]>([]);
    const svg = useRef<SVGSVGElement>(null);
    const canvasHost = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const panDrag = useRef<{ pointer: number; start: Point; offset: Point; units: number; deselectOnClick: boolean; moved: boolean } | null>(null);
    const fitPending = useRef(true);
    const file = useRef<HTMLInputElement>(null), projectFile = useRef<HTMLInputElement>(null);
    const importRequest = useRef<ImportRequest | null>(null);
    const current = useRef(p);
    current.current = p;

    const activeWood = p.woods.find(wood => wood.layers.some(layer => layer.id === selected)) ??
        p.woods.find(wood => wood.id === woodId) ?? p.woods.at(-1)!;
    const activeWoodRef = useRef(activeWood.id);
    activeWoodRef.current = activeWood.id;
    const pickerMaterial = p.woods.find(wood => wood.id === pickerMaterialId);
    const chosen = activeWood.layers.find(layer => layer.id === selected);
    const chosenBridge = activeWood.bridges.find(bridge => bridge.id === selectedBridge);
    const layerCount = p.woods.reduce((sum, wood) => sum + wood.layers.length, 0);
    const bridgeCount = p.woods.reduce((sum, wood) => sum + wood.bridges.length, 0);
    const { result: r, pending, error } = useGeometry(p);
    const layout = useMemo(() => r && cutLayout(p.woods, r), [p.woods, r]);
    const viewport = view === 'cut' ? layout?.bounds ?? defaultFrame : frame;
    const baseSpan = view === 'cut'
        ? Math.max(viewport.w / Math.max(1, canvasAspect), viewport.h / Math.max(1, 1 / canvasAspect), 24) * 1.22
        : Math.max(viewport.w, viewport.h, 24) * 1.22;
    const activeCut = r?.woods.find(wood => wood.id === activeWood.id);
    const wasteRelief = p.wasteRelief ?? DEFAULT_WASTE_RELIEF;
    const hanging = p.hanger ? r?.hanging : null;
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
    const patternCenter = patterned && transform([[patternOrigin(patterned)]], patterned)[0][0];

    function remember(previous: Project) {
        undo.current.push(previous);
        if (undo.current.length > 80) undo.current.shift();
        redo.current = [];
    }

    function previewEdit(next: Project) {
        setP(next);
        setProposals([]);
    }

    function update(next: Project) {
        remember(p);
        previewEdit(next);
    }

    const patch = (changes: Partial<Project>) => update({ ...p, ...changes });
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
        setSelected(wood?.id === id ? null : id);
        setSelectedBridge(null);
        setEditingBridge(false);
    }

    function selectBridge(id: string) {
        setSelected(null);
        setSelectedBridge(id);
        setEditingBridge(false);
    }

    function deleteBridge(id: string) {
        patchWood({ bridges: activeWood.bridges.filter(bridge => bridge.id !== id) });
        selectLayer(null);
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

    function fit() {
        if (view !== 'cut') {
            const visible = [...outlines.values()].flat();
            setFrame(visible.length ? bounds([...visible, ...(r?.material ?? [])]) : defaultFrame);
        }
        setCamera(defaultCamera);
    }

    useEffect(() => {
        if (fitPending.current && !pending && r) {
            fit();
            fitPending.current = false;
        }
    }, [r, pending, outlines]);

    const zoomBy = useCallback((factor: number, anchor: Point = { X: 0, Y: 0 }) => {
        setCamera(previous => {
            const zoom = clamp(previous.zoom * factor, .25, 12);
            const delta = baseSpan * (1 / previous.zoom - 1 / zoom);
            return { zoom, offset: { X: previous.offset.X + anchor.X * delta, Y: previous.offset.Y + anchor.Y * delta } };
        });
    }, [baseSpan]);

    useEffect(() => {
        const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
            if (width > 0 && height > 0) setCanvasAspect(width / height);
        });
        observer.observe(canvasHost.current!);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const node = svg.current;
        if (!node || view === '3d') return;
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
    }, [view, zoomBy]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const isField = event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable]');
            if (event.defaultPrevented || isField || pickerMaterial || modelImport || traceSource || exitDialog.current?.open) return;
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                applyHistory(!event.shiftKey);
                return;
            }
            if (event.code === 'Space' && view !== '3d' && !(event.target instanceof Element && event.target.closest('button,a,summary'))) {
                event.preventDefault();
                setSpaceHeld(true);
                return;
            }
            if (view === 'material' && chosenBridge && (event.key === 'Delete' || event.key === 'Backspace')) {
                event.preventDefault();
                deleteBridge(chosenBridge.id);
                return;
            }
            const delta = arrows[event.key];
            if (!delta || !activeWood.visible || !chosen?.visible || view !== 'material' || drag.current || drawingBridge || event.altKey || event.ctrlKey || event.metaKey) return;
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

    function selectView(next: View) {
        if ((view === 'cut') !== (next === 'cut')) setCamera(defaultCamera);
        setView(next);
        setDrawingBridge(false);
        setBridgeStart(null);
    }

    const fallbackToDesign = useCallback(() => {
        setView('material');
        setMessage('3D needs WebGL. You can continue editing in Design.');
    }, []);

    function newProject(next: Project) {
        setPickerMaterialId(undefined);
        importRequest.current = null;
        checkpoint.current = JSON.stringify(next);
        fitPending.current = true;
        update(next);
        const wood = next.woods.at(-1)!;
        setWoodId(wood.id);
        setSelected(wood.layers.at(-1)?.id ?? null);
        setSelectedBridge(null);
        setEditingBridge(false);
        setDrawingBridge(false);
        setBridgeStart(null);
        selectView('material');
        setMessage('');
    }

    function appendLayers(layers: Layer[], materialId: string) {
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

    function selectModel(materialId: string) {
        const previous = materialId === activeWood.id && chosen
            ? p.modelTraces?.find(trace => Object.values(trace.layers).includes(chosen.id))
            : undefined;
        setModelImport({ materialId, trace: previous });
    }

    function applyModelTrace(selection: ModelSelection, artwork: TracedArtwork, vectorization: VectorizationSettings, replace: boolean) {
        if (!modelImport) return;
        const previous = replace ? modelImport.trace : undefined;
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
                ...(wood.id === modelImport.materialId ? additions : []),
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
        setWoodId(modelImport.materialId);
        selectLayer(Object.values(related)[0]);
        setModelImport(undefined);
        selectView('material');
        if (!previous) fitPending.current = true;
    }

    function addWood() {
        if (p.woods.length >= WOOD_LIMIT) return;
        let number = p.woods.length + 1;
        while (p.woods.some(wood => wood.name === t("Material {count}", { count: number }))) number++;
        const wood = { ...woodLayer(t("Material {count}", { count: number })), color: p.woods.length % 2 ? '#925e3d' : '#e4c28c' };
        patch({ woods: [...p.woods, wood] });
        selectLayer(null);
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

    function deleteSelection() {
        if (chosen) patchWood({ layers: activeWood.layers.filter(layer => layer !== chosen) });
        else if (p.woods.length > 1) {
            const woods = p.woods.filter(wood => wood !== activeWood);
            patch({ woods, hangerLayerId: p.hangerLayerId === activeWood.id ? undefined : p.hangerLayerId });
            setWoodId(woods.at(-1)!.id);
        }
        selectLayer(null);
        setDrawingBridge(false);
        setBridgeStart(null);
    }

    function chooseImport(kind: ImportKind, materialId: string) {
        const input = file.current!;
        importRequest.current = { kind, materialId };
        input.accept = importOptions[kind].accept;
        input.click();
    }

    async function importFile(input: HTMLInputElement) {
        const files = [...input.files ?? []];
        const [source] = files;
        const request = importRequest.current;
        importRequest.current = null;
        input.value = '';
        if (!source || !request) return;
        const { kind, materialId } = request;
        if (kind === 'bitmap') {
            setTraceSource({ kind, file: source, materialId });
            return;
        }
        try {
            const svgText = await source.text();
            if (p !== current.current) throw Error('The project changed during import. Choose the SVG again.');
            act(() => {
                const scoring = kind === 'scoring';
                const paths = importSVG(svgText, scoring, 90);
                const name = source.name.replace(/\.svg$/i, '').slice(0, 80);
                const layer = scoring ? { ...scoreLayer('svg', paths), name } : { ...shapeLayer('svg'), paths, size: 90, name };
                append(layer, materialId);
            });
        } catch (error) {
            setMessage((error as Error).message);
        }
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
        if (view === '3d' || drag.current || panDrag.current || (e.button !== 0 && e.button !== 1)) return;
        if (e.button === 1 || spaceHeld || panMode || view === 'cut') return startPan(e);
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
        selectLayer(layer.id);

        const below = visibleLayers.slice(0, visibleLayers.indexOf(layer)).reverse().find(item => item.type === 'shape');
        const origin = center(outlines.get(layer.id) ?? []);
        const alignment = below ? { offset: { X: origin.X - layer.x, Y: origin.Y - layer.y }, target: center(outlines.get(below.id) ?? []) } : undefined;
        drag.current = { kind: 'layer', project: p, pointer: e.pointerId, moved: false, start: canvasPoint(e), layer, mode: 'move', alignment };
        e.currentTarget.setPointerCapture(e.pointerId);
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
            selectView('material');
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
    const displayBounds = view === 'cut' ? layout?.bounds : pieceCount ? r?.bounds : undefined;
    let stageHint = chosen ? 'Drag to move · Arrow keys nudge 0.5 mm' : 'Select a shape to edit';
    if (showLoop) stageHint = 'Drag the loop along the outline';
    if (chosenBridge) stageHint = 'Drag the bridge ends · Delete to remove';
    if (view === 'cut' || panMode || spaceHeld || panning) stageHint = 'Drag to pan · Scroll to zoom';
    if (view === '3d') stageHint = connected && hanging && !pending ? resting : 'Drag to orbit · Scroll to zoom';
    if (drawingBridge) stageHint = bridgeStart ? 'Choose the second bridge endpoint' : 'Choose the first bridge endpoint';

    function exportLayout() {
        if (pending || !r || !layout) return;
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

    function leave() {
        exitDialog.current?.close();
        window.location.assign('/');
    }

    function requestExit() {
        if (JSON.stringify(p) === checkpoint.current) leave();
        else exitDialog.current?.showModal();
    }

    return <div className="studio">
        {createPortal(<ProjectToolbar onNew={() => newProject(initial([]))} onOpen={() => projectFile.current?.click()}
            onSave={saveProject} onExport={exportLayout} onUndo={() => applyHistory(true)} onRedo={() => applyHistory(false)}
            onExit={requestExit} canUndo={!!undo.current.length} canRedo={!!redo.current.length}
            canExport={!pending && !!connected && !!layout?.bounds}/>, toolbar)}
        <dialog ref={exitDialog} className="suite-dialog exit-dialog" aria-labelledby="exit-title" aria-describedby="exit-description">
            <h2 id="exit-title">{t("Leave CutCharm?")}</h2>
            <p id="exit-description">{t("You have unsaved changes in this project.")}</p>
            <form method="dialog" className="exit-actions">
                <button type="submit" className="primary" autoFocus>{t("Stay in CutCharm")}</button>
                <button type="button" onClick={leave}>{t("Leave CutCharm")}</button>
            </form>
        </dialog>
        <input hidden type="file" ref={file} onChange={e => void importFile(e.currentTarget)}/>
        <input hidden type="file" accept=".json" ref={projectFile} onChange={e => void openProject(e.currentTarget)}/>
        {pickerMaterial && <ShapePicker title={t("Add shape")}
            destination={t("Add to {name}", { name: pickerMaterial.name || t("Material layer") })}
            closeLabel={t("Close shape picker")} onClose={() => setPickerMaterialId(undefined)}
            sections={[
                { label: t("Create"), choices: [
                    ...SHAPES.filter(shape => shape !== 'svg').map(shape => ({
                        id: shape, label: t(label(shape)), icon: shapeIcons[shape],
                        onChoose: () => act(() => {
                            const layer = shapeLayer(shape);
                            append({ ...layer, name: t(layer.name) }, pickerMaterial.id);
                        }),
                    })),
                    { id: 'text', label: t("Text"), icon: shapeIcons.text,
                        onChoose: () => act(() => append(scoreLayer('text', textPaths('Text')), pickerMaterial.id)) },
                ] },
                { label: t("Import"), choices: [
                    ...(Object.keys(importOptions) as ImportKind[]).map(kind => ({
                        id: kind, label: t(importOptions[kind].label), icon: shapeIcons[kind],
                        onChoose: () => chooseImport(kind, pickerMaterial.id),
                    })),
                    { id: 'model', label: t("3D model"), icon: shapeIcons.model,
                        onChoose: () => selectModel(pickerMaterial.id) },
                ] },
            ]}/>}
        {modelImport && <Suspense><ModelSelector t={t} onClose={() => setModelImport(undefined)}
            initial={modelImport.trace && { recipe: modelImport.trace.model, files: modelFiles.current.get(modelImport.trace.id) }}
            vector={{
                slots: 40 - layerCount,
                replaceSlots: modelImport.trace && p.woods.flatMap(wood => wood.layers)
                    .filter(layer => Object.values(modelImport.trace!.layers).includes(layer.id)).length,
                configuration: modelImport.trace?.vectorization,
                onApply: (selection, artwork, configuration, replace) => act(() => applyModelTrace(selection, artwork, configuration, replace)),
            }}/></Suspense>}
        {traceSource && <TraceImport source={traceSource} slots={40 - layerCount} onClose={() => setTraceSource(undefined)} onImport={layers => act(() => {
            appendLayers(layers, traceSource.materialId);
            fitPending.current = true;
            setTraceSource(undefined);
        })}/>}
        <div className="workspace">
            <aside className="left" aria-label={t("Layers and fabrication")}>
                <LayerStack woods={p.woods} activeWood={activeWood} selected={chosen?.id ?? null} onSelect={id => { selectLayer(id); if (view !== 'cut') selectView('material'); }}
                    onVisibility={setVisibility} onDrop={placeLayer} onAddWood={addWood} onAddShape={setPickerMaterialId}
                    onDuplicate={() => chosen && act(() => append({ ...chosen, id: uid(), name: t("{name} copy", { name: chosen.name }).slice(0, 80) }))}
                    onDelete={deleteSelection}/>
                <details className="project-controls">
                    <summary>{t("Hanging loop")}</summary>
                    <label className="check"><input type="checkbox" checked={p.hanger} onChange={e => patch({ hanger: e.currentTarget.checked })}/>{t("Add hanging loop")}</label>
                    {p.hanger && <>
                        <label className="field"><span>{t("Loop placement")}</span><select value={p.hangerMode} onChange={e => {
                            if (e.currentTarget.value === 'auto') patch({ hangerMode: 'auto' });
                            else patch({ hangerMode: 'manual', hangerPosition: loopPosition });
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
                        {hanging && !pending && <p className="hint">{connected ? resting : t("Connect loose pieces to confirm the hanging angle.")}</p>}
                    </>}
                </details>
                <details className="project-controls">
                    <summary>{t("Connections")} <span className={`connection-status ${connected ? 'good' : ''}`}>{connected ? t("Connected") : pieceCount ? t("{count} pieces", { count: pieceCount }) : ''}</span></summary>
                    <div className="pair">
                        <button disabled={pending || searchingBridges || (activeCut?.parts.length ?? 0) < 2 || bridgeCount >= 100} onClick={() => void findBridges()}>{t("Suggest bridges")}</button>
                        <button disabled={!drawingBridge && (pending || !activeCut || bridgeCount >= 100)} onClick={() => { setDrawingBridge(!drawingBridge); setBridgeStart(null); setView('material'); setPanMode(false); }}>{drawingBridge ? t("Cancel bridge") : t("Draw bridge")}</button>
                    </div>
                    {!!proposals.length && <div className="pair">
                        <button onClick={() => { patchWood({ bridges: [...activeWood.bridges, ...proposals.slice(0, 100 - bridgeCount)] }); setMessage(''); }}>{t("Accept {count}", { count: Math.min(proposals.length, 100 - bridgeCount) })}</button>
                        <button onClick={() => { setProposals([]); setMessage(''); }}>{t("Discard")}</button>
                    </div>}
                </details>
                <details className="project-controls">
                    <summary>{t("Export settings")}</summary>
                    <label className="field"><span>{t("Cut color")}</span><input type="color" value={p.cutColor} onChange={e => patch({ cutColor: e.currentTarget.value })}/></label>
                    <label className="field"><span>{t("Score color")}</span><input type="color" value={p.scoreColor} onChange={e => patch({ scoreColor: e.currentTarget.value })}/></label>
                    {p.woods.length > 1 && <label className="check">
                        <input type="checkbox" checked={p.includeLayoutGuides ?? false}
                            onChange={e => patch({ includeLayoutGuides: e.currentTarget.checked })}/>
                        {t("Include layout guides in SVG")}
                    </label>}
                    <div className="property-section">
                        <label className="check"><input type="checkbox" checked={wasteRelief.enabled}
                            onChange={e => updateWasteRelief({ enabled: e.currentTarget.checked })}/>{t("Add waste grid")}</label>
                        {wasteRelief.enabled && <>
                            <Num label={t("Grid spacing (mm)")} value={wasteRelief.spacing} min={MIN_WASTE_GRID_SPACING}
                                max={MAX_WASTE_GRID_SPACING} step={.5} onChange={spacing => updateWasteRelief({ spacing })}/>
                            <label className="field"><span>{t("Waste cut color")}</span><input type="color" value={wasteRelief.color}
                                onChange={e => updateWasteRelief({ color: e.currentTarget.value })}/></label>
                            {view === 'cut' && !pending && layout?.bounds && !layout.sections.some(sheet => sheet.wasteCuts.length)
                                ? <p className="hint">{t("No enclosed cutouts are larger than the grid spacing.")}</p>
                                : <p className="hint">{t("In your laser software, cut this color before the other cut lines.")}</p>}
                        </>}
                    </div>
                </details>
            </aside>
            <div className="stage" role="region" aria-label={t("Drawing workspace")}>
                <div className="viewbar">
                    <div className="view-tools">
                        <button type="button" className="primary add-shape" aria-haspopup="dialog"
                            onClick={() => setPickerMaterialId(activeWood.id)}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                            {t("Add shape")}
                        </button>
                        <div className="tabs" aria-label={t("Views")}>
                            <button aria-pressed={view === 'material'} onClick={() => selectView('material')}>{t("Design")}</button>
                            <button aria-pressed={view === 'cut'} onClick={() => selectView('cut')}>{t("Cut layout")}</button>
                            <button aria-pressed={view === '3d'} onClick={() => selectView('3d')}>{t("3D preview")}</button>
                        </div>
                    </div>
                    {view === '3d' ? <label className="check"><input type="checkbox" checked={sway} onChange={e => setSway(e.currentTarget.checked)}/>{t("Sway")}</label> :
                        <div className="zoom">
                            {view === 'material' && <button className="pan-tool" aria-pressed={panMode} title={t("Pan canvas (hold Space or drag with middle button)")} onClick={() => setPanMode(!panMode)}>{t("Pan")}</button>}
                            <button aria-label={t("Zoom out")} onClick={() => zoomBy(1 / 1.2)}>−</button>
                            <button onClick={fit}>{t("Fit")}</button>
                            <button aria-label={t("Zoom in")} onClick={() => zoomBy(1.2)}>+</button>
                        </div>}
                </div>
                <div className="canvas" ref={canvasHost}>
                    {view === '3d' && pieceCount && r ? <Preview result={r} sway={sway} onUnavailable={fallbackToDesign}/> :
                    <svg ref={svg} tabIndex={view !== '3d' ? 0 : undefined} role="img" aria-label={t("Ornament design preview")}
                        className={panning ? 'panning' : panMode || spaceHeld || view === 'cut' ? 'can-pan' : drawingBridge ? 'drawing-bridge' : undefined}
                        viewBox={`${left} ${top} ${span} ${span}`} onPointerDown={pointerDown} onPointerMove={pointerMove}
                        onPointerUp={e => finishDrag(e.pointerId, true)} onPointerCancel={e => finishDrag(e.pointerId, false)} onLostPointerCapture={e => finishDrag(e.pointerId, false)}>
                        <defs><pattern id="grid" x="-5" y="-5" width="10" height="10" patternUnits="userSpaceOnUse">
                            <path className="canvas-grid-line" d="M5 0v10M0 5h10" vectorEffect="non-scaling-stroke"/>
                        </pattern></defs>
                        <rect className="canvas-grid" x={left + (span - gridWidth) / 2} y={top + (span - gridHeight) / 2}
                            width={gridWidth} height={gridHeight} fill="url(#grid)"/>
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
                        {view === 'material' && r?.parts.slice(1).map((part, i) => <path key={i} d={pathData(part)} fill="#df6848" opacity=".48" pointerEvents="none"/>)}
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
                        {view === 'material' && patternCenter && !drawingBridge && <g className="pattern-origin" transform={`translate(${patternCenter.X} ${patternCenter.Y})`}>
                            <circle className="pattern-center-mark" r={span * .015} vectorEffect="non-scaling-stroke"/>
                            <path d={`M${-span * .01},0H${span * .01}M0,${-span * .01}V${span * .01}`} vectorEffect="non-scaling-stroke"/>
                            <circle className="pattern-center-handle" r={span * .03} fill="transparent" onPointerDown={startPatternDrag}><title>{t("Move pattern center")}</title></circle>
                        </g>}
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
                    </svg>}
                    {!layerCount && <div className="empty-canvas">{t("Add a shape to start")}</div>}
                    {!!layerCount && view === 'cut' && !pending && !layout?.bounds && <div className="empty-canvas">{t("No cut paths in visible materials")}</div>}
                </div>
                <div className="stage-footer">
                    <span>{displayBounds ? `${displayBounds.w.toFixed(1)} × ${displayBounds.h.toFixed(1)} mm` : t("Millimetres")}</span>
                    <span>{t(stageHint)}</span>
                </div>
                <div className="notice" role="status" hidden={!pending && !error && !message}>{pending ? t("Updating geometry…") : (error && t(error)) || notice}</div>
            </div>
            <aside className="right" aria-label={t("Properties")}>
                {chosenBridge ? <BridgeControls key={chosenBridge.id} bridge={chosenBridge} index={activeWood.bridges.indexOf(chosenBridge)}
                    onChange={next => patchWood({ bridges: activeWood.bridges.map(item => item.id === next.id ? next : item) })}
                    onDelete={() => deleteBridge(chosenBridge.id)} onEdit={setEditingBridge}/> :
                    chosen ? <LayerProperties key={chosen.id} layer={chosen} woods={p.woods} woodId={activeWood.id}
                        onMove={woodId => placeLayer(chosen.id, { woodId, after: false })} onChange={edit} onText={(text, font) => {
                        if (chosen?.type === 'score') act(() => edit({ ...chosen, text, font, paths: textPaths(text, font === 'single') }));
                    }}/> : <WoodProperties key={activeWood.id} wood={activeWood} onChange={patchWood}/>}
            </aside>
        </div>
    </div>;
}

function BridgeControls({ bridge, index, onChange, onDelete, onEdit }: {
    bridge: Bridge; index: number; onChange: (bridge: Bridge) => void; onDelete: () => void; onEdit: (editing: boolean) => void;
}) {
    return <section className="bridge-properties" onFocus={e => { if (e.target instanceof HTMLInputElement) onEdit(true); }}
        onBlur={e => { if (!(e.relatedTarget instanceof HTMLInputElement && e.currentTarget.contains(e.relatedTarget))) onEdit(false); }}>
        <h2>{t("Bridge {number}", { number: index + 1 })}</h2>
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
