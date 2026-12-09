import {useRef, useState, type PointerEvent} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import type {Piece} from './model';
import type {Bend} from './bends';
import {t} from './i18n';
import {clamp} from './bendControls';

export function BendLinePicker({piece, choose}: {piece: Piece; choose: (bend: Bend) => void}) {
  const box = bounds(piece.designPaths);
  const start = useRef<DOMPoint | null>(null);
  const [line, setLine] = useState<{axis: Bend['axis']; at: number} | null>(null);
  const pad = Math.max(box.w, box.h) * 0.08;
  const point = (e: PointerEvent<SVGSVGElement>) =>
    new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
  function station(e: PointerEvent<SVGSVGElement>) {
    const from = start.current;
    if (!from) return null;
    const to = point(e),
      dx = to.x - from.x,
      dy = to.y - from.y;
    if (Math.hypot(dx, dy) < pad * 0.12) return null;
    const axis = Math.abs(dx) < Math.abs(dy) ? 'X' : 'Y';
    const at = axis === 'X' ? from.x : from.y;
    const lo = axis === 'X' ? box.x : box.y,
      length = axis === 'X' ? box.w : box.h;
    return at > lo && at < lo + length ? {axis: axis as Bend['axis'], at} : null;
  }
  return (
    <div className="bend-line-picker">
      <p>{t('Draw across the panel where the bend starts. The line snaps to a panel axis.')}</p>
      <svg
        role="img"
        aria-label={t('Draw bend line')}
        viewBox={[box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad].join(' ')}
        onPointerDown={(e) => {
          if (e.button !== 0 || start.current) return;
          start.current = point(e);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (start.current) setLine(station(e));
        }}
        onPointerCancel={() => {
          start.current = null;
          setLine(null);
        }}
        onPointerUp={(e) => {
          const next = station(e);
          start.current = null;
          setLine(null);
          if (!next) return;
          const length = next.axis === 'X' ? box.w : box.h;
          choose({
            axis: next.axis,
            start: next.at,
            angle: 0,
            reverse: false,
            radius: clamp(length / 4 - piece.part.thickness / 2, 1, 25),
            pitch: 2.5,
            slit: 12,
            bridge: 2,
          });
        }}
      >
        <path d={pathData(piece.designPaths)} fillRule="evenodd" />
        {line && (
          <line
            x1={line.axis === 'X' ? line.at : box.x}
            x2={line.axis === 'X' ? line.at : box.x + box.w}
            y1={line.axis === 'Y' ? line.at : box.y}
            y2={line.axis === 'Y' ? line.at : box.y + box.h}
          />
        )}
      </svg>
    </div>
  );
}
