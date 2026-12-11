import {useId} from 'react';
import {bounds, pathData, rect} from '../cutcharm/src/geometry';
import {PanelDesigner} from '../panelcraft/src/PanelDesigner';
import type {PanelShape} from '../panelcraft/src/panelDesign';
import type {createTranslator} from './locale';
import {useSvgView} from './useSvgView';
import './custom-shape-editor.css';

const sketchFrame = [rect(-120, -90, 240, 180)];

export default function CustomShapeEditor({t, shapes, update}: {
  t: ReturnType<typeof createTranslator>;
  shapes: PanelShape[];
  update: (shapes: PanelShape[]) => void;
}) {
  const nav = useSvgView();
  const grid = useId();
  return <div className="custom-panel-editor">
    <PanelDesigner singleOutline base={sketchFrame} shapes={shapes} face={1} setFace={() => {}}
      snap update={update}
      draw={(overlay, extent, preview) => {
        const b = bounds(extent);
        const w = b.w * 1.12, h = b.h * 1.12;
        const {x, y, zoom} = nav.camera;
        return <div className="scene-views">
          <div className="scene-tools">
            <span>{t('Grid every 10 mm')}</span>
            <div className="custom-panel-zoom">
              <button onClick={nav.fit}>{t('Fit')}</button>
              <button disabled={!nav.canZoomOut} aria-label={t('Zoom out')} onClick={() => nav.move(0.8)}>−</button>
              <button disabled={!nav.canZoomIn} aria-label={t('Zoom in')} onClick={() => nav.move(1.25)}>+</button>
            </div>
          </div>
          <svg className="flat-preview" aria-label={t('Custom outline canvas')} {...nav.svgProps}
            viewBox={`${b.x + (b.w - w) / 2 + x * w} ${b.y + (b.h - h) / 2 + y * h} ${w / zoom} ${h / zoom}`}>
            <defs>
              <pattern id={grid} width={10} height={10} patternUnits="userSpaceOnUse">
                <path d="M10 0H0V10" fill="none" stroke="var(--frame)" strokeWidth={0.45} />
              </pattern>
            </defs>
            <rect x={-20000} y={-20000} width={40000} height={40000} fill={`url(#${grid})`} />
            <path d={pathData(preview.material)} fill="var(--surface)" fillRule="evenodd"
              stroke="var(--ink)" vectorEffect="non-scaling-stroke" />
            {overlay(zoom)}
          </svg>
        </div>;
      }}
    />
  </div>;
}
