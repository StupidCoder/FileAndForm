import { useEffect, useRef, useState } from 'react';
import type { AnimationClip, Vector3 } from 'three';
import type { BitmapPixels } from './bitmap-pixels';
import { useLanguage } from './locale';
import { disposeModel, projectModel, readModel, type GeometrySmoothing } from './model-preview';
import { isOBJMaterialFile, objMaterialAccept } from './model-files';

export default function ModelPreview({ file, materialFiles, onPixels, onPending, onError, t }: {
    file: File;
    materialFiles?: File[];
    t: (key: string, values?: Record<string, string | number>) => string;
    onPixels: (pixels: BitmapPixels) => void;
    onPending: () => void;
    onError: (message: string) => void;
}) {
    const language = useLanguage();
    const host = useRef<HTMLDivElement>(null);
    const projection = useRef<ReturnType<typeof projectModel>>(undefined);
    const materialInput = useRef<HTMLInputElement>(null);
    const viewDirection = useRef<Vector3>(undefined);
    const [clips, setClips] = useState<AnimationClip[]>([]);
    const [resources, setResources] = useState(() => materialFiles ?? []);
    const [missingFiles, setMissingFiles] = useState<string[]>([]);
    const [pose, setPose] = useState({ index: -1, seconds: 0 });
    const [smoothing, setSmoothing] = useState<GeometrySmoothing>({ enabled: false, segments: 4, strength: 1 });
    const smoothingRef = useRef(smoothing);
    const [appliedSegments, setAppliedSegments] = useState(1);
    const [smoothingFailed, setSmoothingFailed] = useState(false);
    const [ready, setReady] = useState(false);
    const clip = clips[pose.index];
    const obj = /\.obj$/i.test(file.name);

    useEffect(() => {
        const controller = new AbortController();
        let dispose: (() => void) | undefined;
        setReady(false);
        onPending();
        void readModel(file, resources, controller.signal).then(model => {
            if (controller.signal.aborted) { disposeModel(model); return; }
            dispose = () => {
                if (projection.current) viewDirection.current = projection.current.viewDirection();
                projection.current?.dispose();
                projection.current = undefined;
                disposeModel(model);
            };
            projection.current = projectModel(model, host.current!, onPixels, onPending, onError, viewDirection.current,
                () => setSmoothingFailed(true));
            setClips(model.animations);
            setMissingFiles(model.missingFiles ?? []);
            setAppliedSegments(projection.current.pose(-1, 0, smoothingRef.current));
            setReady(true);
        }).catch(error => {
            dispose?.();
            dispose = undefined;
            if (!controller.signal.aborted) onError(error instanceof Error ? error.message : 'This model could not be opened.');
        });
        return () => { controller.abort(); dispose?.(); };
    }, [file, resources, onPixels, onPending, onError]);

    useEffect(() => {
        projection.current?.canvas.setAttribute('aria-label', t("Model preview. Use the arrow keys to rotate."));
    }, [clips, language, t]);

    function renderPose(index: number, seconds: number, options: GeometrySmoothing) {
        setSmoothingFailed(false);
        onError('');
        try {
            if (projection.current) setAppliedSegments(projection.current.pose(index, seconds, options));
        }
        catch (error) { onError((error as Error).message); }
    }

    function showPose(index: number, seconds: number) {
        setPose({ index, seconds });
        renderPose(index, seconds, smoothing);
    }

    function changeSmoothing(changes: Partial<GeometrySmoothing>) {
        const next = { ...smoothing, ...changes };
        smoothingRef.current = next;
        setSmoothing(next);
        renderPose(pose.index, pose.seconds, next);
    }

    function attachMaterials(input: HTMLInputElement) {
        const selected = [...input.files ?? []].filter(isOBJMaterialFile);
        input.value = '';
        if (!selected.length) return;
        const byName = new Map([...resources, ...selected].map(file => [file.name.toLowerCase(), file]));
        onError('');
        onPending();
        setMissingFiles([]);
        setSmoothingFailed(false);
        setResources([...byName.values()]);
    }

    return <figure>
        <figcaption className="model-caption"><span>{t("Model")}</span><span className="hint">{t("Drag to rotate")}</span></figcaption>
        <div className="bitmap-sheet model-sheet" ref={host}/>
        {obj && <div className="model-material-files">
            <input ref={materialInput} type="file" accept={objMaterialAccept} multiple hidden
                onChange={event => attachMaterials(event.currentTarget)}/>
            <button type="button" className="suite-button" onClick={() => materialInput.current?.click()}>{t("Add MTL or textures…")}</button>
            <p className="hint" aria-live="polite">
                {!!missingFiles.length && t("Missing or unreadable files: {files}", { files: missingFiles.join(', ') })}
            </p>
        </div>}
        {!!clips.length && <div className="model-pose">
            <label className="field"><span>{t("Animation")}</span><select value={pose.index} onChange={e => showPose(Number(e.currentTarget.value), 0)}>
                <option value={-1}>{t("Rest pose")}</option>
                {clips.map((animation, index) => <option key={animation.uuid} value={index}>{animation.name || t("Animation {number}", { number: index + 1 })}</option>)}
            </select></label>
            {clip && clip.duration > 0 && <label className="model-time"><span>{t("Pose time")}</span>
                <output aria-hidden="true">{pose.seconds.toFixed(2)} / {clip.duration.toFixed(2)} s</output>
                <input type="range" min={0} max={clip.duration} step="any" value={pose.seconds}
                    aria-label={t("Pose time")} aria-valuetext={t("{time} seconds of {duration}", { time: pose.seconds.toFixed(2), duration: clip.duration.toFixed(2) })}
                    onChange={e => showPose(pose.index, e.currentTarget.valueAsNumber)}/>
            </label>}
        </div>}
        <div className="model-smoothing">
            <label className="check"><input type="checkbox" checked={smoothing.enabled} disabled={!ready}
                onChange={event => changeSmoothing({ enabled: event.currentTarget.checked })}/>{t("Smooth geometry")}</label>
            {smoothing.enabled && <>
                <label className="field"><span>{t("Subdivision")}</span>
                    <select value={smoothing.segments} disabled={!ready} onChange={event => changeSmoothing({ segments: Number(event.currentTarget.value) })}>
                        <option value="2">{t("Low")}</option>
                        <option value="4">{t("Medium")}</option>
                        <option value="8">{t("High")}</option>
                    </select>
                </label>
                <label className="model-time"><span>{t("Smoothing strength")}</span>
                    <output aria-hidden="true">{Math.round(smoothing.strength * 100)}%</output>
                    <input type="range" min={0} max={100} step={5} value={Math.round(smoothing.strength * 100)} disabled={!ready}
                        aria-label={t("Smoothing strength")}
                        aria-valuetext={`${Math.round(smoothing.strength * 100)}%`}
                        onChange={event => changeSmoothing({ strength: event.currentTarget.valueAsNumber / 100 })}/>
                </label>
                {ready && smoothing.strength > 0 && (smoothingFailed || appliedSegments < smoothing.segments) &&
                    <p className="hint" aria-live="polite">
                        {smoothingFailed ? t("Smoothing failed. Showing the original mesh.") :
                            appliedSegments === 1 ? t("Subdivision is unavailable for this mesh. Showing the original surface.") :
                                t("Subdivision limited to {count} triangles per face.", { count: appliedSegments ** 2 })}
                    </p>}
            </>}
        </div>
    </figure>;
}
