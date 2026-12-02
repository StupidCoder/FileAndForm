import { t } from './i18n';
import { useState } from 'react';
import type { Point2, SliceResult } from './geometry/types';
import { mm } from './PhysicalSetup';

const ringPath = (ring: Point2[]) => `M${ring.map((point) => point.join(',')).join('L')}Z`;

export function LayerInspector({ result }: { result: SliceResult }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [fraction, setFraction] = useState(0.5);
  const index = Math.round(fraction * (result.layers.length - 1));
  const layer = result.layers[index];
  const { min, max } = result.bounds;
  const width = max[0] - min[0], height = max[1] - min[1];
  const pad = Math.max(width, height) * 0.08 || 1;
  const issues = result.issues.filter((issue) => issue.layer === index);
  return <section className="slice-inspector" aria-label={t("Cross-section inspector")}>
    <div className="slice-inspector-toolbar">
      <label className="field">
        <span className="field__label"><span>{t("Layer")}</span><span className="field__value">{t('{index} of {total}', { index: index + 1, total: result.layers.length })}</span></span>
        <input aria-label={t("Layer")} type="range" min={1} max={result.layers.length} step={1} value={index + 1}
          onChange={(event) => setFraction((Number(event.target.value) - 1) / Math.max(1, result.layers.length - 1))} />
      </label>
      <div className="slice-layer-meta">
        <span>{t(layer.pieces.length === 1 ? '{count} piece' : '{count} pieces', { count: layer.pieces.length })}</span>
        <span>{t('Sample Y: {position} mm', { position: mm(layer.sampleMm) })}</span>
        <span>{t('Layer bounds: {bottom} to {top} mm', { bottom: mm(layer.bottomMm), top: mm(layer.topMm) })}</span>
      </div>
      {layer.repair && <label className="toggle"><input type="checkbox" checked={showOriginal}
        onChange={(event) => setShowOriginal(event.target.checked)} />{t("Show original contours and repair connections")}</label>}
      {result.layers.some((candidate) => !candidate.valid) && <select aria-label={t("Jump to problem layer")} value=""
        onChange={(event) => {
          if (event.target.value !== '') setFraction(Number(event.target.value) / Math.max(1, result.layers.length - 1));
        }}>
        <option value="">{t("Inspect a problem layer…")}</option>
        {result.layers.filter((candidate) => !candidate.valid).map((candidate) =>
          <option key={candidate.index} value={candidate.index}>{t('Layer {index} has invalid contours', { index: candidate.index + 1 })}</option>)}
      </select>}
    </div>
    <div className="slice-drawing">
      <svg viewBox={`${min[0] - pad} ${-max[1] - pad} ${width + pad * 2} ${height + pad * 2}`}
        role="img" aria-label={t('Layer {index} cross-section', { index: index + 1 })}>
        <g transform="scale(1,-1)">
          {layer.pieces.map((piece) => <path key={piece.id} className="slice-piece"
            d={[ringPath(piece.outer), ...piece.holes.map(ringPath)].join(' ')} fillRule="evenodd" vectorEffect="non-scaling-stroke">
            <title>{t('Piece {id}, {area} mm², {holes} holes', { id: piece.id, area: mm(piece.areaMm2), holes: piece.holes.length })}</title>
          </path>)}
          {showOriginal && layer.repair && <>
            <path className="slice-original" vectorEffect="non-scaling-stroke"
              d={layer.repair.originalSegments.map(([a, b]) => `M${a.join(',')}L${b.join(',')}`).join(' ')} />
            <path className="slice-bridges" vectorEffect="non-scaling-stroke"
              d={layer.repair.bridges.map(([a, b]) => `M${a.join(',')}L${b.join(',')}`).join(' ')} />
          </>}
          {layer.invalidSegments && !(showOriginal && layer.repair) && <path className="slice-invalid" vectorEffect="non-scaling-stroke"
            d={layer.invalidSegments.map(([a, b]) => `M${a.join(',')}L${b.join(',')}`).join(' ')} />}
        </g>
      </svg>
      {layer.valid && !layer.pieces.length && <p className="slice-no-pieces">{t("No material at this sampling plane.")}</p>}
    </div>
    <div className="slice-inspector-notes">
      {layer.repair && <p className="muted">{t('{closed} closed outlines, {seams} seams joined, {attached} open paths attached, {unresolved} unresolved.', { closed: layer.repair.closedLoops, seams: layer.repair.shortGaps, attached: layer.repair.attachedPaths, unresolved: layer.repair.unresolvedPaths })}
        {showOriginal && <> {t('Dashed blue lines show repair connections.')}</>}</p>}
      {!result.valid && <p className="warn">{t("Diagnostic preview only. Resolve the reported geometry problems before fabrication.")}</p>}
      {issues.map((issue) => <p className="warn" key={issue.code}>{t(issue.message)}</p>)}
      <p className="muted">{t("Top view of each layer. All layers share the same scale and origin. Holes stay empty; disconnected regions stay separate.")}</p>
    </div>
  </section>;
}
