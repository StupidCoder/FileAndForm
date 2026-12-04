import { useState } from 'react';
import { NumberField } from '../../shared/NumberField';
import { t } from './messages';
import type { IntersectionRepair, IssueReport } from './operations';

export const issueColors = { open: '#24c7ed', winding: '#f5ae47', branching: '#f26282', intersection: '#ba75fa' } as const;

export default function IssueInspector({ report, selected, disabled, canRepair, error, select, orient, fill, solidify, intersections }: {
  report: IssueReport;
  selected: number;
  disabled: boolean;
  canRepair: boolean;
  error: string;
  select: (index: number) => void;
  orient: () => void;
  fill: () => void;
  solidify: {
    initialThickness: number;
    previewing: boolean;
    preview: (thickness: number, join: boolean) => void;
    apply: () => void;
    cancel: () => void;
  };
  intersections: {
    method?: IntersectionRepair;
    detail: number;
    changeDetail: (value: number) => void;
    preview: () => void;
    apply: () => void;
    cancel: () => void;
  };
}) {
  const [thickness, setThickness] = useState(solidify.initialThickness);
  const [join, setJoin] = useState(true);
  const { issues, inward, intersectionsChecked } = report;
  let opening = 0, openEdges = 0, sheet = 0, winding = 0, branching = 0, crossing = 0;
  const labels = issues.map(issue => {
    if (issue.sheet) return t('Open sheet {number}', { number: ++sheet });
    if (issue.kind === 'open') return issue.loop ? t('Opening {number}', { number: ++opening }) : t('Open edge group {number}', { number: ++openEdges });
    if (issue.kind === 'winding') return t('Face direction conflict {number}', { number: ++winding });
    if (issue.kind === 'intersection') return t('Self-intersection {number}', { number: ++crossing });
    return t('Branching edge group {number}', { number: ++branching });
  });
  const focus = issues[selected];
  const description = focus?.kind === 'intersection' ? 'The highlighted faces cross through each other.' :
    focus?.kind === 'branching' ? 'More than two faces meet along each highlighted edge.' :
    focus?.kind === 'winding' ? 'The faces on either side of these edges disagree about which side is outside.' :
    focus?.sheet ? 'Solidify adds thickness behind the existing surface and closes the rim.' :
    focus?.loop ? 'The patch inherits its appearance from the faces along the highlighted rim.' :
    focus ? 'These open edges do not form a single consistently oriented loop.' : undefined;
  const repairDescription = intersections.method === 'local' ? 'The preview repairs the crossed region and preserves the surrounding surface.' :
    intersections.method === 'merge' ? 'The preview joins overlapping solids and preserves their surface materials.' :
    'The preview rebuilds the surface and reprojects the original textures.';
  const locale = new Intl.NumberFormat(document.documentElement.lang);
  return <div id="meshtinker-issue-list" className="mesh-solid-list" role="group" aria-label={t('Mesh problems')}>
    {inward && <p>{t('The closed shell faces inward.')}</p>}
    {issues.length > 0 && <>
      <p>{t('Select a problem to zoom to the highlighted geometry.')}</p>
      <button type="button" className="suite-button" disabled={disabled} aria-pressed={selected < 0} onClick={() => select(-1)}>{t('All problems')}</button>
      <div className="mesh-solid-entries">
        {issues.map((issue, index) => <button key={index} type="button" className="suite-button" disabled={disabled} aria-pressed={selected === index}
          onClick={() => select(index)}>
          <span className="mesh-issue-label">
            <span className="mesh-issue-swatch" style={{ backgroundColor: issueColors[issue.kind] }} aria-hidden="true"/>
            {labels[index]}
          </span>
          <span>{issue.kind === 'intersection' ? t('{count} crossing pairs', { count: locale.format(issue.pairs ?? 0) }) :
            t('{count} edges', { count: locale.format(issue.segments.length / 6) })}</span>
        </button>)}
      </div>
    </>}
    {description && <p>{t(description)}</p>}
    {canRepair && (inward || winding > 0) && <button type="button" className="suite-button" disabled={disabled}
      onClick={orient}>{t('Correct face directions')}</button>}
    {canRepair && focus?.loop && !focus.sheet && <button type="button" className="suite-button mesh-primary" disabled={disabled}
      onClick={fill}>{t('Fill this opening')}</button>}
    {canRepair && focus?.sheet && <>
      <fieldset className="mesh-solidify-fields" disabled={disabled}>
        <NumberField label={t('Sheet thickness (mm)')} min={.001} step={.001} value={thickness}
          onChange={value => { setThickness(value); solidify.cancel(); }}/>
        <label className="mesh-check">
          <input type="checkbox" checked={join} onChange={event => { setJoin(event.target.checked); solidify.cancel(); }}/>
          {t('Join overlapping solids')}
        </label>
      </fieldset>
      {solidify.previewing ? <>
        <button type="button" className="suite-button mesh-primary" disabled={disabled} onClick={solidify.apply}>{t('Apply solidify')}</button>
        <button type="button" className="suite-button" disabled={disabled} onClick={solidify.cancel}>{t('Cancel preview')}</button>
      </> : <button type="button" className="suite-button mesh-primary" disabled={disabled || thickness < .001}
        onClick={() => solidify.preview(thickness, join)}>{t('Preview solidify')}</button>}
    </>}
    {canRepair && crossing > 0 && (selected < 0 || focus?.kind === 'intersection') && <>
      {intersections.method ? <>
        <p role="status">{t('No self-intersections found in the preview.')} {t(repairDescription)}</p>
        <button type="button" className="suite-button mesh-primary" disabled={disabled}
          onClick={intersections.apply}>{t('Apply intersection repair')}</button>
        <button type="button" className="suite-button" disabled={disabled} onClick={intersections.cancel}>{t('Cancel preview')}</button>
      </> : <>
        <p>{t('Repair starts with the crossing regions. If a surface rebuild is needed, it uses the repair detail below.')}</p>
        <fieldset className="mesh-solidify-fields" disabled={disabled}>
          <NumberField label={t('Repair detail')} min={24} max={192} step={1} value={intersections.detail}
            onChange={value => { if (value >= 24 && value <= 192) intersections.changeDetail(value); }}/>
        </fieldset>
        <button type="button" className="suite-button mesh-primary" disabled={disabled}
          onClick={intersections.preview}>{t('Preview intersection repair')}</button>
      </>}
    </>}
    {error && <p className="mesh-warning" role="alert">{t(error)}</p>}
    {!inward && !issues.length && <p>{t(intersectionsChecked ?
      'No mesh problems or self-intersections found.' : 'No edge faults found. The mesh needs a deeper topology check.')}</p>}
  </div>;
}
