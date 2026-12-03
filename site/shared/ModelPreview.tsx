import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Vector3, AnimationClip } from 'three';
import type { BitmapPixels } from './bitmap-pixels';
import { ModelPoseControls } from './ModelPoseControls';
import { useLanguage } from './locale';
import { disposeModel, projectModel, readModel, type GeometrySmoothing } from './model-preview';
import { isOBJMaterialFile, objMaterialAccept } from './model-files';
import { posedModel } from './model-file';
import { readModelSource, sourceUsesMaterials, type ModelSource } from './model-selection';
import type { PosedModel } from './posed-model';

export type ModelView = {
    direction: Vector3;
    pose: { index: number; seconds: number };
    smoothing: GeometrySmoothing;
    materialFiles: File[];
};

export default function ModelPreview({ file, source, materialFiles, initialView, onPixels, onPending, onError, controlsHost, showSmoothing = true, t }: {
    file?: File;
    source?: ModelSource;
    materialFiles?: File[];
    t: (key: string, values?: Record<string, string | number>) => string;
    initialView?: Omit<ModelView, 'materialFiles'>;
    controlsHost?: HTMLElement | null;
    showSmoothing?: boolean;
    onPixels?: (pixels: BitmapPixels, view: ModelView, takeModel: () => PosedModel) => void;
    onPending?: () => void;
    onError: (message: string) => void;
}) {
    const language = useLanguage();
    const host = useRef<HTMLDivElement>(null);
    const projection = useRef<ReturnType<typeof projectModel>>(undefined);
    const materialInput = useRef<HTMLInputElement>(null);
    const viewDirection = useRef<Vector3>(initialView?.direction);
    const [clips, setClips] = useState<AnimationClip[]>([]);
    const [resources, setResources] = useState(() => materialFiles ?? []);
    const [missingFiles, setMissingFiles] = useState<string[]>([]);
    const [pose, setPose] = useState(initialView?.pose ?? { index: -1, seconds: 0 });
    const poseRef = useRef(pose);
    const [smoothing, setSmoothing] = useState<GeometrySmoothing>(initialView?.smoothing ?? { enabled: false, segments: 4, strength: 1 });
    const smoothingRef = useRef(smoothing);
    const [appliedSegments, setAppliedSegments] = useState(1);
    const [smoothingFailed, setSmoothingFailed] = useState(false);
    const [ready, setReady] = useState(false);
    const obj = !!file && /\.obj$/i.test(file.name);

    useEffect(() => {
        const controller = new AbortController();
        let dispose: (() => void) | undefined;
        setReady(false);
        onPending?.();
        const loading = source ? readModelSource(source, file ? { file, materialFiles: resources } : undefined, controller.signal) :
            file ? readModel(file, resources, controller.signal) : Promise.reject(Error('Choose a model first.'));
        void loading.then(model => {
            if (controller.signal.aborted) { disposeModel(model); return; }
            let transferred = false;
            const stopPreview = () => {
                if (projection.current) viewDirection.current = projection.current.viewDirection();
                projection.current?.dispose();
                projection.current = undefined;
            };
            const takeModel = () => {
                if (transferred || controller.signal.aborted) throw Error('This model selection is no longer available.');
                stopPreview();
                transferred = true;
                return posedModel(model, source ? sourceUsesMaterials(source) : !!file && /\.glb$/i.test(file.name));
            };
            dispose = () => {
                stopPreview();
                if (!transferred) disposeModel(model);
            };
            projection.current = projectModel(model, host.current!, onPixels && (pixels => {
                if (projection.current) onPixels(pixels, { direction: projection.current.viewDirection(),
                    pose: poseRef.current, smoothing: smoothingRef.current, materialFiles: resources }, takeModel);
            }), onPending, onError, viewDirection.current,
                () => setSmoothingFailed(true));
            setClips(model.animations);
            setMissingFiles(model.missingFiles ?? []);
            const { index, seconds } = poseRef.current;
            const clip = model.animations[index];
            const restored = { index: clip ? index : -1, seconds: clip ? Math.min(seconds, clip.duration) : 0 };
            poseRef.current = restored;
            setPose(restored);
            setAppliedSegments(projection.current.pose(restored.index, restored.seconds, smoothingRef.current));
            setReady(true);
        }).catch(error => {
            dispose?.();
            dispose = undefined;
            if (!controller.signal.aborted) onError(error instanceof Error ? error.message : 'This model could not be opened.');
        });
        return () => { controller.abort(); dispose?.(); };
    }, [file, source, resources, onPixels, onPending, onError]);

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
        poseRef.current = { index, seconds };
        setPose(poseRef.current);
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
        onPending?.();
        setMissingFiles([]);
        setSmoothingFailed(false);
        setResources([...byName.values()]);
    }

    const controls = <>
        {obj && <div className="model-material-files">
            <input ref={materialInput} type="file" accept={objMaterialAccept} multiple hidden
                onChange={event => attachMaterials(event.currentTarget)}/>
            <button type="button" className="suite-button" onClick={() => materialInput.current?.click()}>{t("Add MTL or textures…")}</button>
            <p className="hint" aria-live="polite">
                {!!missingFiles.length && t("Missing or unreadable files: {files}", { files: missingFiles.join(', ') })}
            </p>
        </div>}
        <ModelPoseControls animations={clips} pose={pose} onChange={showPose} t={t}/>
        {showSmoothing && <div className="model-smoothing">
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
        </div>}
    </>;

    return <figure>
        <figcaption className="model-caption"><span>{t("Model")}</span><span className="hint">{t("Drag to rotate")}</span></figcaption>
        <div className="bitmap-sheet model-sheet" ref={host}/>
        {controlsHost === undefined ? controls : controlsHost && createPortal(controls, controlsHost)}
    </figure>;
}
