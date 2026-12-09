import {useEffect, useMemo, useRef, useState} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {NumberField} from '../../shared/NumberField';
import {edgeKey, findEdgeJoints, joinMembers} from './edgeJoints';
import {compile, finishes, type Piece, type Project, type Scene} from './model';
import {fabricated} from './joinery';
import {t} from './i18n';

function JointBlank({piece, marks}: {piece: Piece; marks: Paths}) {
  const box = bounds([...piece.paths, ...marks]);
  const margin = Math.max(box.w, box.h) * 0.035;
  return (
    <figure>
      <figcaption>{t(piece.part.name)}</figcaption>
      <svg
        role="img"
        aria-label={t(piece.part.name)}
        viewBox={[box.x - margin, box.y - margin, box.w + 2 * margin, box.h + 2 * margin].join(' ')}
      >
        <path d={pathData(piece.paths)} fill={finishes[piece.part.stock]} fillRule="evenodd" />
        <path
          d={pathData(marks)}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </figure>
  );
}

export function JoinParts({
  project,
  scene,
  first,
  initialTarget,
  close,
  save,
}: {
  project: Project;
  scene: Scene;
  first: string;
  initialTarget?: string;
  close: () => void;
  save: (next: Project) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [target, setTarget] = useState(initialTarget ?? '');
  const [spacingEdit, setSpacing] = useState<number>();
  const firstMembers = useMemo(() => joinMembers(scene, first), [scene, first]);
  const options = project.parts.filter((p) => p.id !== first && (fabricated(p) || p.kind === 'assembly'));
  const current = useMemo(() => {
    const second = joinMembers(scene, target);
    const a = new Set(firstMembers.map((q) => q.part.id)),
      b = new Set(second.map((q) => q.part.id));
    if (second.some((q) => a.has(q.part.id))) return [];
    return (project.edgeJoints ?? []).filter(
      (j) => (a.has(j.wall) && b.has(j.receiver)) || (a.has(j.receiver) && b.has(j.wall))
    );
  }, [project, scene, firstMembers, target]);
  const spacing = spacingEdit ?? current[0]?.spacing ?? 20;
  const found = useMemo(
    () => findEdgeJoints(project, scene, first, target, spacing),
    [project, scene, first, target, spacing]
  );
  const preview = useMemo(() => {
    const saved = new Map(current.map((j) => [edgeKey(j), j]));
    const additions = found.filter((j) => !saved.has(edgeKey(j)));
    const remaining = (project.edgeJoints ?? []).filter((j) => !current.includes(j));
    const selected = [...current.map((j) => (spacingEdit === undefined ? j : {...j, spacing})), ...additions];
    const changed =
      additions.length > 0 || current.some((j) => spacingEdit !== undefined && j.spacing !== spacing);
    const next = changed ? {...project, edgeJoints: [...remaining, ...selected]} : project;
    const model = changed ? compile(next) : scene;
    const keys = new Set(selected.map(edgeKey));
    const matches = model.edgePatterns.filter((r) => keys.has(edgeKey(r.joint)));
    const blanks = new Map<string, Paths>();
    for (const {joint, pattern} of matches) {
      if (!pattern) continue;
      for (const [id, marks] of [
        [pattern.inset ? joint.receiver : joint.wall, pattern.tabs],
        [pattern.inset ? joint.wall : joint.receiver, pattern.slots.flat()],
      ] as const) {
        blanks.set(id, [...(blanks.get(id) ?? []), ...marks]);
      }
    }
    const warnings = model.issues.filter(
      (i) =>
        !i.clearance &&
        (blanks.has(i.id) || blanks.has(i.other ?? '')) &&
        !scene.issues.some((old) => old.id === i.id && old.other === i.other && old.message === i.message)
    );
    return {next, model, changed, matches, blanks, warnings};
  }, [project, scene, current, found, spacing, spacingEdit]);
  const missing = preview.matches.some((m) => !m.pattern);
  return (
    <dialog
      className="suite-dialog split-editor join-parts"
      ref={dialog}
      aria-labelledby="join-parts-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="join-parts-title">{t('Join parts')}</h2>
      <div className="joint-editor-body">
        <div className="split-controls">
          <label>
            {t('Join {name} to', {name: t(scene.byId.get(first)!.part.name)})}
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setSpacing(undefined);
              }}
            >
              <option value="">{t('Choose a part or assembly')}</option>
              {options.map((p) => (
                <option value={p.id} key={p.id}>
                  {t(p.name)}
                </option>
              ))}
            </select>
          </label>
          {target && (
            <NumberField
              label={t('Tab spacing (mm)')}
              min={2}
              max={600}
              step={1}
              value={spacing}
              onChange={(v) => {
                if (v >= 2 && v <= 600) setSpacing(v);
              }}
            />
          )}
          {preview.matches.length > 0 && (
            <>
              <ul>
                {preview.matches.map(({joint, pattern}) => (
                  <li key={edgeKey(joint)}>
                    {t(scene.byId.get(pattern?.inset ? joint.receiver : joint.wall)!.part.name)} →{' '}
                    {t(scene.byId.get(pattern?.inset ? joint.wall : joint.receiver)!.part.name)}
                    {' · '}
                    {pattern ? t('{n} tabs', {n: pattern.tabs.length}) : t('Contact lost')}
                  </li>
                ))}
              </ul>
              {preview.matches.some((m) => m.pattern?.thinWeb) && (
                <p className="joint-warning">
                  {t('A slot leaves less than half the stock thickness beside an opening.')}
                </p>
              )}
              {preview.warnings.map((w, i) => (
                <p className="joint-warning" key={i}>
                  {t(w.message, {other: t(scene.byId.get(w.other ?? '')?.part.name ?? '')})}
                </p>
              ))}
            </>
          )}
          {target && !preview.matches.length && (
            <p role="status">{t('No available edge meets a flat face with room for tabs.')}</p>
          )}
          {!!current.length && (
            <button
              onClick={() =>
                save({...project, edgeJoints: project.edgeJoints?.filter((j) => !current.includes(j))})
              }
            >
              {t('Remove these joints')}
            </button>
          )}
        </div>
        <div className="join-blanks">
          {[...preview.blanks].map(([id, marks]) => (
            <JointBlank key={id} piece={preview.model.byId.get(id)!} marks={marks} />
          ))}
        </div>
      </div>
      <footer>
        <button onClick={close}>{t('Cancel')}</button>
        <button
          className="primary"
          disabled={!preview.changed || missing || !!preview.warnings.length}
          onClick={() => save(preview.next)}
        >
          {t('Apply joints')}
        </button>
      </footer>
    </dialog>
  );
}
