import { useEffect, useRef, useState } from 'react';
import type { AnimationClip } from 'three';
import type { BitmapPixels } from './bitmap-pixels';
import { useLanguage } from './locale';
import { disposeModel, projectModel, readModel } from './model-preview';

export default function ModelPreview({ file, onPixels, onPending, onError, t }: {
    file: File;
    t: (key: string, values?: Record<string, string | number>) => string;
    onPixels: (pixels: BitmapPixels) => void;
    onPending: () => void;
    onError: (message: string) => void;
}) {
    const language = useLanguage();
    const host = useRef<HTMLDivElement>(null);
    const projection = useRef<ReturnType<typeof projectModel>>(undefined);
    const [clips, setClips] = useState<AnimationClip[]>([]);
    const [pose, setPose] = useState({ index: -1, seconds: 0 });
    const clip = clips[pose.index];

    useEffect(() => {
        const controller = new AbortController();
        let dispose: (() => void) | undefined;
        void readModel(file, controller.signal).then(model => {
            if (controller.signal.aborted) { disposeModel(model); return; }
            dispose = () => {
                projection.current?.dispose();
                projection.current = undefined;
                disposeModel(model);
            };
            projection.current = projectModel(model, host.current!, onPixels, onPending, onError);
            setClips(model.animations);
            projection.current.pose(-1, 0);
        }).catch(error => {
            dispose?.();
            dispose = undefined;
            if (!controller.signal.aborted) onError(error instanceof Error ? error.message : 'This model could not be opened.');
        });
        return () => { controller.abort(); dispose?.(); };
    }, [file, onPixels, onPending, onError]);

    useEffect(() => {
        projection.current?.canvas.setAttribute('aria-label', t("Model preview. Use the arrow keys to rotate."));
    }, [clips, language, t]);

    function showPose(index: number, seconds: number) {
        setPose({ index, seconds });
        try { projection.current?.pose(index, seconds); }
        catch (error) { onError((error as Error).message); }
    }

    return <figure>
        <figcaption className="model-caption"><span>{t("Model")}</span><span className="hint">{t("Drag to rotate")}</span></figcaption>
        <div className="bitmap-sheet model-sheet" ref={host}/>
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
    </figure>;
}
