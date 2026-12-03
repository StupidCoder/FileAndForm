import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { pathData } from '../cutcharm/src/geometry';
import type { Bounds, Paths } from '../cutcharm/src/model';
import type { createTranslator } from './locale';
import { TRACE_RESOLUTION, type BitmapPixels, type BitmapSettings, type BitmapTrace } from '../cutcharm/src/bitmap';
import { ImportDialog } from './ImportDialog';
import { readPixels, validateImage } from './bitmap-import';
import { Num } from '../cutcharm/src/EditorControls';

const defaults: BitmapSettings = {
    background: 'auto', tolerance: 32, threshold: 170, size: 100,
    detail: .65, details: 'tones', bands: 4, contrast: 46,
};
const backgroundNames = {
    alpha: 'Transparency', border: 'Border colors', dark: 'Dark subject', light: 'Light subject',
};
const ink = ['#452d20', '#795031', '#a2734b', '#bd956d', '#d0b18b'];
const ModelPreview = lazy(() => import('./ModelPreview'));
export type TraceSource = { kind: 'bitmap' | 'model'; file: File; materialFiles?: File[] };
export type TraceRegion = { key: string; kind: 'silhouette' | 'tone' | 'edges'; paths: Paths; name: string };
export type TracedArtwork = { regions: TraceRegion[]; size: number; frame: Bounds };
export interface VectorizationSettings {
    settings: BitmapSettings;
    includeSilhouette: boolean;
    selectedTones: number[] | null;
}
type LoadedImage = { url: string; pixels: BitmapPixels };
type TraceJob = { image: BitmapPixels; settings: BitmapSettings };
type TraceResult = { result?: BitmapTrace; error?: string };

function useTrace(image: BitmapPixels | undefined, settings: BitmapSettings) {
    const job = useMemo(() => image && { image, settings }, [image, settings]);
    const [active, setActive] = useState<TraceJob>();
    const [attempt, setAttempt] = useState<TraceResult & { job: TraceJob }>();
    useEffect(() => {
        if (!job || active || attempt?.job === job) return;
        const timer = setTimeout(() => setActive(job), 50);
        return () => clearTimeout(timer);
    }, [job, active, attempt]);

    useEffect(() => {
        if (!active) return;
        const worker = new Worker(new URL('../cutcharm/src/bitmap-worker.ts', import.meta.url), { type: 'module' });
        const finish = (result: TraceResult) => {
            clearTimeout(deadline);
            worker.terminate();
            setAttempt({ job: active, ...result });
            setActive(undefined);
        };
        worker.onmessage = (event: MessageEvent<TraceResult>) => finish(event.data);
        worker.onerror = () => finish({ error: 'The trace could not be calculated. Try another file.' });
        const deadline = setTimeout(() => finish({ error: 'The trace took too long. Increase Minimum detail or Edge contrast.' }), 8000);
        const data = active.image.data.slice();
        worker.postMessage({ image: { ...active.image, data }, settings: active.settings }, [data.buffer]);
        return () => { clearTimeout(deadline); worker.terminate(); };
    }, [active]);

    return { trace: attempt?.result, error: attempt?.error, busy: !!job && attempt?.job !== job };
}

export function TraceDialog({ source: { file, kind, materialFiles }, slots, output, t, onClose, onImport }: {
    source: TraceSource;
    slots: number;
    onClose: () => void;
    output: 'scoring' | 'inlays';
    t: ReturnType<typeof createTranslator>;
    onImport: (artwork: TracedArtwork) => void;
}) {
    const model = kind === 'model';
    const [loaded, setLoaded] = useState<LoadedImage>();
    const [projection, setProjection] = useState<BitmapPixels>();
    const [projectionPending, setProjectionPending] = useState(false);
    const [readError, setReadError] = useState('');
    const onProjectionPending = useCallback(() => setProjectionPending(true), []);
    const onPixels = useCallback((pixels: BitmapPixels) => {
        setReadError('');
        setProjection(pixels);
        setProjectionPending(false);
    }, []);

    useEffect(() => {
        if (model) return;
        let canceled = false;
        const url = URL.createObjectURL(file);
        void validateImage(file).then(() => readPixels(url, TRACE_RESOLUTION)).then(pixels => {
            if (!canceled) setLoaded({ url, pixels });
        }).catch(error => {
            if (!canceled) setReadError((error as Error).message);
        });
        return () => {
            canceled = true;
            URL.revokeObjectURL(url);
        };
    }, [file, model]);

    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 62) || t(model ? "Model" : "Bitmap");
    const controls = useTraceControls({ image: model ? projection : loaded?.pixels, model, name, slots, output, t,
        pending: projectionPending, readError, onClose, onImport });
    return <ImportDialog title={t(model ? "Import 3D model" : "Import bitmap")} fileName={file.name}
        closeLabel={t(model ? "Close model import" : "Close bitmap import")} onClose={onClose}
        source={model ? <Suspense fallback={<figure><figcaption>{t("Model")}</figcaption><div className="bitmap-sheet"/></figure>}>
                <ModelPreview file={file} materialFiles={materialFiles} t={t}
                    onPixels={onPixels} onPending={onProjectionPending} onError={setReadError}/>
            </Suspense> : <figure><figcaption>{t("Original")}</figcaption><div className="bitmap-sheet">
                {loaded && <img src={loaded.url} alt={t("Original bitmap")}/>}
            </div></figure>}
        {...controls}/>;
}

