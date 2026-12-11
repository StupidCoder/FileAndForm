import type {ReactNode} from 'react';
import {TrashButton} from '../../shared/TrashButton';
import {NumberField} from '../../shared/NumberField';
import {SidebarSection} from './SidebarSection';
import {t} from './i18n';
import type {Part, Project, Scene} from './model';

const jointIcons: Record<string, string> = {
  'tabs and slots': 'M3 16h18v4H3z M9 16V4h6v12',
  'finger joint': 'M3 8h6V4h6v4h6m-18 8h6v4h6v-4h6M3 8v8m18-8v8',
  'cross-lap': 'M3 9h6V3h6v6h6v6h-6v6H9v-6H3z',
};

export function JointControls({project, model, part, update, glues, canEdit, children}: {
  project: Project; model: Scene; part: Part; update: (project: Project) => void;
  glues: {id: string; name: string; face: string; remove?: () => void}[];
  canEdit: (otherId: string) => boolean;
  children?: ReactNode;
}) {
  const joins = new Map(
    model.overlapCandidates.filter(joint => joint.a.part.id === part.id || joint.b.part.id === part.id)
      .map(joint => [joint.key, joint])
  );
  for (const [key, config] of Object.entries(project.overlapOverrides ?? {})) {
    if (!config.disabled || joins.has(key)) continue;
    const ids: string[] = JSON.parse(key);
    const a = model.byId.get(ids[0]), b = model.byId.get(ids[1]);
    if (a && b && ids.includes(part.id)) joins.set(key, {
      key, a, b, type: 'finger joint', pitch: config.pitch ?? 6, flip: config.flip ?? false,
      cuts: [[], []], nominal: [[], []], kept: [[], []],
    });
  }
  return (
    <SidebarSection title="Joints">
      {(joins.size > 0 || glues.length > 0) && <ul className="joint-list">
        {[...joins].sort(([a], [b]) => a.localeCompare(b)).map(([key, joint]) => {
          const other = joint.a.part.id === part.id ? joint.b : joint.a;
          const config = project.overlapOverrides?.[key];
          const enabled = !config?.disabled;
          const editable = canEdit(other.part.id);
          const save = (next: NonNullable<typeof config>) => update({
            ...project, overlapOverrides: {...project.overlapOverrides, [key]: {...config, ...next}},
          });
          return (
            <li className="joint-entry" key={key} data-disabled={!enabled || undefined}>
              <div className="joint-row">
                <button type="button" className="joint-icon" disabled={!editable} aria-pressed={enabled}
                  aria-label={t('Join this pair')} aria-description={t(joint.type)} title={t(joint.type) + ' · ' + t('Join this pair')}
                  onClick={() => save({disabled: enabled})}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={jointIcons[joint.type]} /></svg>
                </button>
                <span className="joint-name" title={t(other.part.name)}>{t(other.part.name)}</span>
                <button type="button" className="joint-icon joint-reverse" disabled={!enabled || !editable}
                  aria-pressed={joint.flip} aria-label={t('Flip joint pattern')} title={t('Flip joint pattern')}
                  onClick={() => save({flip: !joint.flip})}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4" /></svg>
                </button>
              </div>
              {joint.type !== 'cross-lap' && (
                <NumberField label={t('Joint pitch (mm)')} min={2} max={600} disabled={!enabled || !editable}
                  value={joint.pitch} onChange={pitch => { if (pitch >= 2 && pitch <= 600) save({pitch}); }} />
              )}
            </li>
          );
        })}
        {glues.map(glue => <li className="joint-entry" key={glue.id}>
          <div className="joint-row">
            <span className="joint-icon" title={t('Glue joint')} role="img" aria-label={t('Glue joint')}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c-2.5 4-6 7.5-6 11a6 6 0 0 0 12 0c0-3.5-3.5-7-6-11z" /></svg>
            </span>
            <span className="joint-name" title={glue.name + ' · ' + glue.face}>{glue.name}</span>
            {glue.remove && <TrashButton label={t('Unglue')} onClick={glue.remove} />}
          </div>
        </li>)}
      </ul>}
      {children}
    </SidebarSection>
  );
}
