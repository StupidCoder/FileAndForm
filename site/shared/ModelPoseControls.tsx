import type { AnimationClip } from 'three';

export function ModelPoseControls({ animations, pose, onChange, t }: {
    animations: AnimationClip[];
    pose: { index: number; seconds: number };
    onChange: (index: number, seconds: number) => void;
    t: (key: string, values?: Record<string, string | number>) => string;
}) {
    const clip = animations[pose.index];
    if (!animations.length) return null;
    const time = Math.max(0, Math.min(pose.seconds, clip?.duration ?? 0));
    return <div className="model-pose">
        <label className="field"><span>{t("Animation")}</span><select value={clip ? pose.index : -1}
            onChange={event => onChange(Number(event.currentTarget.value), 0)}>
            <option value={-1}>{t("Rest pose")}</option>
            {animations.map((animation, index) => <option key={animation.uuid} value={index}>
                {animation.name || t("Animation {number}", { number: index + 1 })}
            </option>)}
        </select></label>
        {clip && clip.duration > 0 && <label className="model-time"><span>{t("Pose time")}</span>
            <output aria-hidden="true">{time.toFixed(2)} / {clip.duration.toFixed(2)} s</output>
            <input type="range" min={0} max={clip.duration} step="any" value={time}
                aria-label={t("Pose time")} aria-valuetext={t("{time} seconds of {duration}", { time: time.toFixed(2), duration: clip.duration.toFixed(2) })}
                onChange={event => onChange(pose.index, event.currentTarget.valueAsNumber)}/>
        </label>}
    </div>;
}
