import {useRef, type PointerEvent} from 'react';
import {Vector2, type Vector3} from 'three';
import {t} from './i18n';
import type {faceDistanceStops} from './faceDistance';

export type AxisTool = {
  top: Vector3;
  up: Vector3;
  height: number;
  min: number;
  max?: number;
  label: string;
  distance?: boolean;
  stops?: () => ReturnType<typeof faceDistanceStops>;
  change: (height: number, gesture: boolean) => void;
  finish: (commit: boolean, original: number) => void;
  focusInput: () => void;
};

export function AxisGrip({
  tool,
  project,
  feedback,
}: {
  tool?: AxisTool;
  feedback: (text: string) => void;
  project: () => {point: Vector2; axis: Vector2} | undefined;
}) {
  const gesture = useRef<{
    pointer: number;
    start: Vector2;
    axis: Vector2;
    height: number;
    moved: boolean;
    snap?: ReturnType<typeof faceDistanceStops>;
  } | null>(null);
  function finish(e: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = null;
    feedback('');
    if (g.moved) tool?.finish(commit, g.height);
    else if (commit) tool?.focusInput();
  }
  return (
    <button
      type="button"
      className="wall-height-grip"
      data-distance={tool?.distance || undefined}
      hidden
      aria-label={tool && t(tool.label)}
      title={tool && t(tool.label)}
      onPointerDown={(e) => {
        const projection = project();
        if (e.button !== 0 || !projection || !tool) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        gesture.current = {
          pointer: e.pointerId,
          start: new Vector2(e.clientX, e.clientY),
          axis: projection.axis,
          height: tool.height,
          moved: false,
          snap: tool.stops?.(),
        };
      }}
      onPointerMove={(e) => {
        const g = gesture.current;
        if (!g || !tool || g.pointer !== e.pointerId) return;
        const delta = new Vector2(e.clientX, e.clientY).sub(g.start);
        if (!g.moved && delta.length() < 2) return;
        g.moved = true;
        const value = Math.max(tool.min, Math.min(tool.max ?? 600, g.height + delta.dot(g.axis) / g.axis.lengthSq()));
        const stop = !e.altKey && g.snap?.(value, Math.min(3, 7 / g.axis.length()));
        const next = Math.min(tool.max ?? 600, stop ? stop.value : Math.round(value * 10) / 10);
        tool.change(next, true);
        if (tool.distance) {
          const label = stop ? ' · ' + t('Snapped to {name}', {name: t(stop.name)}) : '';
          feedback(next + ' mm' + label);
        }
      }}
      onPointerUp={(e) => finish(e, true)}
      onLostPointerCapture={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && gesture.current) {
          e.stopPropagation();
          feedback('');
          tool?.finish(false, gesture.current.height);
          gesture.current = null;
        }
      }}
      onClick={(e) => {
        if (e.detail === 0) tool?.focusInput();
      }}
    >
      <span aria-hidden="true">↕</span>
    </button>
  );
}
