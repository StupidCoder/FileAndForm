import { t } from './i18n';
import { useId, useState } from 'react';
import { useSvgView } from '../../shared/useSvgView';
import type { Point2, SliceResult } from './geometry/types';
import type { ContactMarking } from './geometry/markings';
import type { MultiPolygon } from './geometry/polygonBoolean';
import { mm } from './PhysicalSetup';

const path = (points: Point2[], close = false) => `M${points.map(p => p.join(',')).join('L')}${close ? 'Z' : ''}`;

export function LayerInspector({ result, index, piece, onPiece, markings = [], glueFaces }: {
  result: SliceResult; index: number; piece?: string; onPiece: (id: string) => void; markings?: ContactMarking[];
  glueFaces?: { piece: string; face: 'top' | 'bottom'; area: MultiPolygon }[];
}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [compareWidth, setCompareWidth] = useState(false);
  const view = useSvgView();
  const helpId = useId();
  const { zoom, x: cameraX, y: cameraY } = view.camera;
  const layer = result.layers[index];
  const { min, max } = result.bounds;
  const width = max[0] - min[0], height = max[1] - min[1];
  const span = Math.max(width, height) || 1;
  const pad = span * 0.08;
  const fitWidth = width + 2 * pad, fitHeight = height + 2 * pad;
  const frameSize = span * 0.075 / zoom;
  const fitX = min[0] - pad, fitY = -max[1] - pad;
  const viewBox = [
    fitX + cameraX * fitWidth, fitY + cameraY * fitHeight,
    fitWidth / zoom, fitHeight / zoom,
  ].join(' ');
  const focusFault = ([x, y]: Point2) => view.focus(
    { x: (x - fitX) / fitWidth, y: (-y - fitY) / fitHeight }, Math.max(4, span * 3),
  );
  const issues = glueFaces ? [] : result.issues.filter(issue => issue.layer === index);
  const pieces = layer.valid ? layer.pieces : layer.suggestion?.pieces ?? [];
  const beforeWidth = glueFaces ? undefined : layer.beforeWidthFilter ?? layer.suggestion?.beforeWidthFilter;
  const original = layer.invalidSegments ?? (showOriginal ? layer.repair?.originalSegments : undefined);
  const bridges = layer.suggestion?.bridges ?? (showOriginal ? layer.repair?.bridges : undefined);
  const proposedTrim = layer.suggestion?.trimmedBranches;
  const trimmed = proposedTrim ?? (showOriginal ? layer.repair?.trimmedBranches : undefined);
  return <section className="workbench-panel layer-review" aria-label={t('Cross-section inspector')}>
    <h2>{t('Layer {index} cross-section', { index: index + 1 })}</h2>
    <p className="muted">{t('Layer bounds: {bottom} to {top} mm', { bottom: mm(layer.bottomMm), top: mm(layer.topMm) })}</p>
    <div className="section-view-tools">
      <small id={helpId}>{t('Scroll or pinch to zoom. Drag to pan.')}</small>
      <div role="group" aria-label={t('Cross-section zoom')}>
        <button type="button" aria-label={t('Zoom out')} disabled={!view.canZoomOut} onClick={() => view.move(1 / 1.5)}>−</button>
        <button type="button" aria-label={t('Fit cross-section')} onClick={view.fit}>{t('Fit')}</button>
        <button type="button" aria-label={t('Zoom in')} disabled={!view.canZoomIn} onClick={() => view.move(1.5)}>+</button>
      </div>
    </div>
    <svg {...view.svgProps} viewBox={viewBox} aria-describedby={helpId}
      role="img" aria-label={t('Layer {index} cross-section', { index: index + 1 })}>
      <g transform="scale(1,-1)">
        {pieces.map(part => <path key={part.id} className={layer.valid ? 'slice-piece' : 'slice-suggestion'}
          data-selected={layer.valid && piece === part.id}
          onClick={layer.valid ? () => onPiece(part.id) : undefined}
          d={[part.outer, ...part.holes].map(ring => path(ring, true)).join(' ')}
          fillRule="evenodd" vectorEffect="non-scaling-stroke">
          <title>{t('Piece {id}, {area} mm², {holes} holes', { id: part.id, area: mm(part.areaMm2), holes: part.holes.length })}</title>
        </path>)}
        {glueFaces?.map(connection => <path key={connection.piece} className="slice-glue-contact"
          data-face={connection.face} fillRule="evenodd" vectorEffect="non-scaling-stroke"
          d={connection.area.flatMap(polygon => polygon.map(ring => path(ring, true))).join(' ')}/>)}
        {original && <path className={layer.valid ? 'slice-original' : 'slice-invalid'} vectorEffect="non-scaling-stroke"
          d={original.map(line => path(line)).join(' ')}/>}
        {compareWidth && beforeWidth && <path className="slice-before-width" vectorEffect="non-scaling-stroke"
          d={beforeWidth.flatMap(part => [part.outer, ...part.holes]).map(ring => path(ring, true)).join(' ')}/>}
        {bridges && <path className="slice-bridges" vectorEffect="non-scaling-stroke" d={bridges.map(line => path(line)).join(' ')}/>}
        {trimmed && <path className="slice-trimmed" vectorEffect="non-scaling-stroke"
          d={trimmed.segments.map(line => path(line)).join(' ')}/>}
        {markings.map(mark => <path key={`${mark.below}:${mark.above}`} className="slice-markings" vectorEffect="non-scaling-stroke"
          d={[...mark.guides, ...mark.label].map(line => path(line)).join(' ')}/>)}
        {layer.contourFaults?.map(({ point: [x, y], kind }) => <g key={`${x}:${y}:${kind}`} className="slice-fault"
          onClick={() => focusFault([x, y])}>
          <title>{t(kind === 'junction' ? 'Branching junction' : 'Open end')}</title>
          <rect x={x - frameSize / 2} y={y - frameSize / 2} width={frameSize} height={frameSize}
            rx={frameSize / 9} vectorEffect="non-scaling-stroke"/>
          <circle cx={x} cy={y} r={frameSize / 11} visibility={zoom < 8 ? 'visible' : 'hidden'} vectorEffect="non-scaling-stroke"/>
        </g>)}
      </g>
    </svg>
    {beforeWidth && <label className="toggle"><input type="checkbox" checked={compareWidth}
      onChange={event => setCompareWidth(event.target.checked)}/>{t('Show outline before width filter')}</label>}
    {layer.valid && !!layer.pieces.length && <label className="field">{t('Inspect piece')}
      <select value={piece ?? ''} onChange={event => onPiece(event.currentTarget.value)}>
        {!glueFaces && <option value="">{t('All pieces')}</option>}
        {layer.pieces.map(part => <option key={part.id} value={part.id}>{t('Piece')} {part.id}</option>)}
      </select>
    </label>}
    {layer.valid && !layer.pieces.length && <p className="muted">{t(beforeWidth ? 'No pieces remain in this layer.' : 'No material at this sampling plane.')}</p>}
    {!glueFaces && layer.valid && layer.repair && <label className="toggle"><input type="checkbox" checked={showOriginal}
      onChange={event => setShowOriginal(event.target.checked)}/>{t('Show original contours and repair connections')}</label>}
    {!!layer.contourFaults?.length && <p className="muted">{t('Select a red frame to zoom to a branching junction or open end.')}{' '}
      <button type="button" className="jump-to-fault" onClick={() => focusFault(layer.contourFaults![0].point)}>
        {t('Zoom to first fault')}</button>
    </p>}
    {layer.suggestion && <p className="muted">{t(proposedTrim ?
      'Red dashes show the dead ends to remove. Blue shows the proposed outline.' :
      layer.suggestion.bridges?.length ? 'Blue shows the proposed outline and repair connections.' :
        'Blue shows the proposed outline.')}</p>}
    {layer.suggestion?.action === 'separate-contacts' && <p className="muted">
      {t('The closed outlines meet at a point. Separating them lets each piece be checked against the minimum cut width.')}
    </p>}
    {layer.suggestion && !pieces.length && <p className="muted">{t('No material would remain at this width.')}</p>}
    {proposedTrim && <p className="muted">
      {t(proposedTrim.count === 1 ? 'One dead-end branch can be trimmed.' : '{count} dead-end branches can be trimmed.',
        { count: proposedTrim.count })}{' '}
      {t(proposedTrim.longestMm < 0.01 ? 'The longest branch is under 0.01 mm.' : 'The longest branch is {length} mm.',
        { length: mm(proposedTrim.longestMm) })}{' '}
      {proposedTrim.combinedContours && t('This repair also combines overlapping outlines.')}
    </p>}
    {issues.map(issue => <p className="warn" key={issue.code}>{t(issue.message)}</p>)}
    {markings.filter(mark => !piece || piece === mark.below).flatMap(mark => mark.warnings
      .map(warning => <p className="muted" key={`${mark.below}:${mark.above}:${warning}`}>{t(warning)}</p>))}
  </section>;
}
