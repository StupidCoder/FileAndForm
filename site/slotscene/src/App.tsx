import {lazy, Suspense, useEffect, useMemo, useReducer, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {bounds, components, filledShapeOutline, pathData} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';
import {artworkShape} from '../../shared/artwork-shape';
import type {TracedArtwork} from '../../shared/TraceDialog';
import {ProjectButton} from '../../shared/ProjectButton';
import {ToolExit} from '../../shared/ToolExit';
import {WorkspaceTabs} from '../../shared/WorkspaceTabs';
import {NumberField} from '../../shared/NumberField';
import {useSvgView} from '../../shared/useSvgView';
import {useLanguage} from '../../shared/locale';
import {
  compile,
  cutSheets,
  descendants,
  example,
  exportSvg,
  finishes,
  makePart,
  readProject,
  type Part,
  type Project,
  type Scene,
} from './model';
import {Views} from './Views';
import {t} from './i18n';

const ShapePicker = lazy(() => import('../../shared/ShapePicker'));
const storageKey = 'fileandform.slotscene.v1';
type Step = 'Design' | 'Assemble' | 'Cut layout';
function recover() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return readProject(saved);
  } catch {
    /* usable starter if recovery is unavailable */
  }
  return example('Village');
}
function download(name: string, content: string, mime: string) {
  const href = URL.createObjectURL(new Blob([content], {type: mime})),
    a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
function Drawing({
  model,
  id,
  layout,
  select,
}: {
  model: Scene;
  id: string;
  layout: boolean;
  select: (id: string) => void;
}) {
  const nav = useSvgView(),
    sheets = useMemo(() => cutSheets(model), [model]);
  const part = model.byId.get(id)!,
    b = layout ? {x: 0, y: 0, w: sheets.width, h: sheets.height} : bounds(part.paths);
  const w = Math.max(b.w, 5) * 1.12,
    h = Math.max(b.h, 5) * 1.12,
    c = nav.camera;
  return (
    <div className="scene-views">
      <div className="scene-tools">
        <strong>{layout ? t('Cut layout') : t(part.part.name)}</strong>
        <button onClick={nav.fit}>{t('Fit')}</button>
        <button aria-label={t('Zoom out')} onClick={() => nav.move(0.8)}>
          −
        </button>
        <button aria-label={t('Zoom in')} onClick={() => nav.move(1.25)}>
          +
        </button>
      </div>
      <svg
        className="flat-preview"
        aria-label={t(layout ? 'Cut layout' : 'Part outline')}
        {...nav.svgProps}
        viewBox={[b.x + (b.w - w) / 2 + c.x * w, b.y + (b.h - h) / 2 + c.y * h, w / c.zoom, h / c.zoom].join(' ')}
      >
        {layout ? (
          sheets.sheets.map((s) => (
            <g key={s.stock}>
              <text x={s.x} y={5} fontSize={3.5} fill="currentColor">
                {t(s.stock.split(' · ')[0])} · {s.stock.split(' · ')[1]}
              </text>
              {s.items.map((item) => (
                <path
                  key={item.id}
                  d={pathData(item.paths)}
                  onClick={() => select(item.id)}
                  fill="transparent"
                  stroke="var(--cut)"
                  strokeWidth="1.25"
                  fillRule="evenodd"
                  vectorEffect="non-scaling-stroke"
                >
                  <title>{t(item.name)}</title>
                </path>
              ))}
            </g>
          ))
        ) : (
          <path
            d={pathData(part.paths)}
            fill={finishes[part.part.stock]}
            stroke="#6b5034"
            strokeWidth="1.2"
            fillRule="evenodd"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}
export default function App({toolbar}: {toolbar: HTMLElement}) {
  useLanguage();
  const [project, setProject] = useState(recover),
    [selected, setSelected] = useState(project.parts.at(1)?.id ?? project.parts[0].id);
  const [step, setStep] = useState<Step>('Assemble'),
    [picking, setPicking] = useState<'add' | 'change' | null>(null);
  const [placing, setPlacing] = useState(false),
    [revision, setRevision] = useState(0),
    [message, setMessage] = useState('');
  const newDialog = useRef<HTMLDialogElement>(null),
    file = useRef<HTMLInputElement>(null);
  const [, refreshHistory] = useReducer((n: number) => n + 1, 0);
  const undo = useRef<Project[]>([]),
    redo = useRef<Project[]>([]),
    dragStart = useRef<Project | null>(null);
  const [dirty, setDirty] = useState(() => {
    try {
      return localStorage.getItem(storageKey + '.dirty') === '1';
    } catch {
      return false;
    }
  });
  const checkpoint = useRef(dirty ? '' : JSON.stringify(project));
  const live = useRef(project);
  live.current = project;
  const model = useMemo(() => compile(project), [project]),
    root = project.parts.find((p) => p.parent === null)!;
  const p = project.parts.find((q) => q.id === selected) ?? root,
    children = descendants(project.parts, p.id);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(project));
      localStorage.setItem(storageKey + '.dirty', dirty ? '1' : '0');
    } catch {
      setMessage('Browser storage is full. Save a project file to keep these edits.');
    }
  }, [project, dirty]);
  function apply(next: Project) {
    live.current = next;
    setProject(next);
    setDirty(JSON.stringify(next) !== checkpoint.current);
  }
  function remember(before: Project) {
    undo.current = [...undo.current.slice(-39), before];
    redo.current = [];
  }
  function change(next: Project) {
    remember(live.current);
    apply(next);
    setMessage('');
  }
  function edit(changes: Partial<Part>) {
    change({...project, parts: project.parts.map((q) => (q.id === p.id ? {...q, ...changes} : q))});
  }
  function travel(back: boolean) {
    const from = back ? undo : redo,
      to = back ? redo : undo,
      next = from.current.pop();
    if (next) {
      to.current.push(project);
      apply(next);
      setPlacing(false);
      setMessage('');
    }
  }
  function load(next: Project, saved: boolean) {
    remember(project);
    if (saved) checkpoint.current = JSON.stringify(next);
    apply(next);
    setSelected(next.parts.at(1)?.id ?? next.parts[0].id);
    setPlacing(false);
    setStep('Assemble');
    setRevision((n) => n + 1);
    setMessage('');
  }
  function switchStep(s: Step) {
    setStep(s);
    setPlacing(false);
  }
  function select(id: string) {
    setSelected(id);
    setPlacing(false);
  }
  function addArtwork(art: TracedArtwork) {
    accept(
      art.regions.map((region) => ({name: region.name, paths: filledShapeOutline(artworkShape(art, region))}))
    );
  }
  function accept(input: {name: string; paths: Paths}[]) {
    setPicking(null);
    const designs = input.flatMap((item) => components(item.paths).map((paths) => ({name: item.name, paths})));
    if (!designs.length || designs.some((d) => d.paths.flat().length > 20000)) {
      setMessage('Choose a simpler closed outline.');
      return;
    }
    if (picking === 'change') {
      if (designs.length !== 1) {
        setMessage('Choose one connected outline for this part.');
        return;
      }
      edit({paths: designs[0].paths});
      return;
    }
    if (designs.length + project.parts.length > 60) {
      setMessage('A scene can contain up to 60 parts.');
      return;
    }
    const added = designs.map(({name, paths}, i) => {
      const b = bounds(paths),
        q = makePart(
          name.slice(0, 100),
          paths,
          Math.max(1, Math.min(600, b.w)),
          Math.max(1, Math.min(600, b.h)),
          root.id
        );
      q.u = Math.min(300, i * 15);
      return q;
    });
    change({...project, parts: [...project.parts, ...added]});
    select(added[0].id);
  }
  function duplicate() {
    const copy = {
      ...p,
      id: crypto.randomUUID(),
      name: (t(p.name) + ' ' + t('copy')).slice(0, 100),
      u: Math.min(600, p.u + p.tabWidth + 4),
    };
    change({...project, parts: [...project.parts, copy]});
    select(copy.id);
  }
  function number(
    key: 'width' | 'height' | 'thickness' | 'angle' | 'u' | 'v' | 'tabOffset' | 'tabWidth',
    label: string,
    min: number,
    max: number,
    step = 1
  ) {
    return (
      <NumberField
        label={t(label)}
        value={p[key]}
        min={min}
        max={max}
        step={step}
        onChange={(v) => {
          if (v >= min && v <= max) edit({[key]: v});
        }}
      />
    );
  }
  const actions = {
    selected: p.id,
    placing,
    onSelect: select,
    onPlace: (placement: {parent: string; u: number; v: number; face: 1 | -1}) => {
      if (children.has(placement.parent)) {
        setMessage('Choose a support outside this branch.');
        return;
      }
      edit({...placement, u: Math.round(placement.u * 10) / 10, v: Math.round(placement.v * 10) / 10});
      setPlacing(false);
    },
    onMove: (id: string, u: number, v: number) => {
      const before = live.current;
      dragStart.current ??= before;
      apply({...before, parts: before.parts.map((q) => (q.id === id ? {...q, u, v} : q))});
    },
    onFinish: (commit: boolean) => {
      if (!dragStart.current) return;
      const before = dragStart.current;
      dragStart.current = null;
      if (commit) {
        remember(before);
        refreshHistory();
      } else apply(before);
    },
  };
  const undoButton = undo.current.length > 0,
    redoButton = redo.current.length > 0;
  return (
    <div className="scene-workbench">
      {createPortal(
        <div className="project-toolbar">
          <div className="project-tools">
            <ProjectButton icon="new" label={t('New project')} onClick={() => newDialog.current?.showModal()} />
            <ProjectButton icon="open" label={t('Open project')} onClick={() => file.current?.click()} />
            <ProjectButton
              icon="save"
              label={t('Save project')}
              onClick={() => {
                const s = JSON.stringify(project);
                download('scene.slotscene.json', s, 'application/json');
                checkpoint.current = s;
                setDirty(false);
              }}
            />
            <ProjectButton icon="export" label={t('Cut layout')} onClick={() => switchStep('Cut layout')} />
          </div>
          <div className="project-tools">
            <ProjectButton icon="undo" label={t('Undo')} disabled={!undoButton} onClick={() => travel(true)} />
            <ProjectButton icon="redo" label={t('Redo')} disabled={!redoButton} onClick={() => travel(false)} />
          </div>
          <ToolExit
            tool="SlotScene"
            label={t('Exit SlotScene')}
            needsConfirmation={() => dirty}
            message="You have unsaved changes in this project."
          />
        </div>,
        toolbar
      )}
      <input
        type="file"
        ref={file}
        hidden
        accept=".json"
        onChange={async (e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!f) return;
          try {
            if (f.size > 4000000) throw Error();
            load(readProject(await f.text()), true);
          } catch {
            setMessage('Invalid scene file.');
          }
        }}
      />
      <dialog ref={newDialog} className="suite-dialog scene-new">
        <h2>{t('New scene')}</h2>
        {(['Empty base', 'Village', 'Organizer'] as const).map((k) => (
          <button
            key={k}
            onClick={() => {
              load(example(k), false);
              newDialog.current?.close();
            }}
          >
            {t(k)}
          </button>
        ))}
        <button onClick={() => newDialog.current?.close()}>{t('Cancel')}</button>
      </dialog>
      {picking && (
        <Suspense>
          <ShapePicker
            t={t}
            output="inlays"
            slots={picking === 'change' ? 1 : 60 - project.parts.length}
            onClose={() => setPicking(null)}
            onShape={(s) => accept([{name: s.name, paths: filledShapeOutline(s)}])}
            onArtwork={addArtwork}
            onModel={(_, art) => addArtwork(art)}
          />
        </Suspense>
      )}
      <WorkspaceTabs
        prefix="slotscene"
        active={step}
        label={t('SlotScene workflow')}
        onSelect={switchStep}
        tabs={(['Design', 'Assemble', 'Cut layout'] as const).map((id) => ({id, label: t(id)}))}
      />
      <div className="scene-layout" id="slotscene-panel" role="tabpanel" aria-labelledby={'slotscene-tab-' + step}>
        <aside className="scene-sidebar">
          <section>
            <div className="scene-heading">
              <h2>{t('Scene parts')}</h2>
              {step !== 'Cut layout' && (
                <button disabled={project.parts.length >= 60} onClick={() => setPicking('add')}>
                  {t('Add shape')}
                </button>
              )}
            </div>
            <div className="parts-list">
              {project.parts.map((q) => (
                <button key={q.id} aria-pressed={p.id === q.id} onClick={() => select(q.id)}>
                  <svg
                    viewBox={(() => {
                      const b = bounds(q.paths);
                      return [b.x, b.y, b.w, b.h].join(' ');
                    })()}
                    aria-hidden="true"
                  >
                    <path d={pathData(q.paths)} fill={finishes[q.stock]} fillRule="evenodd" />
                  </svg>
                  {t(q.name)}
                  <small>{q.thickness} mm</small>
                </button>
              ))}
            </div>
          </section>
          {step === 'Design' && (
            <section>
              <h2>{t('Part properties')}</h2>
              <label>
                {t('Name')}
                <input value={p.name} maxLength={100} onChange={(e) => edit({name: e.target.value})} />
              </label>
              <button onClick={() => setPicking('change')}>{t('Change outline…')}</button>
              <div className="scene-fields">
                {number('width', 'Width (mm)', 1, 600)}
                {number('height', p.parent ? 'Height (mm)' : 'Depth (mm)', 1, 600)}
              </div>
              <label>
                {t('Material')}
                <select
                  aria-label={t('Material')}
                  value={p.stock}
                  onChange={(e) => edit({stock: e.target.value as Part['stock']})}
                >
                  {Object.keys(finishes).map((k) => (
                    <option key={k} value={k}>
                      {t(k)}
                    </option>
                  ))}
                </select>
              </label>
              {number('thickness', 'Stock thickness (mm)', 0.5, 20, 0.1)}
              {p.parent && (
                <div className="scene-fields">
                  <button disabled={project.parts.length >= 60} onClick={duplicate}>
                    {t('Duplicate part')}
                  </button>
                  <button
                    disabled={children.size > 1}
                    title={children.size > 1 ? t('Move attached parts to another support first.') : undefined}
                    onClick={() => {
                      change({...project, parts: project.parts.filter((q) => q.id !== p.id)});
                      select(p.parent!);
                    }}
                  >
                    {t('Delete part')}
                  </button>
                </div>
              )}
            </section>
          )}
          {step === 'Assemble' && (
            <section>
              <h2>{t('Attachment')}</h2>
              {p.parent ? (
                <>
                  <label>
                    {t('Support')}
                    <select
                      aria-label={t('Support')}
                      value={p.parent}
                      onChange={(e) => {
                        const target = model.byId.get(e.target.value)!.part;
                        edit({parent: target.id, u: 0, v: target.parent ? -target.height / 2 : 0, face: 1});
                      }}
                    >
                      {project.parts
                        .filter((q) => !children.has(q.id))
                        .map((q) => (
                          <option key={q.id} value={q.id}>
                            {t(q.name)}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    aria-pressed={placing}
                    onClick={() => {
                      setPlacing(!placing);
                      setMessage('');
                    }}
                  >
                    {t(placing ? 'Cancel placement' : 'Pick supporting face')}
                  </button>
                  <div className="scene-fields">
                    {number('u', 'Across face (mm)', -600, 600, 0.5)}
                    {number('v', 'Along face (mm)', -600, 600, 0.5)}
                  </div>
                  {number('angle', 'Rotation (°)', -360, 360)}
                  <details>
                    <summary>{t('Joint dimensions')}</summary>
                    <div className="scene-fields">
                      {number('tabWidth', 'Tab width (mm)', 1, 200, 0.5)}
                      {number('tabOffset', 'Tab offset (mm)', -300, 300, 0.5)}
                    </div>
                    <NumberField
                      label={t('Scene slot allowance (mm)')}
                      min={-0.4}
                      max={2}
                      step={0.05}
                      value={project.allowance}
                      onChange={(v) => {
                        if (v >= -0.4 && v <= 2) change({...project, allowance: v});
                      }}
                    />
                  </details>
                </>
              ) : (
                <p>{t('The base rests on the work surface. Select another part to place it.')}</p>
              )}
            </section>
          )}
          {!!model.issues.length && (
            <section>
              <h2>{t('Check joints')}</h2>
              {model.issues.map((q, i) => (
                <button
                  className="issue"
                  key={i}
                  onClick={() => {
                    switchStep('Assemble');
                    select(q.id);
                  }}
                >
                  {t(model.byId.get(q.id)!.part.name)} ·{' '}
                  {t(q.message, {other: q.other ? t(model.byId.get(q.other)!.part.name) : ''})}
                </button>
              ))}
            </section>
          )}
          {step === 'Cut layout' && (
            <section>
              <h2>{t('Cut sheets')}</h2>
              <p>{t('Each stock and thickness gets its own SVG layer. Dimensions are in millimetres.')}</p>
              <button
                disabled={!!model.issues.length}
                onClick={() => download('slotscene.svg', exportSvg(model), 'image/svg+xml')}
              >
                {t('Export SVG')}
              </button>
            </section>
          )}
          {message && <p role="status">{t(message)}</p>}
        </aside>
        {step === 'Assemble' ? (
          <Views model={model} actions={actions} revision={revision} />
        ) : (
          <Drawing
            key={step === 'Design' ? p.id : step}
            model={model}
            id={p.id}
            layout={step === 'Cut layout'}
            select={select}
          />
        )}
      </div>
    </div>
  );
}
