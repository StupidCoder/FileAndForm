import { t } from './i18n';
import { useState } from 'react';
import type { Point2, SliceResult } from './geometry/types';
import type { ContactMarking } from './geometry/markings';
import { mm } from './PhysicalSetup';

const path = (points: Point2[], close = false) => `M${points.map(p => p.join(',')).join('L')}${close ? 'Z' : ''}`;

export function LayerInspector({ result, index, piece, onPiece, markings }: {
  result: SliceResult; index: number; piece?: string; onPiece: (id: string) => void; markings: ContactMarking[];
}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const layer = result.layers[index];
  const { min, max } = result.bounds;
  const width = max[0] - min[0], height = max[1] - min[1];
  const span = Math.max(width, height) || 1;
  const pad = span * 0.08;
  const frameSize = span * 0.075;
  const issues = result.issues.filter(issue => issue.layer === index);
  const pieces = layer.valid ? layer.pieces : layer.suggestion?.pieces ?? [];
  const original = layer.invalidSegments ?? (showOriginal ? layer.repair?.originalSegments : undefined);
  const bridges = layer.suggestion?.bridges ?? (showOriginal ? layer.repair?.bridges : undefined);
  const proposedTrim = layer.suggestion?.trimmedBranches;
  const trimmed = proposedTrim ?? (showOriginal ? layer.repair?.trimmedBranches : undefined);
  return <section className="workbench-panel layer-review" aria-label={t('Cross-section inspector')}>
    <h2>{t('Layer {index} cross-section', { index: index + 1 })}</h2>
    <p className="muted">{t('Layer bounds: {bottom} to {top} mm', { bottom: mm(layer.bottomMm), top: mm(layer.topMm) })}</p>
    <svg viewBox={`${min[0] - pad} ${-max[1] - pad} ${width + 2 * pad} ${height + 2 * pad}`}
      role="img" aria-label={t('Layer {index} cross-section', { index: index + 1 })}>
      <g transform="scale(1,-1)">
        {pieces.map(part => <path key={part.id} className={layer.valid ? 'slice-piece' : 'slice-suggestion'}
          data-selected={layer.valid && piece === part.id}
          onClick={layer.valid ? () => onPiece(part.id) : undefined}
          d={[part.outer, ...part.holes].map(ring => path(ring, true)).join(' ')}
          fillRule="evenodd" vectorEffect="non-scaling-stroke">
          <title>{t('Piece {id}, {area} mm², {holes} holes', { id: part.id, area: mm(part.areaMm2), holes: part.holes.length })}</title>
        </path>)}
        {original && <path className={layer.valid ? 'slice-original' : 'slice-invalid'} vectorEffect="non-scaling-stroke"
          d={original.map(line => path(line)).join(' ')}/>}
        {bridges && <path className="slice-bridges" vectorEffect="non-scaling-stroke" d={bridges.map(line => path(line)).join(' ')}/>}
        {trimmed && <path className="slice-trimmed" vectorEffect="non-scaling-stroke"
          d={trimmed.segments.map(line => path(line)).join(' ')}/>}
        {markings.map(mark => <path key={`${mark.below}:${mark.above}`} className="slice-markings" vectorEffect="non-scaling-stroke"
          d={[...mark.guides, ...mark.label].map(line => path(line)).join(' ')}/>)}
        {layer.contourFaults?.map(({ point: [x, y], kind }) => <g key={`${x}:${y}:${kind}`} className="slice-fault">
          <title>{t(kind === 'junction' ? 'Branching junction' : 'Open end')}</title>
          <rect x={x - frameSize / 2} y={y - frameSize / 2} width={frameSize} height={frameSize}
            rx={frameSize / 9} vectorEffect="non-scaling-stroke"/>
          <circle cx={x} cy={y} r={frameSize / 11} vectorEffect="non-scaling-stroke"/>
        </g>)}
      </g>
    </svg>
    {layer.valid && !!layer.pieces.length && <label className="field">{t('Inspect piece')}
      <select value={piece ?? ''} onChange={event => onPiece(event.currentTarget.value)}>
        <option value="">{t('All pieces')}</option>
        {layer.pieces.map(part => <option key={part.id} value={part.id}>{t('Piece')} {part.id}</option>)}
      </select>
    </label>}
    {layer.valid && !layer.pieces.length && <p className="muted">{t('No material at this sampling plane.')}</p>}
    {layer.valid && layer.repair && <label className="toggle"><input type="checkbox" checked={showOriginal}
      onChange={event => setShowOriginal(event.target.checked)}/>{t('Show original contours and repair connections')}</label>}
    {!!layer.contourFaults?.length && <p className="muted">{t('Red frames mark branching junctions and open ends.')}</p>}
    {layer.suggestion && <p className="muted">{t(proposedTrim ?
      'Red dashes show the dead ends to remove. Blue shows the proposed outline.' :
      'Blue shows the proposed outline and repair connections.')}</p>}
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
