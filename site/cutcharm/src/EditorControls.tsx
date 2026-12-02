import { t } from './i18n';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import {
    label, layerFillPattern, hasResizableAxes, shapeAspect, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE, MIN_ASPECT, MAX_ASPECT,
    MODES, PATTERNS, SCORE_STYLES, MAZE_STYLES, TREE_STYLES, LEAF_STYLES, SNOWFLAKE_TIPS, PACKED_SHAPES, WOOD_LIMIT,
    DEFAULT_MAZE_DENSITY, DEFAULT_VORONOI_DENSITY, DEFAULT_SCROLL_COUNT, DEFAULT_MIN_PATTERN_FEATURE,
    DEFAULT_SNOWFLAKE_BRANCHES, DEFAULT_SNOWFLAKE_WIDTH, DEFAULT_CRESCENT_THICKNESS, DEFAULT_BELL_FLARE,
    DEFAULT_SCALLOPS, DEFAULT_SCALLOP_DEPTH, DEFAULT_FLOWER_RINGS, DEFAULT_LATTICE_TILE, DEFAULT_TRUCHET_TILE, DEFAULT_VEIN_PAIRS,
    DEFAULT_GUILLOCHE_LOBES, DEFAULT_GUILLOCHE_OVERLAP, DEFAULT_GUILLOCHE_SPACING,
    DEFAULT_TWIST_COUNT, DEFAULT_SQUARE_TWIST, DEFAULT_STAR_TWIST, DEFAULT_TWIST_POINTS, DEFAULT_TWIST_DEPTH,
    DEFAULT_MIN_MOTIF_SIZE, DEFAULT_MAX_MOTIF_SIZE, type Layer, type Shape, type WoodLayer,
} from './model';
import { gearProfile } from './geometry';

