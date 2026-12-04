import { t } from './messages';
import type { IssueReport } from './operations';

export const issueColors = { open: '#24c7ed', winding: '#f5ae47', branching: '#f26282' } as const;

export default function IssueInspector({ report, selected, disabled, canRepair, error, select, orient, fill }: {
  report: IssueReport;
  selected: number;
  disabled: boolean;
  canRepair: boolean;
  error: string;
  select: (index: number) => void;
  orient: () => void;
  fill: () => void;
}) {
  const { issues, inward } = report;
  let opening = 0, openEdges = 0, winding = 0, branching = 0;
  const labels = issues.map(issue => {
    if (issue.kind === 'open') return issue.loop ? t('Opening {number}', { number: ++opening }) : t('Open edge group {number}', { number: ++openEdges });
    if (issue.kind === 'winding') return t('Face direction conflict {number}', { number: ++winding });
    return t('Branching edge group {number}', { number: ++branching });
  });
  const focus = issues[selected];
  const description = focus?.kind === 'branching' ? 'More than two faces meet along each highlighted edge.' :
    focus?.kind === 'winding' ? 'The faces on either side of these edges disagree about which side is outside.' :
    focus?.loop ? 'Filling this opening adds a neutral patch along the highlighted rim.' :
    focus ? 'These open edges do not form a single consistently oriented loop.' : undefined;
  const locale = new Intl.NumberFormat(document.documentElement.lang);
  return <div id="meshtinker-issue-list" className="mesh-solid-list" role="group" aria-label={t('Mesh problems')}>
    {inward && <p>{t('The closed shell faces inward.')}</p>}
    {issues.length > 0 && <>
      <p>{t('Select a problem to zoom to the highlighted edges.')}</p>
      <button type="button" className="suite-button" aria-pressed={selected < 0} onClick={() => select(-1)}>{t('All problems')}</button>
      <div className="mesh-solid-entries">
        {issues.map((issue, index) => <button key={index} type="button" className="suite-button" aria-pressed={selected === index}
          onClick={() => select(index)}>
          <span className="mesh-issue-label">
            <span className="mesh-issue-swatch" style={{ backgroundColor: issueColors[issue.kind] }} aria-hidden="true"/>
            {labels[index]}
          </span>
          <span>{t('{count} edges', { count: locale.format(issue.segments.length / 6) })}</span>
        </button>)}
      </div>
    </>}
    {description && <p>{t(description)}</p>}
    {canRepair && (inward || winding > 0) && <button type="button" className="suite-button" disabled={disabled}
      onClick={orient}>{t('Correct face directions')}</button>}
    {canRepair && focus?.loop && <button type="button" className="suite-button mesh-primary" disabled={disabled}
      onClick={fill}>{t('Fill this opening')}</button>}
    {error && <p className="mesh-warning" role="alert">{t(error)}</p>}
    {!inward && !issues.length && <p>{t('No edge faults found. The mesh needs a deeper topology check.')}</p>}
  </div>;
}
