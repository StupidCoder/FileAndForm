import {useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent} from 'react';
import {Vector3} from 'three';
import {foldedPoint} from './bends';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import type {Point} from '../../cutcharm/src/model';
import {NumberField} from '../../shared/NumberField';
import {compile, finishes, type Part, type Piece, type Project, type Scene} from './model';
import {
  contactBetween,
  defaultMount,
  fabricated,
  footRanges,
  seatingSpan,
  mountLayout,
  mountingContact,
  mountingStations,
  newJoint,
  pairKey,
  wallEndContact,
  jointKey,
  type Contact,
  type MountJoint,
  type PanelJoint,
} from './joinery';
import {t} from './i18n';

const mm = (v: number) => Number(v.toFixed(2));
type Row = {
  key: string;
  a: Piece;
  b: Piece;
  mount: boolean;
  joint?: PanelJoint;
  contact?: Contact;
  suggested: boolean;
  wallEnd?: true;
};
function mountable(p: Part) {
  return fabricated(p) && !!p.parent && !p.flat && !p.layer;
}
function panelName(model: Scene, p: Part) {
  const name = t(p.name),
    duplicates = model.pieces.filter((q) => q.part.name === p.name);
  return duplicates.length > 1 ? name + ' ' + (duplicates.findIndex((q) => q.part.id === p.id) + 1) : name;
}
function rowTitle(row: Row) {
  if (row.mount) {
    const config = row.b.part.id === row.a.part.opposite ? row.a.part.oppositeJoint : row.a.part.mountJoint;
    return config?.mode === 'fingers'
      ? 'Finger joint'
      : config?.mode === 'none'
        ? 'No base tabs'
        : 'Tab and slot';
  }
  return (row.joint?.type ?? row.contact?.type) === 'cross' ? 'Cross-lap' : 'Finger joint';
}
function rowsFor(model: Scene, focus: Piece) {
  const rows: Row[] = [];
  for (const other of model.pieces) {
    if (other === focus || !fabricated(other.part)) continue;
    const key = pairKey(focus.part.id, other.part.id);
    const saved = model.resolvedJoints.filter((r) => pairKey(r.joint.a, r.joint.b) === key);
    for (const entry of saved)
      rows.push({
        key: jointKey(entry.joint),
        a: model.byId.get(entry.joint.a)!,
        b: model.byId.get(entry.joint.b)!,
        mount: false,
        suggested: false,
        wallEnd: entry.joint.wallEnd,
        ...entry,
      });
    let meetsAtEnd = false;
    for (const [a, b] of [
      [focus, other],
      [other, focus],
    ]) {
      const endKey = jointKey({a: a.part.id, b: b.part.id, wallEnd: true});
      if (saved.some((r) => jointKey(r.joint) === endKey)) continue;
      const contact = wallEndContact(a, b);
      if (contact) {
        rows.push({key: endKey, a, b, wallEnd: true, mount: false, suggested: true, contact});
        meetsAtEnd = true;
      }
    }
    if (saved.length || meetsAtEnd ||
      model.edgePatterns.some(({joint}) => pairKey(joint.wall, joint.receiver) === key)) continue;
    const mounted = [focus, other].find(
      (q) =>
        model.supportFor(q.part) === (q === focus ? other : focus) ||
        q.part.opposite === (q === focus ? other : focus).part.id
    );
    if (mounted) {
      if (mountable(mounted.part))
        rows.push({key, a: mounted, b: mounted === focus ? other : focus, mount: true, suggested: false});
      continue;
    }
    const contact = contactBetween(focus, other);
    if (contact) rows.push({key, a: focus, b: other, mount: false, suggested: true, contact});
  }
  return rows.sort((a, b) => Number(a.suggested) - Number(b.suggested));
}
function mountSpan(piece: Piece, edge = 0) {
  return seatingSpan(footRanges(piece.designPaths, edge));
}
function lineFor(row: Row, piece: Piece): Point[] {
  if (row.mount) {
    const edge = row.b.part.id === row.a.part.opposite ? -(row.a.span ?? 0) : 0;
    const span = mountSpan(row.a, edge);
    if (!span) return [];
    if (piece === row.a) return span.map((X) => ({X, Y: edge}));
    const relative = piece.world.clone().invert().multiply(row.a.world);
    const {bend, thickness} = row.a.part;
    return mountingStations(row.a, ...span).map((x) => {
      const p = (
        bend ? foldedPoint(x, edge, -thickness / 2, bend, thickness) : new Vector3(x, edge, -thickness / 2)
      ).applyMatrix4(relative);
      return {X: p.x, Y: p.y};
    });
  }
  const c = row.contact;
  if (!c) return [];
  const side = piece === row.a ? c.A : c.B;
  return [side.point(0, c.lo + (row.joint?.start ?? 0)), side.point(0, c.hi - (row.joint?.end ?? 0))];
}
type Grip = {p: Point; label: string; set: (p: Point) => void};
function PanelPreview({
  piece,
  geometry = piece,
  title,
  rows = [],
  selected,
  choose,
  grips = [],
}: {
  piece: Piece;
  geometry?: Piece;
  title: string;
  rows?: Row[];
  selected?: string;
  choose?: (key: string) => void;
  grips?: Grip[];
}) {
  const drag = useRef<{pointer: number; index: number} | null>(null);
  const box = bounds([...piece.designPaths, ...geometry.paths, ...geometry.veneerPaths]),
    pad = Math.max(2, Math.max(box.w, box.h) * 0.07);
  function move(e: ReactPointerEvent<SVGSVGElement>) {
    if (drag.current?.pointer !== e.pointerId) return;
    const m = e.currentTarget.getScreenCTM();
    if (!m) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    grips[drag.current.index]?.set({X: pt.x, Y: pt.y});
  }
  return (
    <figure className="joint-preview">
      <figcaption>{title}</figcaption>
      <svg
        aria-label={title}
        viewBox={[box.x - pad, box.y - pad, box.w + 2 * pad, box.h + 2 * pad].join(' ')}
        onPointerMove={move}
        onLostPointerCapture={() => (drag.current = null)}
      >
        <path
          d={pathData(geometry.veneerPaths)}
          fill="none"
          stroke="var(--frame)"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={pathData(geometry.paths)}
          fill={finishes[piece.part.stock]}
          fillRule="evenodd"
          stroke="var(--cut)"
          vectorEffect="non-scaling-stroke"
        />
        {rows.map((row) => {
          const pts = lineFor(row, piece);
          if (!pts.length) return null;
          const d = pathData([pts], false);
          return (
            <g key={row.key} className="joint-line" onClick={() => choose?.(row.key)}>
              <path d={d} stroke="transparent" strokeWidth="14" vectorEffect="non-scaling-stroke" />
              <path
                d={d}
                stroke={row.key === selected ? 'var(--accent)' : '#655846'}
                strokeDasharray={row.suggested ? '5 4' : undefined}
                strokeWidth={row.key === selected ? 3 : 2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
        {grips.map((g, i) => (
          <circle
            key={i}
            cx={g.p.X}
            cy={g.p.Y}
            r={pad * 0.28}
            className="joint-grip"
            onPointerDown={(e) => {
              e.preventDefault();
              drag.current = {pointer: e.pointerId, index: i};
              e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId);
            }}
          >
            <title>{g.label}</title>
          </circle>
        ))}
      </svg>
    </figure>
  );
}
export function JointEditor({
  project,
  initial,
  save,
  close,
}: {
  project: Project;
  initial: string;
  save: (p: Project) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [draft, setDraft] = useState(project),
    [focusId, setFocus] = useState(initial),
    [selection, select] = useState('');
  const model = useMemo(() => compile(draft), [draft]),
    focus = model.byId.get(focusId)!;
  const rows = useMemo(() => rowsFor(model, focus), [model, focus]),
    row = rows.find((r) => r.key === selection) ?? rows[0];
  const mount = row?.mount ? row.a : undefined,
    far = !!mount && row.b.part.id === mount.part.opposite;
  const edge = far ? -(mount?.span ?? 0) : 0;
  const config =
    (far ? mount?.part.oppositeJoint : mount?.part.mountJoint) ??
    (mount?.part.kind === 'shelf'
      ? {...defaultMount(), count: 2, margin: Math.max(0, mount.part.width / 4 - mount.part.tabWidth / 2)}
      : defaultMount());
  const joint = row?.joint,
    c = row?.contact;
  const name = (p: Part) => panelName(model, p);
  const modifyMount = (changes: Partial<MountJoint>, changesPart: Partial<Part> = {}) => {
    if (!mount) return;
    setDraft({
      ...draft,
      parts: draft.parts.map((p) =>
        p.id === mount.part.id
          ? {...p, ...changesPart, [far ? 'oppositeJoint' : 'mountJoint']: {...config, ...changes}}
          : p
      ),
    });
  };
  function updateJoint(changes: Partial<PanelJoint>) {
    setDraft({...draft, joints: draft.joints?.map((j) => (j === joint ? {...j, ...changes} : j))});
  }
  function withConnections(add: Row[], match?: PanelJoint) {
    const joints = [...(draft.joints ?? [])],
      parts = [...draft.parts];
    for (const r of add) {
      if (!r.contact || joints.some((j) => jointKey(j) === r.key)) continue;
      const j = newJoint(r.a.part.id, r.b.part.id, r.contact.type);
      if (r.wallEnd)
        Object.assign(j, {wallEnd: true, flip: true, pitch: Math.max(4, 2 * r.a.part.thickness)});
      if (match && match.type === j.type)
        Object.assign(j, {pitch: match.pitch, start: match.start, end: match.end});
      if (j.type === 'cross') {
        const {ar, br} = r.contact;
        // Prefer opening the shorter divider from its top.
        j.flip = ar[1] - ar[0] > br[1] - br[0];
        for (const piece of [r.a, r.b]) {
          const i = parts.findIndex((p) => p.id === piece.part.id),
            p = parts[i];
          if (!mountable(p) || p.mountJoint || p.tabOffset !== 0) continue;
          const span = mountSpan(piece);
          if (!span) continue;
          const line = lineFor(r, piece);
          if (!line.length || Math.min(...line.map((pt) => Math.abs(pt.Y))) > 0.02) continue;
          const at = line.reduce((a, b) => (Math.abs(a.Y) < Math.abs(b.Y) ? a : b));
          if (Math.abs(at.X - (span[0] + span[1]) / 2) > (p.tabWidth + piece.part.thickness) / 2) continue;
          const room = (span[1] - span[0] - 2 * p.tabWidth) / 4;
          parts[i] = {
            ...p,
            mountJoint: {...defaultMount(), count: 2, margin: Math.max(0, Math.min(p.tabWidth, room))},
          };
        }
      }
      joints.push(j);
    }
    return {...draft, parts, joints};
  }
  // Limit the batch action to this connected set of corners on the same support.
  function matchingCorners() {
    if (!row || row.mount || !c?.corner || (c?.type ?? joint?.type) !== 'finger') return [];
    const support = model.supportFor(row.a.part),
      pending = [row.a, row.b],
      seen = new Set<string>(),
      found = new Map<string, Row>();
    if (!support) return [];
    for (const piece of pending) {
      if (seen.has(piece.part.id)) continue;
      seen.add(piece.part.id);
      for (const r of rowsFor(model, piece)) {
        const other = r.a === piece ? r.b : r.a;
        if (
          !r.mount &&
          r.contact?.corner &&
          (r.contact?.type ?? r.joint?.type) === 'finger' &&
          other.part.owner === piece.part.owner &&
          model.supportFor(other.part) === support
        ) {
          if (r.suggested) found.set(r.key, r);
          if (!seen.has(other.part.id)) pending.push(other);
        }
      }
    }
    return [...found.values()];
  }
  const corners = useMemo(matchingCorners, [model, row]);
  const siblings =
    mount?.part.kind === 'panel'
      ? model.pieces.filter(
          (q) =>
            q !== mount &&
            q.part.kind === 'panel' &&
            mountable(q.part) &&
            model.supportFor(q.part) === row.b &&
            q.part.owner === mount.part.owner
        )
      : [];
  const contactFeet =
    mount &&
    mountingContact(mount, row.b, edge, row.b.world.clone().invert().multiply(mount.world)).available;
  const span = contactFeet && seatingSpan(contactFeet);
  const designSpan = mount && mountSpan(mount, edge);
  const mid = designSpan ? (designSpan[0] + designSpan[1]) / 2 : 0;
  const positions = mount
    ? (config.centers ??
      mountLayout(
        mount.part,
        mount.designPaths,
        (far ? model.oppositeReservations : model.reservations).get(mount.part.id),
        edge,
        contactFeet
      ).tabs.map(([a, b]) => mm((a + b) / 2 - mid)))
    : [];
  const field = (
    label: string,
    value: number,
    min: number,
    max: number,
    set: (n: number) => void,
    integer = false
  ) => (
    <NumberField
      label={t(label)}
      value={mm(value)}
      min={min}
      max={max}
      step={integer ? 1 : 0.1}
      onChange={(v) => {
        if (v >= min && v <= max && (!integer || Number.isInteger(v))) set(v);
      }}
    />
  );
  const grips: Grip[] = [];
  if (mount && span && config.mode !== 'none') {
    const [lo, hi] = span;
    grips.push(
      {
        label: t('Start margin (mm)'),
        p: {X: lo + config.margin, Y: edge},
        set: (p) => modifyMount({margin: mm(Math.max(0, Math.min(hi - lo, p.X - lo)))}),
      },
      {
        label: t('End margin (mm)'),
        p: {X: hi - (config.endMargin ?? config.margin), Y: edge},
        set: (p) => modifyMount({endMargin: mm(Math.max(0, Math.min(hi - lo, hi - p.X)))}),
      }
    );
    if (config.mode === 'tabs')
      positions.forEach((v, i) =>
        grips.push({
          label: t('Tab position (mm)'),
          p: {X: mid + v, Y: edge},
          set: (p) => {
            const offset = mm(Math.min(hi, Math.max(lo, p.X)) - mid);
            if (config.centers) modifyMount({centers: positions.map((old, j) => (j === i ? offset : old))});
            else
              modifyMount({
                pinned: [...(config.pinned ?? []).filter((pin) => pin.index !== i), {index: i, offset}],
              });
          },
        })
      );
  } else if (joint && c) {
    const side = row.a === focus ? c.A : c.B;
    const lo = side.point(0, c.lo),
      hi = side.point(0, c.hi);
    const along = (p: Point) => ((p.X - lo.X) * (hi.X - lo.X) + (p.Y - lo.Y) * (hi.Y - lo.Y)) / (c.hi - c.lo);
    if (joint.type === 'cross')
      grips.push({
        label: t('Split from top (%)'),
        p: side.point(0, c.lo + joint.split * (c.hi - c.lo)),
        set: (p) => updateJoint({split: Math.max(0.01, Math.min(0.99, along(p) / (c.hi - c.lo)))}),
      });
    else
      grips.push(
        {
          label: t('Start margin (mm)'),
          p: side.point(0, c.lo + joint.start),
          set: (p) => updateJoint({start: mm(Math.max(0, Math.min(c.hi - c.lo - joint.end - 1, along(p))))}),
        },
        {
          label: t('End margin (mm)'),
          p: side.point(0, c.hi - joint.end),
          set: (p) =>
            updateJoint({
              end: mm(Math.max(0, Math.min(c.hi - c.lo - joint.start - 1, c.hi - c.lo - along(p)))),
            }),
        }
      );
  }
  const main = mount ?? focus;
  const extra = Array.from(
    new Set([
      row?.a,
      row?.b,
      ...(row && !row.mount ? [model.supportFor(row.a.part), model.supportFor(row.b.part)] : []),
    ])
  ).filter((p): p is Piece => !!p && p !== main);
  const previewing = row?.suggested && row.key === selection;
  const preview = useMemo(
    () => (previewing ? compile(withConnections([row])) : model),
    [model, row, previewing]
  );
  const shown = (q: Piece) => preview.byId.get(q.part.id)!;
  const issues = preview.issues.filter((i) =>
    [main, ...extra].some((p) => p.part.id === i.id || p.part.id === i.other)
  );
  return (
    <dialog
      ref={dialog}
      className="suite-dialog split-editor joint-editor"
      aria-labelledby="joint-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 id="joint-title">{t('Edit joints')}</h2>
      <div className="joint-editor-body">
        <aside className="split-controls">
          <label>
            {t('Panel')}
            <select
              aria-label={t('Panel')}
              value={focusId}
              onChange={(e) => {
                setFocus(e.target.value);
                select('');
              }}
            >
              {model.pieces
                .filter((q) => fabricated(q.part))
                .map((q) => (
                  <option value={q.part.id} key={q.part.id}>
                    {name(q.part)}
                  </option>
                ))}
            </select>
          </label>
          <p>{t('Select a connection or a dashed suggestion to preview its cuts.')}</p>
          <div className="joint-rows">
            {rows.map((r) => (
              <button
                type="button"
                className={r.suggested ? 'suggested' : ''}
                key={r.key}
                aria-pressed={row === r}
                onClick={() => select(r.key)}
              >
                {name(r.a === focus ? r.b.part : r.a.part)} · {t(rowTitle(r))}
                {r.wallEnd && ' · ' + t(r.a === focus ? 'Strip end' : 'Strip start')}
                {r.suggested ? ' · ' + t('Suggested') : ''}
              </button>
            ))}
          </div>
          {!rows.length && <p>{t('No panels meet this panel.')}</p>}
          {row?.suggested && (
            <button onClick={() => setDraft(withConnections([row]))}>{t('Add joint')}</button>
          )}
          {corners.length > (row?.suggested ? 1 : 0) && (
            <button onClick={() => setDraft(withConnections(corners, joint))}>
              {t('Join matching corners ({count})', {count: String(corners.length)})}
            </button>
          )}
          {mount && (
            <>
              <label>
                {t('Base connection')}
                <select
                  aria-label={t('Base connection')}
                  value={config.mode}
                  onChange={(e) => {
                    const mode = e.target.value as MountJoint['mode'];
                    modifyMount({
                      mode,
                      centers: undefined,
                      pinned: undefined,
                      ...(mode === 'fingers' ? {count: 3, flush: true} : {}),
                    });
                  }}
                >
                  <option value="tabs">{t('Tab and slot')}</option>
                  <option value="fingers">{t('Finger joint')}</option>
                  <option value="none">{t('No base tabs')}</option>
                </select>
              </label>
              <label>
                {t('Wall mounting')}
                <select
                  aria-label={t('Wall mounting')}
                  value={config.flush ? 'flush' : 'rest'}
                  onChange={(e) => modifyMount({flush: e.target.value === 'flush'})}
                >
                  <option value="rest">{t('Rest on top')}</option>
                  <option value="flush">{t('Flush with underside')}</option>
                </select>
              </label>
              {config.mode !== 'none' && (
                <>
                  <label>
                    {t('Tab placement')}
                    <select
                      aria-label={t('Tab placement')}
                      value={config.centers ? 'manual' : config.spacing ? 'spacing' : 'count'}
                      onChange={(e) =>
                        modifyMount({
                          pinned: undefined,
                          centers:
                            e.target.value === 'manual' ? (positions.length ? positions : [0]) : undefined,
                          spacing: e.target.value === 'spacing' ? 50 : undefined,
                        })
                      }
                    >
                      <option value="count">{t('By count')}</option>
                      <option value="spacing">{t('By maximum spacing')}</option>
                      {config.mode === 'tabs' && <option value="manual">{t('Manual positions')}</option>}
                    </select>
                  </label>
                  <div className="scene-fields">
                    {!config.centers &&
                      (config.spacing
                        ? field('Maximum spacing (mm)', config.spacing, 1, 600, (spacing) =>
                            modifyMount({spacing})
                          )
                        : field('Tab count', config.count, 1, 100, (count) => modifyMount({count}), true))}
                    {config.mode === 'tabs' &&
                      field('Tab width (mm)', mount.part.tabWidth, 1, 200, (tabWidth) =>
                        modifyMount({}, {tabWidth})
                      )}
                    {!config.centers && (
                      <>
                        {field('Start margin (mm)', config.margin, 0, 600, (margin) => modifyMount({margin}))}
                        {field('End margin (mm)', config.endMargin ?? config.margin, 0, 600, (endMargin) =>
                          modifyMount({endMargin})
                        )}
                      </>
                    )}
                  </div>
                  {!!config.pinned?.length && (
                    <button onClick={() => modifyMount({pinned: undefined})}>
                      {t('Redistribute pinned tabs')}
                    </button>
                  )}
                  {config.centers?.map((v, i) => (
                    <div className="joint-position" key={i}>
                      {field('Tab position (mm)', v, -600, 600, (value) =>
                        modifyMount({centers: positions.map((x, j) => (i === j ? value : x))})
                      )}
                      <button
                        disabled={positions.length < 2}
                        onClick={() => modifyMount({centers: positions.filter((_, j) => j !== i)})}
                      >
                        {t('Remove')}
                      </button>
                    </div>
                  ))}
                  {config.centers && positions.length < 100 && (
                    <button onClick={() => modifyMount({centers: [...positions, 0]})}>{t('Add tab')}</button>
                  )}
                </>
              )}
              {!!siblings.length && (
                <button
                  onClick={() => {
                    const ids = new Set(siblings.map((q) => q.part.id));
                    setDraft({
                      ...draft,
                      parts: draft.parts.map((p) =>
                        ids.has(p.id)
                          ? {
                              ...p,
                              mountJoint: {...config},
                              tabWidth: mount.part.tabWidth,
                              tabOffset: mount.part.tabOffset,
                            }
                          : p
                      ),
                    });
                  }}
                >
                  {t('Apply to other walls on this support ({count})', {count: String(siblings.length)})}
                </button>
              )}
            </>
          )}
          {joint && (
            <>
              {joint.type === 'cross' ? (
                <>
                  <label>
                    {t('Slot from top')}
                    <select
                      aria-label={t('Slot from top')}
                      value={joint.flip ? joint.b : joint.a}
                      onChange={(e) => updateJoint({flip: e.target.value === joint.b})}
                    >
                      {[row.a, row.b].map((q) => (
                        <option key={q.part.id} value={q.part.id}>
                          {name(q.part)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {field('Split from top (%)', joint.split * 100, 1, 99, (v) =>
                    updateJoint({split: v / 100})
                  )}
                </>
              ) : (
                <>
                  {field('Finger pitch (mm)', joint.pitch, 1, 600, (pitch) => updateJoint({pitch}))}
                  <div className="scene-fields">
                    {field('Start margin (mm)', joint.start, 0, 600, (start) => updateJoint({start}))}
                    {field('End margin (mm)', joint.end, 0, 600, (end) => updateJoint({end}))}
                  </div>
                  <button onClick={() => updateJoint({flip: !joint.flip})}>{t('Swap fingers')}</button>
                </>
              )}
              <button
                onClick={() => {
                  select('');
                  setDraft({...draft, joints: draft.joints?.filter((j) => j !== joint)});
                }}
              >
                {t('Remove joint')}
              </button>
            </>
          )}
        </aside>
        <div className="joint-drawings">
          {previewing && (
            <p className="joint-preview-note">{t('Suggested cuts · choose Add joint to include them.')}</p>
          )}
          <PanelPreview
            piece={main}
            geometry={shown(main)}
            title={name(main.part)}
            rows={main === focus ? rows : row ? [row] : []}
            selected={row?.key}
            choose={select}
            grips={grips}
          />
          <div className="joint-related">
            {extra.map((q) => (
              <PanelPreview
                key={q.part.id}
                piece={q}
                geometry={shown(q)}
                title={name(q.part)}
                rows={q === focus ? rows : []}
                choose={select}
                selected={row?.key}
              />
            ))}
          </div>
          {Array.from(
            new Set(
              issues.map((i) => t(i.message, {other: i.other ? name(model.byId.get(i.other)!.part) : ''}))
            )
          ).map((msg) => (
            <p className="joint-warning" key={msg}>
              {msg}
            </p>
          ))}
        </div>
      </div>
      <footer>
        <button onClick={close}>{t('Cancel')}</button>
        <button className="primary" disabled={draft === project} onClick={() => save(draft)}>
          {t('Apply joints')}
        </button>
      </footer>
    </dialog>
  );
}