export function Num({ label, value, onChange, min, max, step = 1 }: {
    label: string;
    value: number;
    onChange: (n: number) => void;
    min: number;
    max: number;
    step?: number;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    return <label className="field"><span>{label}</span><input
        type="number" min={min} max={max} step={step} value={draft ?? +value.toFixed(3)}
        onChange={e => {
            const n = e.currentTarget.valueAsNumber;
            setDraft(e.currentTarget.value);
            if (n >= min && n <= max && n !== value) onChange(n);
        }}
        onBlur={e => {
            const n = e.currentTarget.valueAsNumber;
            setDraft(null);
            if (Number.isFinite(n) && (n < min || n > max)) {
                const clamped = Math.max(min, Math.min(max, n));
                if (clamped !== value) onChange(clamped);
            }
        }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    /></label>;
}

function SeedControl({ value, onChange, label = 'Random seed', action = 'Randomize seed' }: {
    value: number;
    onChange: (seed: number) => void;
    label?: string;
    action?: string;
}) {
    return <div className="seed-control">
        <Num label={t(label)} min={0} max={0xffffffff} value={value} onChange={seed => onChange(Math.round(seed))}/>
        <button type="button" aria-label={t(action)} title={t(action)} onClick={() => {
            const [seed] = crypto.getRandomValues(new Uint32Array(1));
            onChange(seed === value ? (seed + 1) >>> 0 : seed);
        }}><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
            <rect x="2" y="2" width="16" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5"/>
            <circle cx="6" cy="6" r="1.25"/><circle cx="14" cy="6" r="1.25"/><circle cx="10" cy="10" r="1.25"/>
            <circle cx="6" cy="14" r="1.25"/><circle cx="14" cy="14" r="1.25"/>
        </svg></button>
    </div>;
}
export type LayerDrop = { woodId: string; layerId?: string; after: boolean };

function AddMaterialButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
    const label = t("Add material");
    return <button type="button" className="layer-action" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
    </button>;
}

function LayerMenu({ name, onDuplicate, onDelete, canDelete }: {
    name: string;
    onDuplicate?: () => void;
    onDelete: () => void;
    canDelete: boolean;
}) {
    const id = useId();
    const trigger = useRef<HTMLButtonElement>(null);
    const menu = useRef<HTMLDivElement>(null);
    const label = t("Actions for {name}", { name: name || t(onDuplicate ? "Layer" : "Material layer") });
    const actions = (panel: HTMLDivElement) => [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const handleKeys = (event: KeyboardEvent<HTMLDivElement>) => {
        event.stopPropagation();
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = actions(event.currentTarget);
        if (!items.length) return;
        const index = items.findIndex(item => item === document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
    };
    const run = (action: () => void) => {
        menu.current?.hidePopover();
        action();
    };
    return <>
        <button ref={trigger} type="button" className="layer-menu-trigger" popoverTarget={id}
            aria-label={label} aria-haspopup="menu" title={label}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="4" cy="10" r="1.5"/><circle cx="10" cy="10" r="1.5"/><circle cx="16" cy="10" r="1.5"/>
            </svg>
        </button>
        <div ref={menu} className="layer-menu" id={id} popover="auto" role="menu" aria-label={label} tabIndex={-1}
            onToggle={event => {
                if (event.newState !== 'open') return;
                const panel = event.currentTarget;
                if (!CSS.supports('position-area', 'bottom span-left')) {
                    const anchor = trigger.current!.getBoundingClientRect();
                    const top = anchor.bottom + panel.offsetHeight + 4 > window.innerHeight
                        ? anchor.top - panel.offsetHeight - 4 : anchor.bottom + 4;
                    panel.style.left = `${Math.max(4, anchor.right - panel.offsetWidth)}px`;
                    panel.style.top = `${Math.max(4, top)}px`;
                }
                (actions(panel)[0] ?? panel).focus({ preventScroll: true });
            }}
            onKeyDown={handleKeys}
            onBlur={event => {
                if (event.relatedTarget && event.relatedTarget !== trigger.current &&
                    !event.currentTarget.contains(event.relatedTarget) && event.currentTarget.matches(':popover-open'))
                    event.currentTarget.hidePopover();
            }}>
            {onDuplicate && <button type="button" role="menuitem" tabIndex={-1} onClick={() => run(onDuplicate)}>{t("Duplicate layer")}</button>}
            <button type="button" role="menuitem" tabIndex={-1} disabled={!canDelete}
                onClick={() => run(onDelete)}>{t(onDuplicate ? "Delete layer" : "Delete material layer")}</button>
        </div>
    </>;
}

export function LayerStack({ woods, activeWood, selected, onSelect, onVisibility, onDrop, onDuplicate, onDelete, onAddWood }: {
    woods: WoodLayer[];
    activeWood: WoodLayer;
    selected: string | null;
    onSelect: (id: string) => void;
    onVisibility: (id: string, visible: boolean) => void;
    onDrop: (id: string, target: LayerDrop) => void;
    onDuplicate: () => void;
    onDelete: () => void;
    onAddWood: () => void;
}) {
    const list = useRef<HTMLUListElement>(null);
    const [contextRow, setContextRow] = useState<string | null>(null);
    const [drop, setDrop] = useState<(LayerDrop & { wood: boolean }) | null>(null);
    const drag = useRef<{ id: string; wood: boolean; drop: typeof drop } | null>(null);
    const scroll = useRef(0);
    useEffect(() => () => cancelAnimationFrame(scroll.current), []);
    useLayoutEffect(() => {
        if (contextRow !== (selected ?? activeWood.id)) return;
        const trigger = list.current?.querySelector<HTMLButtonElement>('.layer.selected .layer-menu-trigger');
        if (trigger && !trigger.nextElementSibling?.matches(':popover-open')) {
            trigger.focus({ preventScroll: true });
            trigger.click();
        }
        setContextRow(null);
    }, [contextRow, selected, activeWood.id]);

    function openContext(event: MouseEvent, id: string) {
        event.preventDefault();
        onSelect(id);
        setContextRow(id);
    }

    function runLayerAction(action: () => void) {
        action();
        requestAnimationFrame(() => {
            list.current?.querySelector<HTMLButtonElement>('.layer.selected :is(.layer-name, .wood-name)')?.focus({ preventScroll: true });
        });
    }
    const start = (e: PointerEvent<HTMLButtonElement>, id: string, wood: boolean) => {
        if (e.button !== 0) return;
        drag.current = { id, wood, drop: null };
        e.currentTarget.setPointerCapture(e.pointerId);
    };
    const updateDrop = (x: number, y: number) => {
        if (!drag.current) return;
        const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-wood-row], [data-layer-id]');
        const layerId = target?.dataset.layerId;
        const woodId = target?.closest<HTMLElement>('[data-wood-id]')?.dataset.woodId;
        const box = target?.getBoundingClientRect();
        const next = woodId && box && list.current?.contains(target) && (layerId ?? woodId) !== drag.current.id && !(drag.current.wood && layerId)
            ? { woodId, layerId, wood: drag.current.wood, after: y > box.top + box.height / 2 }
            : null;
        drag.current.drop = next;
        setDrop(next);
    };
    const move = ({ clientX: x, clientY: y }: PointerEvent<HTMLButtonElement>) => {
        updateDrop(x, y);
        cancelAnimationFrame(scroll.current);
        const viewport = [list.current?.closest('aside'), list.current?.closest('.studio')].find(element =>
            element && element.scrollHeight > element.clientHeight && getComputedStyle(element).overflowY === 'auto');
        if (!drag.current || !viewport) return;
        const box = viewport.getBoundingClientRect();
        if (x < box.left || x > box.right) return;
        const step = y < box.top + 32 ? -8 : y > box.bottom - 32 ? 8 : 0;
        if (!step) return;
        const advance = () => {
            const previous = viewport.scrollTop;
            viewport.scrollTop += step;
            if (viewport.scrollTop === previous) return;
            updateDrop(x, y);
            scroll.current = requestAnimationFrame(advance);
        };
        scroll.current = requestAnimationFrame(advance);
    };
    const end = (apply: boolean) => {
        cancelAnimationFrame(scroll.current);
        const current = drag.current;
        drag.current = null;
        setDrop(null);
        if (apply && current?.drop) onDrop(current.id, current.drop);
    };
    const moveWithKeys = (event: KeyboardEvent<HTMLButtonElement>, id: string, material?: WoodLayer) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const after = event.key === 'ArrowDown';
        const items = material?.layers ?? woods;
        const index = items.findIndex(item => item.id === id);
        const neighbor = items[index + (after ? -1 : 1)];
        if (neighbor) onDrop(id, material ? { woodId: material.id, layerId: neighbor.id, after } : { woodId: neighbor.id, after });
    };
    const grip = (id: string, name: string, material?: WoodLayer) => <button className="layer-grip" type="button" aria-label={t("Reorder {name}", { name })}
        title={t("Drag or use arrow keys to reorder {name}", { name })}
        onPointerDown={e => start(e, id, !material)} onPointerMove={move} onPointerUp={() => end(true)}
        onKeyDown={e => moveWithKeys(e, id, material)}
        onPointerCancel={() => end(false)} onLostPointerCapture={() => end(false)}>⠿</button>;
    const dropMark = (match: boolean) => match && drop ? drop.after ? ' drop-after' : ' drop-before' : '';
    return <section className="layer-panel">
        <div className="panel-heading"><h2>{t("Layers")}</h2><AddMaterialButton onClick={onAddWood} disabled={woods.length >= WOOD_LIMIT}/></div>
        <ul className="layers wood-stack" ref={list} aria-label={t("Material layers")}>
            {[...woods].reverse().map(wood => <li key={wood.id} data-wood-id={wood.id}>
                <div data-wood-row="" onContextMenu={event => openContext(event, wood.id)} className={`layer wood-row${activeWood.id === wood.id ? ' current-wood' : ''}${!selected && activeWood.id === wood.id ? ' selected' : ''}${drop?.woodId === wood.id && !drop.layerId ? drop.wood ? dropMark(true) : ' drop-inside' : ''}`}>
                    {grip(wood.id, wood.name)}
                    <button className="wood-name" aria-pressed={!selected && activeWood.id === wood.id} onClick={() => onSelect(wood.id)}>
                        <span className="wood-swatch" style={{ backgroundColor: wood.color }} aria-hidden="true"/>
                        <strong>{wood.name}</strong><small>{wood.thickness} mm</small>
                    </button>
                    <input className="layer-visible" type="checkbox" checked={wood.visible} aria-label={t("Show {name}", { name: wood.name })}
                        onChange={e => onVisibility(wood.id, e.currentTarget.checked)}/>
                    {!selected && activeWood.id === wood.id && <LayerMenu name={wood.name} canDelete={woods.length > 1}
                        onDelete={() => runLayerAction(onDelete)}/>}
                </div>
                {!!wood.layers.length && <ul className="layers wood-children" aria-label={t("Shapes in {name}", { name: wood.name })}>
                    {[...wood.layers].reverse().map(layer => <li key={layer.id} data-layer-id={layer.id} onContextMenu={event => openContext(event, layer.id)}
                        className={`layer${selected === layer.id ? ' selected' : ''}${dropMark(drop?.layerId === layer.id)}`}>
                        {grip(layer.id, layer.name, wood)}
                        <button className="layer-name" aria-pressed={selected === layer.id} onClick={() => onSelect(layer.id)}>
                            <strong>{layer.name}</strong><small>{layer.type === 'shape' ? t(label(layer.design)) : t("Scoring")}</small>
                        </button>
                        <input className="layer-visible" type="checkbox" checked={layer.visible} aria-label={t("Show {name}", { name: layer.name })}
                            onChange={e => onVisibility(layer.id, e.currentTarget.checked)}/>
                        {selected === layer.id && <LayerMenu name={layer.name} canDelete
                            onDuplicate={() => runLayerAction(onDuplicate)} onDelete={() => runLayerAction(onDelete)}/>}
                    </li>)}
                </ul>}
            </li>)}
        </ul>
    </section>;
}

export function WoodProperties({ wood, onChange }: { wood: WoodLayer; onChange: (changes: Partial<WoodLayer>) => void }) {
    return <section className="properties">
        <h2>{t("Material layer")}</h2>
        <label className="field"><span>{t("Name")}</span><input value={wood.name} maxLength={80} onChange={e => onChange({ name: e.currentTarget.value })}/></label>
        <Num label={t("Stock thickness (mm)")} value={wood.thickness} min={.5} max={12} step={.5} onChange={thickness => onChange({ thickness })}/>
        <label className="field"><span>{t("Material color")}</span><input type="color" value={wood.color} onChange={e => onChange({ color: e.currentTarget.value })}/></label>
    </section>;
}

const shapeIcons = {
    circle: <circle cx="12" cy="12" r="8"/>,
    rectangle: <rect x="4" y="6" width="16" height="12" rx="1"/>,
    polygon: <path d="m12 3 8.5 6-3.2 10H6.7L3.5 9z"/>,
    star: <path d="m12 3 2.7 5.7 6.3.8-4.6 4.4 1.1 6.3-5.5-3-5.5 3 1.1-6.3L3 9.5l6.3-.8z"/>,
    heart: <path d="M12 20S3 14.8 3 9a4.5 4.5 0 0 1 9-1 4.5 4.5 0 0 1 9 1c0 5.8-9 11-9 11Z"/>,
    gear: <path d="m10 3-.5 2.6-2 .9-2.2-1.4-2.2 3.7 2.1 1.6v2.2l-2.1 1.6 2.2 3.7 2.3-1.2 1.9 1 .5 2.3h4l.5-2.3 1.9-1 2.3 1.2 2.2-3.7-2.1-1.6v-2.2l2.1-1.6-2.2-3.7-2.2 1.4-2-.9L14 3z"/>,
    leaf: <path d="M12 2C15 6 20 10 18 15c-1 2.6-3.5 4-5.3 4.2L12.7 22h-1.4v-2.8C9 19 6 16.9 5.8 14.2 5.5 10 9 6 12 2Z"/>,
    'christmas-tree': <path d="M12 2l4 6h-2l4 5h-2l4.5 5H14v4h-4v-4H3.5L8 13H6l4-5H8z"/>,
    egg: <path d="M12 2c3.6 0 7 6.6 7 12a7 7 0 0 1-14 0c0-5.4 3.4-12 7-12Z"/>,
    snowflake: <path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M3.8 10.5l4.1-1.1-1.1-4.1m13.4 8.2-4.1 1.1 1.1 4.1m-13.4-5.2 4.1 1.1-1.1 4.1m13.4-8.2-4.1-1.1 1.1-4.1"/>,
    'crescent-moon': <path d="M17.5 3.9A8.8 8.8 0 1 0 17.5 20.1 8.9 8.9 0 0 1 17.5 3.9Z"/>,
    bell: <path d="M12 3c-3.1 0-5 2.4-5 6 0 3-1.3 5.2-3 7-.6.7.5 1.8 8 1.8s8.6-1.1 8-1.8c-1.7-1.8-3-4-3-7 0-3.6-1.9-6-5-6ZM9.7 18a2.3 2.3 0 0 0 4.6 0"/>,
    'scalloped-medallion': <path d="M12 3c1.7-1.4 3.4-.7 4.1 1.4 2.2-.3 3.4 1 3.1 3.1 2.1.7 2.8 2.5 1.4 4.1 1.4 1.7.7 3.4-1.4 4.1.3 2.2-1 3.4-3.1 3.1-.7 2.1-2.5 2.8-4.1 1.4-1.7 1.4-3.4.7-4.1-1.4-2.2.3-3.4-1-3.1-3.1-2.1-.7-2.8-2.5-1.4-4.1-1.4-1.7-.7-3.4 1.4-4.1-.3-2.2 1-3.4 3.1-3.1C8.6 2.3 10.3 1.6 12 3Z"/>,
    ghost: <path d="M12 3c4.2 0 6 3.7 6 7 0 3.1 1.6 5.4 2.3 8-1 2.7-3.9 2.7-5.3.8-1.4 2.8-4.3 2.8-5.7.3-1.8 2.1-4.6 1.2-5.6-.9C4.8 15 6 13 6 10c0-3.7 1.9-7 6-7zM10 10v1m4-1v1m-2.3 3h.6"/>,
    flower: <path d="M12 7c-5.7-7.9-10.6 1.4-5.2 4.3-7.8 1.5-1.9 10.1 2.4 6.4 1.4 6.3 9.5 5.3 6.4-1.2 6.5 3.4 8.5-6.7 2-6.7C22 4.4 13.1.8 12 7zM12 10a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"/>,
    butterfly: <path d="M12 10C10 6 4 2 3 6c-.7 3.4 1.8 6.4 4.8 7.3C3 15.1 4.5 21 9 19.3c1.2-.5 2-1.7 3-3.4 1 1.7 1.8 2.9 3 3.4 4.5 1.7 6-4.2 1.2-6C19.2 12.4 21.7 9.4 21 6c-1-4-7 0-9 4zM12 10c0-2.2-.7-3.7-2.1-5m2.1 5c0-2.2.7-3.7 2.1-5"/>,
};

export function ShapeTools({ onAdd, onImport, onBitmap, onModel, onText }: {
    onAdd: (shape: Shape) => void;
    onImport: (scoring: boolean) => void;
    onBitmap: () => void;
    onModel: () => void;
    onText: () => void;
}) {
    return <div className="shape-tools" role="group" aria-label={t("Add layers")}>
        {(Object.keys(shapeIcons) as (keyof typeof shapeIcons)[]).map(shape => <button key={shape} aria-label={t("Add {shape}", { shape: t(label(shape)) })} onClick={() => onAdd(shape)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{shapeIcons[shape]}</svg><span>{t(label(shape))}</span>
        </button>)}
        <div className="tool-divider"/>
        <button onClick={() => onImport(false)}>{t("Import shape")}</button>
        <button onClick={onBitmap}>{t("Import bitmap")}</button>
        <button onClick={onModel}>{t("Import GLB")}</button>
        <button onClick={onText}>{t("Add text")}</button>
        <button onClick={() => onImport(true)}>{t("Import scoring")}</button>
    </div>;
}

export function LayerProperties({ layer, onChange, onText, woods, woodId, onMove }: {
    layer?: Layer;
    woods: WoodLayer[];
    woodId: string;
    onMove: (woodId: string) => void;
    onChange: (layer: Layer) => void;
    onText: (text: string, font: 'outline' | 'single') => void;
}) {
    if (!layer) return <section><h2>{t("Properties")}</h2><p className="hint">{t("Select a layer on the canvas or in the list.")}</p></section>;
    const gear = layer.type === 'shape' && layer.shape === 'gear' ? gearProfile(layer) : undefined;
    const pattern = layer.type === 'shape' ? layerFillPattern(layer) : undefined;
    const resizableAxes = hasResizableAxes(layer);
    const uniform = !resizableAxes || layer.uniformScaling !== false;
    const height = resizableAxes ? layer.size * layer.aspect : 0;
    return <section className="properties">
        <h2>{t("Properties")}</h2>
        <label className="field"><span>{t("Name")}</span><input value={layer.name} maxLength={80} onChange={e => onChange({ ...layer, name: e.currentTarget.value })}/></label>
        {woods.length > 1 && <label className="field"><span>{t("Material layer")}</span><select value={woodId} onChange={e => onMove(e.currentTarget.value)}>
            {[...woods].reverse().map(wood => <option key={wood.id} value={wood.id}>{wood.name}</option>)}
        </select></label>}
        {layer.type === 'shape' && <>
            <div className="property-section">
                <h3>{layer.shape === 'svg' ? t("SVG shape") : t(label(layer.shape))}</h3>
                <Num label={t(resizableAxes ? "Width (mm)" : "Size (mm)")} value={layer.size} step={resizableAxes ? .1 : 1}
                    min={uniform ? MIN_SHAPE_SIZE : Math.max(MIN_SHAPE_SIZE, height / MAX_ASPECT)}
                    max={uniform ? MAX_SHAPE_SIZE : Math.min(MAX_SHAPE_SIZE, height / MIN_ASPECT)}
                    onChange={size => onChange({ ...layer, size, aspect: uniform ? layer.aspect : shapeAspect(size, height) })}/>
                {resizableAxes && <>
                    <Num label={t("Height (mm)")} value={height} step={.1}
                        min={uniform ? MIN_SHAPE_SIZE * layer.aspect : layer.size * MIN_ASPECT}
                        max={uniform ? MAX_SHAPE_SIZE * layer.aspect : layer.size * MAX_ASPECT}
                        onChange={nextHeight => {
                            const size = Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_SIZE, nextHeight / layer.aspect));
                            onChange(uniform ? { ...layer, size } : { ...layer, aspect: shapeAspect(layer.size, nextHeight) });
                        }}/>
                    <label className="check"><input type="checkbox" checked={uniform}
                        onChange={e => onChange({ ...layer, uniformScaling: e.currentTarget.checked })}/>{t("Uniform scaling")}</label>
                </>}
                {['star', 'polygon', 'gear'].includes(layer.shape) && <Num label={t(layer.shape === 'gear' ? "Teeth" : "Points")} min={3} max={24} value={layer.points} onChange={points => onChange({ ...layer, points: Math.round(points) })}/>}
                {(layer.shape === 'star' || layer.shape === 'gear') && <Num label={t("Inner radius ratio")} min={.2} max={.9} step={.05} value={layer.depth} onChange={depth => onChange({ ...layer, depth })}/>}
                {gear && <><Num label={t("Tooth wall angle (°)")} min={gear.min} max={gear.max} step={.5} value={gear.angle}
                    onChange={toothWallAngle => onChange({ ...layer, toothWallAngle })}/>
                    <p className="hint">{t("Positive angles taper toward the tip.")}</p></>}
                {layer.shape === 'christmas-tree' && <>
                    <label className="field"><span>{t("Tree style")}</span><select value={layer.treeStyle ?? 'classic'}
                        onChange={e => onChange({ ...layer, treeStyle: e.currentTarget.value as typeof layer.treeStyle })}>
                        {TREE_STYLES.map(style => <option key={style} value={style}>{t(label(style))}</option>)}
                    </select></label>
                    {layer.treeStyle === 'detailed' && <>
                        <label className="check"><input type="checkbox" checked={layer.treeTrunk ?? false}
                            onChange={e => onChange({ ...layer, treeTrunk: e.currentTarget.checked })}/>{t("Add trunk")}</label>
                        <SeedControl label={t("Tree seed")} action={t("Randomize tree seed")} value={layer.treeSeed ?? 0}
                            onChange={treeSeed => onChange({ ...layer, treeSeed })}/>
                    </>}
                </>}
                {layer.shape === 'leaf' && <>
                    <label className="field"><span>{t("Leaf style")}</span><select value={layer.leafStyle ?? 'smooth'}
                        onChange={e => onChange({ ...layer, leafStyle: e.currentTarget.value as typeof layer.leafStyle })}>
                        {LEAF_STYLES.map(style => <option key={style} value={style}>{t(label(style))}</option>)}
                    </select></label>
                    <SeedControl label={t("Leaf seed")} action={t("Randomize leaf seed")} value={layer.leafSeed ?? 0}
                        onChange={leafSeed => onChange({ ...layer, leafSeed })}/>
                </>}
                {layer.shape === 'snowflake' && <>
                    <Num label={t("Branch pairs")} min={0} max={4} value={layer.snowflakeBranches ?? DEFAULT_SNOWFLAKE_BRANCHES}
                        onChange={count => onChange({ ...layer, snowflakeBranches: Math.round(count) })}/>
                    <Num label={t("Arm width (%)")} min={6} max={18} value={layer.snowflakeWidth ?? DEFAULT_SNOWFLAKE_WIDTH}
                        onChange={snowflakeWidth => onChange({ ...layer, snowflakeWidth })}/>
                    <label className="field"><span>{t("Tip shape")}</span><select value={layer.snowflakeTip ?? 'pointed'}
                        onChange={e => onChange({ ...layer, snowflakeTip: e.currentTarget.value as typeof layer.snowflakeTip })}>
                        {SNOWFLAKE_TIPS.map(tip => <option key={tip} value={tip}>{t(label(tip))}</option>)}
                    </select></label>
                    <SeedControl label={t("Snowflake seed")} action={t("Randomize snowflake seed")} value={layer.snowflakeSeed ?? 0}
                        onChange={snowflakeSeed => onChange({ ...layer, snowflakeSeed })}/>
                </>}
                {layer.shape === 'crescent-moon' && <>
                    <Num label={t("Thickness (%)")} min={12} max={55} value={layer.crescentThickness ?? DEFAULT_CRESCENT_THICKNESS}
                        onChange={crescentThickness => onChange({ ...layer, crescentThickness })}/>
                    <label className="check"><input type="checkbox" checked={layer.crescentBlunt ?? false}
                        onChange={e => onChange({ ...layer, crescentBlunt: e.currentTarget.checked })}/>{t("Blunt tips")}</label>
                </>}
                {layer.shape === 'bell' && <>
                    <Num label={t("Rim flare (%)")} min={10} max={55} value={layer.bellFlare ?? DEFAULT_BELL_FLARE}
                        onChange={bellFlare => onChange({ ...layer, bellFlare })}/>
                    <label className="check"><input type="checkbox" checked={layer.bellClapper ?? true}
                        onChange={e => onChange({ ...layer, bellClapper: e.currentTarget.checked })}/>{t("Add clapper")}</label>
                </>}
                {layer.shape === 'scalloped-medallion' && <>
                    <Num label={t("Scallops")} min={4} max={24} value={layer.scallops ?? DEFAULT_SCALLOPS}
                        onChange={count => onChange({ ...layer, scallops: Math.round(count) })}/>
                    <Num label={t("Scallop depth (%)")} min={3} max={25} value={layer.scallopDepth ?? DEFAULT_SCALLOP_DEPTH}
                        onChange={scallopDepth => onChange({ ...layer, scallopDepth })}/>
                </>}
                {layer.shape === 'ghost' && <label className="check"><input type="checkbox" checked={layer.ghostFace ?? true}
                    onChange={e => onChange({ ...layer, ghostFace: e.currentTarget.checked })}/>{t("Face cutouts")}</label>}
                {layer.shape === 'flower' && <Num label={t("Petal rings")} min={1} max={3} value={layer.flowerRings ?? DEFAULT_FLOWER_RINGS}
                    onChange={rings => onChange({ ...layer, flowerRings: Math.round(rings) })}/>}
                {layer.shape === 'butterfly' && <label className="check"><input type="checkbox" checked={layer.butterflyAntennae ?? true}
                    onChange={e => onChange({ ...layer, butterflyAntennae: e.currentTarget.checked })}/>{t("Antennae")}</label>}
                {(layer.shape === 'ghost' || layer.shape === 'flower' || layer.shape === 'butterfly') &&
                    <SeedControl label={t(label(layer.shape) + " seed")} action={t("Randomize " + layer.shape + " seed")} value={layer.shapeSeed ?? 0}
                        onChange={shapeSeed => onChange({ ...layer, shapeSeed })}/>}
            </div>
            <div className="property-section">
                <label className="field"><span>{t("Mode")}</span><select value={layer.design} onChange={e => onChange({ ...layer, design: e.currentTarget.value as typeof layer.design })}>
                    {MODES.map(mode => <option key={mode} value={mode}>{t(label(mode))}</option>)}
                </select></label>
                {layer.design === 'outlined' && <>
                    <Num label={t("Outline width (mm)")} min={.5} max={20} step={.1} value={layer.border} onChange={border => onChange({ ...layer, border })}/>
                    <label className="field"><span>{t("Fill pattern")}</span><select className="pattern-select" value={layer.pattern} onChange={e => onChange({ ...layer, pattern: e.currentTarget.value as typeof layer.pattern })}>
                        {PATTERNS.map(pattern => <option key={pattern} value={pattern}>{t(label(pattern))}</option>)}
                    </select></label>
                </>}
                {layer.design === 'scoring' && <>
                    <label className="field"><span>{t("Score pattern")}</span><select className="pattern-select" value={layer.scoreStyle} onChange={e => onChange({ ...layer, scoreStyle: e.currentTarget.value as typeof layer.scoreStyle })}>
                        {SCORE_STYLES.map(style => <option key={style} value={style}>{t(label(style))}</option>)}
                    </select></label>
                    {layer.scoreStyle === 'crosshatch' && <>
                        <Num label={t("Line spacing (mm)")} min={.25} max={12} step={.05} value={layer.scoreSpacing} onChange={scoreSpacing => onChange({ ...layer, scoreSpacing })}/>
                        <Num label={t("Pattern angle (°)")} min={-180} max={180} value={layer.scoreAngle} onChange={scoreAngle => onChange({ ...layer, scoreAngle })}/>
                    </>}
                </>}
                {pattern && <>
                    {pattern === 'maze' ? <>
                        <label className="field"><span>{t("Maze style")}</span><select value={layer.mazeStyle ?? 'circular'}
                            onChange={e => onChange({ ...layer, mazeStyle: e.currentTarget.value as typeof layer.mazeStyle })}>
                            {MAZE_STYLES.map(style => <option key={style} value={style}>{style === 'rectangular' ? t("Right-angle") : t("Circular")}</option>)}
                        </select></label>
                        <Num label={t("Maze density")} min={1} max={24} value={layer.mazeDensity ?? DEFAULT_MAZE_DENSITY}
                            onChange={density => onChange({ ...layer, mazeDensity: Math.round(density) })}/>
                    </> : pattern === 'twisted-shapes' ? <>
                        <label className="field"><span>{t("Base shape")}</span><select value={layer.twistShape ?? 'square'}
                            onChange={e => onChange({ ...layer, twistShape: e.currentTarget.value as 'square' | 'star' })}>
                            <option value="square">{t("Square")}</option><option value="star">{t("Star")}</option>
                        </select></label>
                        <Num label={t("Copies")} min={1} max={24} value={layer.twistCount ?? DEFAULT_TWIST_COUNT}
                            onChange={count => onChange({ ...layer, twistCount: Math.round(count) })}/>
                        {layer.twistShape === 'star' ? <>
                            <Num label={t("Star points")} min={3} max={24} value={layer.twistPoints ?? DEFAULT_TWIST_POINTS}
                                onChange={points => onChange({ ...layer, twistPoints: Math.round(points) })}/>
                            <Num label={t("Star inner radius ratio")} min={.2} max={.9} step={.05} value={layer.twistDepth ?? DEFAULT_TWIST_DEPTH}
                                onChange={twistDepth => onChange({ ...layer, twistDepth })}/>
                            <Num key="star-twist" label={t("Twist per copy (°)")} min={.5} max={180 / Math.round(layer.twistPoints ?? DEFAULT_TWIST_POINTS)} step={.5}
                                value={Math.min(layer.starTwist ?? DEFAULT_STAR_TWIST, 180 / Math.round(layer.twistPoints ?? DEFAULT_TWIST_POINTS))}
                                onChange={starTwist => onChange({ ...layer, starTwist })}/>
                        </> : <Num key="square-twist" label={t("Twist per copy (°)")} min={5} max={45} value={layer.squareTwist ?? DEFAULT_SQUARE_TWIST}
                            onChange={squareTwist => onChange({ ...layer, squareTwist })}/>}
                    </> : pattern === 'packed-shapes' ? <>
                        <label className="field"><span>{t("Base shape")}</span><select value={layer.packedShape ?? 'star'}
                            onChange={e => onChange({ ...layer, packedShape: e.currentTarget.value as NonNullable<typeof layer.packedShape> })}>
                            {PACKED_SHAPES.map(shape => <option key={shape} value={shape}>{t(label(shape))}</option>)}
                        </select></label>
                        <Num label={t("Minimum size (mm)")} min={1} max={layer.maxMotifSize ?? DEFAULT_MAX_MOTIF_SIZE} step={.5}
                            value={layer.minMotifSize ?? DEFAULT_MIN_MOTIF_SIZE} onChange={minMotifSize => onChange({ ...layer, minMotifSize })}/>
                        <Num label={t("Maximum size (mm)")} min={layer.minMotifSize ?? DEFAULT_MIN_MOTIF_SIZE} max={400} step={.5}
                            value={layer.maxMotifSize ?? DEFAULT_MAX_MOTIF_SIZE} onChange={maxMotifSize => onChange({ ...layer, maxMotifSize })}/>
                    </> : pattern === 'voronoi' ? <Num label={t("Cell density")} min={4} max={80} value={layer.voronoiDensity ?? DEFAULT_VORONOI_DENSITY}
                        onChange={density => onChange({ ...layer, voronoiDensity: Math.round(density) })}/> :
                        pattern === 'branching-scrollwork' ? <>
                            <Num label={t("Maximum curls")} min={1} max={36} value={layer.scrollCount ?? DEFAULT_SCROLL_COUNT}
                                onChange={count => onChange({ ...layer, scrollCount: Math.round(count) })}/>
                            <Num label={t("Minimum feature (mm)")} min={.1} max={12} step={.1} value={layer.scrollMinFeature ?? DEFAULT_MIN_PATTERN_FEATURE}
                                onChange={scrollMinFeature => onChange({ ...layer, scrollMinFeature })}/>
                        </> :
                        pattern === 'star-and-cross' || pattern === 'truchet' ? <Num label={t("Tile size (mm)")} min={4} max={120} step={.5}
                            value={layer.tileSize ?? (pattern === 'truchet' ? DEFAULT_TRUCHET_TILE : DEFAULT_LATTICE_TILE)}
                            onChange={tileSize => onChange({ ...layer, tileSize })}/> :
                        pattern === 'leaf-veins' ? <>
                            <Num label={t("Vein density")} min={2} max={16} value={layer.veinPairs ?? DEFAULT_VEIN_PAIRS}
                                onChange={count => onChange({ ...layer, veinPairs: Math.round(count) })}/>
                            <Num label={t("Minimum feature (mm)")} min={.1} max={12} step={.1} value={layer.veinMinFeature ?? DEFAULT_MIN_PATTERN_FEATURE}
                                onChange={veinMinFeature => onChange({ ...layer, veinMinFeature })}/>
                        </> : pattern === 'guilloche' ? <>
                            <Num label={t("Lobes")} min={3} max={24} value={layer.guillocheLobes ?? DEFAULT_GUILLOCHE_LOBES}
                                onChange={count => onChange({ ...layer, guillocheLobes: Math.round(count) })}/>
                            <Num label={t("Band spacing (mm)")} min={2} max={60} step={.5} value={layer.guillocheSpacing ?? DEFAULT_GUILLOCHE_SPACING}
                                onChange={guillocheSpacing => onChange({ ...layer, guillocheSpacing })}/>
                            <Num label={t("Overlap (%)")} min={0} max={90} value={layer.guillocheOverlap ?? DEFAULT_GUILLOCHE_OVERLAP}
                                onChange={guillocheOverlap => onChange({ ...layer, guillocheOverlap })}/>
                        </> :
                        <Num label={t({ rays: 'Rays', spiral: 'Spiral arms', grid: 'Grid divisions' }[pattern])} min={1} max={24}
                        value={layer.count} onChange={count => onChange({ ...layer, count: Math.round(count) })}/>}
                    <Num label={t("Pattern width (mm)")} min={.4} max={12} step={.1} value={layer.width} onChange={width => onChange({ ...layer, width })}/>
                    {pattern === 'spiral' && <Num label={t("Turns")} min={.15} max={3} step={.05} value={layer.turns} onChange={turns => onChange({ ...layer, turns })}/>}
                    {(pattern === 'maze' || pattern === 'packed-shapes' || pattern === 'voronoi' || pattern === 'branching-scrollwork' || pattern === 'truchet') && <SeedControl value={layer.patternSeed ?? 0}
                        onChange={patternSeed => onChange({ ...layer, patternSeed })}/>}
                    <Num label={t("Pattern center X (mm)")} min={-400} max={400} step={.5} value={layer.patternX ?? 0} onChange={patternX => onChange({ ...layer, patternX })}/>
                    <Num label={t("Pattern center Y (mm)")} min={-400} max={400} step={.5} value={layer.patternY ?? 0} onChange={patternY => onChange({ ...layer, patternY })}/>
                    <Num label={t("Pattern rotation (°)")} min={-360} max={360} value={layer.patternRotation ?? 0} onChange={patternRotation => onChange({ ...layer, patternRotation })}/>
                </>}
            </div>
        </>}
        {layer.type === 'score' && layer.source === 'text' && <>
            <label className="field"><span>{t("Text")}</span><input value={layer.text} maxLength={80} onChange={e => onText(e.currentTarget.value, layer.font)}/></label>
            <label className="field"><span>{t("Lettering")}</span><select value={layer.font} onChange={e => onText(layer.text, e.currentTarget.value as typeof layer.font)}><option value="outline">{t("Outlined font")}</option><option value="single">{t("Single-line")}</option></select></label>
        </>}
        <div className="property-section">
            <h3>{t("Position")}</h3>
            <Num label={t("X (mm)")} min={-400} max={400} step={.5} value={layer.x} onChange={x => onChange({ ...layer, x })}/>
            <Num label={t("Y (mm)")} min={-400} max={400} step={.5} value={layer.y} onChange={y => onChange({ ...layer, y })}/>
            <Num label={t("Rotation (°)")} min={-360} max={360} value={layer.rotation} onChange={rotation => onChange({ ...layer, rotation })}/>
            {layer.type === 'score' && <Num label={t("Scale")} min={.05} max={4} step={.05} value={layer.scale} onChange={scale => onChange({ ...layer, scale })}/>}
        </div>
    </section>;
}