/** Shared vector preview and controls for bitmap imports and the model selector. */
export function useTraceControls({ image, model, name, slots, output, t, pending, readError, initial, applyLabel, onClose, onBack, onImport }: {
    image?: BitmapPixels;
    model: boolean;
    name: string;
    slots: number;
    output: 'scoring' | 'inlays';
    t: ReturnType<typeof createTranslator>;
    pending?: boolean;
    readError?: string;
    initial?: VectorizationSettings;
    applyLabel?: string;
    onClose: () => void;
    onBack?: () => void;
    onImport: (artwork: TracedArtwork, configuration: VectorizationSettings) => void;
}) {
    const inlays = output === 'inlays';
    const [settings, setSettings] = useState<BitmapSettings>(() => initial?.settings ?? ({ ...defaults, background: model ? 'alpha' : defaults.background, details: inlays ? 'none' : defaults.details }));
    const [includeSilhouette, setIncludeSilhouette] = useState(initial?.includeSilhouette ?? true);
    const [selectedTones, setSelectedTones] = useState<number[] | null>(initial?.selectedTones ?? null);
    const change = (changes: Partial<BitmapSettings>) => setSettings(current => ({ ...current, ...changes }));
    const { trace, error, busy: tracing } = useTrace(image, settings);
    const toneSelection = selectedTones ?? (inlays ? trace?.tones.map(tone => tone.index) ?? [] : trace?.tones.length ? [trace.tones[0].index] : []);
    const tones = settings.details === 'tones' ? trace?.tones.filter(tone => toneSelection.includes(tone.index)) ?? [] : [];
    const edges = settings.details === 'edges' ? trace?.edges ?? [] : [];
    const count = Number(includeSilhouette) + tones.length + Number(edges.length > 0);
    const busy = pending || tracing;
    const traceError = model && error?.startsWith('No subject found.') ? 'No silhouette at this angle. Rotate the model and try again.' : error;
    const problem = readError || (!busy && traceError) || '';
    const frame = trace?.frame;
    function addLayers() {
        if (!trace || !count || count > slots || busy || problem) return;
        const regions: TraceRegion[] = [];
        if (includeSilhouette) regions.push({ kind: 'silhouette', key: 'silhouette', name: t("{name} silhouette", { name }), paths: trace.silhouette });
        for (const tone of tones) regions.push({ kind: 'tone', key: `tone-${tone.index}`, name: t("{name} tone {number}", { name, number: tone.index + 1 }), paths: tone.paths });
        if (edges.length) regions.push({ kind: 'edges', key: 'edges', name: t("{name} edges", { name }), paths: edges });
        onImport({ regions, size: settings.size, frame: trace.frame }, { settings, includeSilhouette, selectedTones });
    }

    return {
        output: <figure><figcaption>{t("Vector preview")}</figcaption><div className="bitmap-sheet vector-sheet" aria-busy={busy}>
                {trace && frame && <svg aria-label={t("Traced paths")} role="img" viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}>
                    <path className="bitmap-silhouette" d={pathData(trace.silhouette)} fill={includeSilhouette ? '#d6ad70' : 'none'}
                        stroke="#846d4c" strokeWidth=".65" vectorEffect="non-scaling-stroke" fillRule="evenodd"/>
                    {tones.map(tone => <path className="bitmap-tone" key={tone.index} d={pathData(tone.paths)}
                        fill={ink[tone.index]} fillRule="evenodd"/>)}
                    {!!edges.length && <path className="bitmap-edges" d={pathData(edges, false)} fill="none" stroke="#634228"
                        strokeWidth=".65" vectorEffect="non-scaling-stroke"/>}
                </svg>}
            </div></figure>,
        settings: <>
            {!model && <><label className="field"><span>{t("Subject")}</span><select value={settings.background} onChange={e => {
                const background = e.currentTarget.value as BitmapSettings['background'];
                change({ background, threshold: background === 'light' ? 130 : 170 });
            }}><option value="auto">{t("Automatic")}</option>
                {Object.entries(backgroundNames).map(([mode, label]) => <option key={mode} value={mode}>{t(label)}</option>)}
            </select></label>
            {settings.background === 'auto' && trace && <p className="hint">{t("Detected {background}.", { background: t(backgroundNames[trace.background]).toLocaleLowerCase() })}</p>}
            {(settings.background === 'border' || (settings.background === 'auto' && trace?.background === 'border')) &&
                <Num label={t("Border tolerance")} min={4} max={96} value={settings.tolerance} onChange={tolerance => change({ tolerance })}/>}
            {(settings.background === 'dark' || settings.background === 'light') &&
                <Num label={t("Brightness cutoff")} min={1} max={254} value={settings.threshold} onChange={threshold => change({ threshold })}/>}
            </>}
            <Num label={t("Size (mm)")} min={8} max={400} value={settings.size} onChange={size => change({ size })}/>
            <Num label={t("Minimum detail (mm)")} min={.2} max={5} step={.05} value={settings.detail} onChange={detail => change({ detail })}/>
            <div className="property-section">
                <label className="check"><input type="checkbox" checked={includeSilhouette}
                    onChange={e => setIncludeSilhouette(e.currentTarget.checked)}/>{t(inlays ? "Add silhouette region" : "Add cut silhouette")}</label>
                <label className="field"><span>{t("Details")}</span><select value={settings.details} onChange={e => {
                    const details = e.currentTarget.value as BitmapSettings['details'];
                    change({ details });
                    if (inlays) setIncludeSilhouette(details === 'none');
                }}>
                    <option value="none">{t("None")}</option><option value="tones">{t("Tone bands")}</option>{!inlays && <option value="edges">{t("Edges")}</option>}
                </select></label>
                {settings.details === 'tones' && <>
                    <Num label={t("Bands")} min={2} max={5} value={settings.bands} onChange={bands => { change({ bands: Math.round(bands) }); setSelectedTones(null); }}/>
                    <div className="bitmap-bands">
                        {trace?.tones.map(tone => <label className="check" key={tone.index}>
                            <input type="checkbox" checked={toneSelection.includes(tone.index)} onChange={e =>
                                setSelectedTones(e.currentTarget.checked ? [...toneSelection, tone.index] : toneSelection.filter(id => id !== tone.index))}/>
                            <span className="bitmap-swatch" style={{ backgroundColor: ink[tone.index] }} aria-hidden="true"/>
                            {t("Tone {number}", { number: tone.index + 1 })} <small>{Math.ceil(tone.index * 256 / settings.bands)}–{Math.ceil((tone.index + 1) * 256 / settings.bands) - 1}</small>
                        </label>)}
                    </div>
                </>}
                {settings.details === 'edges' && <Num label={t("Edge contrast")} min={8} max={240} value={settings.contrast}
                    onChange={contrast => change({ contrast })}/>}
            </div>
        </>,
        footer: <>
            <p role="status">{problem ? t(problem) : (!image && model ? t("Loading model…") : busy || !image ? t(model ? "Tracing model…" : "Tracing bitmap…") :
            count > slots ? t(inlays ? "This project has room for {count} more regions." : "This project has room for {count} more layers.", { count: slots }) :
            !inlays && includeSilhouette && trace && trace.pieces > 1 ? t("The silhouette has {count} pieces. Connect them in Design before exporting.", { count: trace.pieces }) :
            settings.details === 'tones' ? t(inlays ? "Each selected tone becomes an editable region." : "Each selected tone adds a separate scoring layer.") :
            settings.details === 'edges' && !edges.length ? t("No edges found at this contrast.") : '')}</p>
            <div>
            {onBack && <button type="button" className="suite-button" onClick={onBack}>{t("Back to model")}</button>}
            <button onClick={onClose}>{t("Cancel")}</button>
            <button className="primary" onClick={addLayers} disabled={!trace || !count || count > slots || busy || !!problem}>
                {applyLabel ? t(applyLabel) : count === 1 ? t(inlays ? "Add region" : "Add layer") : t(inlays ? "Add {count} regions" : "Add {count} layers", { count })}
            </button>
            </div>
        </>,
    };
}
