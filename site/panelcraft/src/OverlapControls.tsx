import {NumberField} from '../../shared/NumberField';
import {SidebarSection} from './SidebarSection';
import {t} from './i18n';
import type {Part, Project, Scene} from './model';

export function OverlapControls({project, model, part, update}: {
  project: Project; model: Scene; part: Part; update: (project: Project) => void;
}) {
  const joins = new Map(
    model.overlaps.filter(joint => joint.a.part.id === part.id || joint.b.part.id === part.id)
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
    <SidebarSection title="Overlap joints" summary={joins.size}>
      <p>{t('Overlap panels through their stock thickness to create joints.')}</p>
      {[...joins].map(([key, joint]) => {
        const other = joint.a.part.id === part.id ? joint.b : joint.a;
        const config = project.overlapOverrides?.[key];
        const save = (next: NonNullable<typeof config>) => update({
          ...project, overlapOverrides: {...project.overlapOverrides, [key]: {...config, ...next}},
        });
        return (
          <fieldset key={key}>
            <legend>{t(other.part.name)}{!config?.disabled && ' · ' + t(joint.type)}</legend>
            <label className="mount-toggle">
              <input type="checkbox" checked={!config?.disabled} onChange={event => save({disabled: !event.target.checked})} />
              {t('Join this pair')}
            </label>
            {!config?.disabled && (
              <>
                {joint.type !== 'cross-lap' && <NumberField label={t('Joint pitch (mm)')} min={2} max={600}
                  value={joint.pitch} onChange={pitch => { if (pitch >= 2 && pitch <= 600) save({pitch}); }} />}
                <label className="mount-toggle">
                  <input type="checkbox" checked={joint.flip} onChange={event => save({flip: event.target.checked})} />
                  {t('Flip joint pattern')}
                </label>
              </>
            )}
          </fieldset>
        );
      })}
    </SidebarSection>
  );
}
