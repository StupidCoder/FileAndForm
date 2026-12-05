import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Euler, Quaternion, Vector3 } from 'three';
import { DisclosurePanel, type DisclosurePanelProps } from '../../shared/DisclosurePanel';
import { NumberField } from '../../shared/NumberField';
import { ProjectButton } from '../../shared/ProjectButton';
import { WorkspaceTabs } from '../../shared/WorkspaceTabs';
import { useLanguage } from '../../shared/locale';
import { loadModelSelection, modelSourceName, type PreparedModel } from '../../shared/model-selection';
import { bounds, type CutSettings, type MeshData } from './mesh';
import type { WorkProgress } from './mesh-progress';
import { runMeshOperation } from './mesh-client';
import { t } from './messages';
import type { Diagnostics, IssueReport, Operation, Result, SolidPart, SurfaceStyle } from './operations';
import { applyPose, bakePose, createPose, pairedJoint, type ModelPose, type PoseEdits } from './pose';
import { restoreProject, saveProject, type CutMesh, type Project, type WorkingMesh } from './storage';
import Viewport from './Viewport';
import IssueInspector from './IssueInspector';
import { defaultSubdivision } from './subdivision';
import { defaultKnit, defaultPaper } from './tinker-settings';
import { defaultMelt, type MeltSettings } from './melt';
import { canExtendInflation, defaultInflation, inflationVolumeRange, type InflationSettings } from './inflation';
import { brickDetailRange, defaultBrickSettings, type BrickLayout } from './brickify';
import { sampleBrickMaterials } from './brick-materials';
import { planBrickAssembly } from './brick-connections';
import { materialsWithRepairTextures, sampleRepairMaterials } from './repair-materials';

const ModelSelector = lazy(() => import('../../shared/ModelSelector'));
const stages = [['pose', 'Load & Pose'], ['prepare', 'Prepare'], ['tinker', 'Tinker'], ['cut', 'Cut & Connect'], ['export', 'Export']] as const;
type Stage = typeof stages[number][0];
const defaultCut: CutSettings = { yaw: 0, tilt: 0, offset: 0, pin: false, diameter: 5, depth: 4, clearance: .2, across: 0, up: 0 };
const identity = [0, 0, 0, 1] as const;
const degrees = 180 / Math.PI;

function Section({ title, ...props }: DisclosurePanelProps) {
  return <DisclosurePanel {...props} title={t(title)} keepMounted/>;
}

function Action({ label, onClick, disabled, primary }: {
  label: string; onClick: () => void; disabled?: boolean; primary?: boolean;
}) {
  return <button className={`suite-button${primary ? ' mesh-primary' : ''}`} type="button" onClick={onClick} disabled={disabled}>{t(label)}</button>;
}

function Range({ label, value, min, max, step = 1, disabled, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onChange: (value: number) => void;
}) {
  const id = useId();
  return <label htmlFor={id} className="mesh-range">
    <span>{t(label)}</span><output aria-hidden="true">{Number(value.toFixed(2))}</output>
    <input id={id} type="range" value={value} min={min} max={max} step={step} disabled={disabled} onChange={event => onChange(event.currentTarget.valueAsNumber)}/>
  </label>;
}

export default function App({ toolbar }: { toolbar: HTMLElement }) {
  const language = useLanguage();
  const [pose, setPose] = useState<ModelPose>();
  const model = useRef<ModelPose>(undefined);
  const [importing, setImporting] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [stage, setStage] = useState<Stage>('pose');
  const [selected, setSelected] = useState(-1);
  const [edits, setEdits] = useState<PoseEdits>({});
  const [poseHistory, setPoseHistory] = useState<PoseEdits[]>([]);
  const [size, setSize] = useState(100);

  const [baked, setBaked] = useState<MeshData>();
  const [working, setWorking] = useState<WorkingMesh>();
  const [meshHistory, setMeshHistory] = useState<(WorkingMesh | undefined)[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics>();
  const [compare, setCompare] = useState(false);
  const [solidInspection, setSolidInspection] = useState<{ mesh: MeshData; solids: SolidPart[] }>();
  const [selectedSolid, setSelectedSolid] = useState(-1);
  const [issueInspection, setIssueInspection] = useState<{ mesh: MeshData; report: IssueReport }>();
  const [selectedIssue, setSelectedIssue] = useState(-1);
  const [repairPreview, setRepairPreview] = useState<{ kind: 'solidify' | 'repair-intersections'; result: WorkingMesh }>();
  const [paper, setPaper] = useState(defaultPaper);
  const [knit, setKnit] = useState(defaultKnit);
  const [stylePreview, setStylePreview] = useState<{ kind: SurfaceStyle['kind']; result: WorkingMesh }>();
  const [melt, setMelt] = useState(defaultMelt);
  const [meltPreview, setMeltPreview] = useState<{ settings: MeltSettings; result: WorkingMesh }>();
  const [inflation, setInflation] = useState(defaultInflation);
  const [inflationPreview, setInflationPreview] = useState<{ settings: InflationSettings; result: WorkingMesh }>();
  const [workProgress, setWorkProgress] = useState<WorkProgress>();
  const [inflationProgress, setInflationProgress] = useState<{ mesh: MeshData; positions: Float32Array; volume: number }>();
  const [brickSettings, setBrickSettings] = useState(defaultBrickSettings);
  const [bricks, setBricks] = useState<BrickLayout>();
  const [assemblyStep, setAssemblyStep] = useState<number>();
  const [showBricks, setShowBricks] = useState(true);
  const [exportBricks, setExportBricks] = useState(true);
  const [detail, setDetail] = useState(96);
  const [shell, setShell] = useState(false);
  const [percent, setPercent] = useState(45);
  const [deviation, setDeviation] = useState(.25);
  const [crease, setCrease] = useState(60);
  const [subdivision, setSubdivision] = useState(defaultSubdivision);

  const [cutSettings, setCutSettings] = useState(defaultCut);
  const [cut, setCut] = useState<CutMesh>();
  const [cutOutdated, setCutOutdated] = useState(false);
  const [separation, setSeparation] = useState(14);
  const [pending, setPending] = useState<Operation['kind']>();
  const request = useRef<{ cancel: () => void }>(undefined);
  const inflationRun = useRef<{ mesh: MeshData; settings: InflationSettings; handle: ReturnType<typeof runMeshOperation> }>(undefined);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [mergeError, setMergeError] = useState('');
  const [saveError, setSaveError] = useState('');
  const data = working?.mesh ?? baked;
  const exportingBricks = !!bricks && exportBricks;
  const exportSourceMaterials = cut ? cut.parts.some(part => part.appearance) : !!data?.appearance;
  const stats = working?.diagnostics ?? diagnostics;
  const shownMesh = stage === 'prepare' && compare ? baked : data;
  const shownStats = stage === 'prepare' && compare ? diagnostics : stats;
  const visibleSolids = stage === 'prepare' && solidInspection?.mesh === shownMesh ? solidInspection?.solids : undefined;
  const visibleIssues = stage === 'prepare' && issueInspection?.mesh === shownMesh ? issueInspection?.report : undefined;
  const shownClosed = shownStats && shownStats.solids !== null && shownStats.solids > 0;
  const closed = stats && stats.solids !== null && stats.solids > 0;
  const name = pose ? modelSourceName(pose.prepared.recipe.source, t) : '';
  const textures = working?.repairTextures;
  const repaired = useMemo(() => pose && textures?.length ? materialsWithRepairTextures(pose.materials, textures) : undefined, [pose, textures]);
  const meshMaterials = repaired?.materials ?? pose?.materials;
  useEffect(() => () => repaired?.dispose(), [repaired]);
  const previewTextures = (stylePreview ?? meltPreview)?.result.repairTextures;
  const previewMaterials = useMemo(() => meshMaterials && previewTextures?.length
    ? materialsWithRepairTextures(meshMaterials, previewTextures) : undefined, [meshMaterials, previewTextures]);
  useEffect(() => () => previewMaterials?.dispose(), [previewMaterials]);

  function stopWorkers() {
    request.current?.cancel();
    if (inflationRun.current?.handle.cancel !== request.current?.cancel) inflationRun.current?.handle.cancel();
    inflationRun.current = undefined;
    request.current = undefined;
  }
  function cancelOperation() {
    stopWorkers();
    setPending(undefined);
    setWorkProgress(undefined);
    setInflationProgress(undefined);
  }
  function invalidateGeometry() {
    cancelOperation();
    setPaper(defaultPaper);
    setKnit(defaultKnit);
    setStylePreview(undefined);
    setMelt(defaultMelt);
    setMeltPreview(undefined);
    setInflation(defaultInflation);
    setInflationPreview(undefined);
    setBricks(undefined);
    setAssemblyStep(undefined);
    setBrickSettings(defaultBrickSettings);
    setBaked(undefined);
    setWorking(undefined);
    setMeshHistory([]);
    setDiagnostics(undefined);
    setCompare(false);
    setSolidInspection(undefined);
    setIssueInspection(undefined);
    setRepairPreview(undefined);
    setCut(undefined);
    setCutOutdated(false);
    setError('');
    setMergeError('');
  }
  function replaceModel(prepared: PreparedModel, saved?: Project) {
    const next = createPose(prepared, saved?.size);
    const nextEdits = saved?.edits ?? {};
    applyPose(next, nextEdits);
    const previous = model.current;
    model.current = next;
    setPose(next);
    setSize(saved?.size ?? next.initialSize);
    setSelected(-1);
    setEdits(nextEdits);
    setPoseHistory([]);
    invalidateGeometry();
    setCutSettings(saved?.cutSettings ?? defaultCut);
    setWorking(saved?.working);
    setBricks(saved?.bricks);
    setBrickSettings({ ...defaultBrickSettings, ...saved?.bricks?.settings });
    setShowBricks(true);
    setExportBricks(true);
    setCut(saved?.cut);
    setCutOutdated(saved?.cutOutdated ?? false);
    setStage('pose');
    setImporting(false);
    previous?.prepared.model.dispose();
  }

  useEffect(() => {
    const controller = new AbortController();
    async function restore() {
      let prepared: PreparedModel | undefined;
      try {
        const saved = await restoreProject();
        if (saved && !controller.signal.aborted) {
          prepared = await loadModelSelection(saved.selection, controller.signal);
          if (!controller.signal.aborted) {
            replaceModel(prepared, saved);
            prepared = undefined;
          }
        }
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : String(issue));
      } finally {
        prepared?.model.dispose();
        if (!controller.signal.aborted) setRestoring(false);
      }
    }
    void restore();
    return () => {
      controller.abort();
      stopWorkers();
      model.current?.prepared.model.dispose();
    };
  }, []);

  useEffect(() => {
    if (!pose) return;
    const { recipe, files } = pose.prepared;
    // Save edits together with their source and dependent geometry in one transaction.
    void saveProject({ selection: { recipe, files }, edits, size, working, cut, cutSettings, cutOutdated, bricks })
      .then(() => setSaveError(''), () => setSaveError('The browser could not save this working copy.'));
  }, [pose, edits, size, working, cut, cutSettings, cutOutdated, bricks]);

  function confirmDiscard() {
    return (!working && !cut && !bricks) || window.confirm(t('Changing the pose, size, or source resets the derived models. Continue?'));
  }

  function applySelected(prepared: PreparedModel) {
    const previous = pose?.prepared;
    const sameFiles = previous?.files?.file === prepared.files?.file &&
      (previous?.files?.materialFiles ?? []).length === (prepared.files?.materialFiles ?? []).length &&
      (previous?.files?.materialFiles ?? []).every((file, i) => file === prepared.files?.materialFiles?.[i]);
    const sameSource = previous && sameFiles &&
      JSON.stringify(previous.recipe.source) === JSON.stringify(prepared.recipe.source);
    const samePose = sameSource && JSON.stringify(previous.recipe.pose) === JSON.stringify(prepared.recipe.pose) &&
      JSON.stringify(previous.recipe.smoothing) === JSON.stringify(prepared.recipe.smoothing);
    if (samePose || !confirmDiscard()) {
      prepared.model.dispose();
      setImporting(false);
      return;
    }
    replaceModel(prepared, sameSource ? { selection: prepared, edits: {}, size, cutSettings } : undefined);
  }

  function changePose(next: PoseEdits, undo = false) {
    if (!pose) return;
    if (!confirmDiscard()) { applyPose(pose, edits); return; }
    applyPose(pose, next);
    setEdits(next);
    setPoseHistory(history => undo ? history.slice(0, -1) : [...history.slice(-39), edits]);
    invalidateGeometry();
  }

  function setJointRotation(delta: Quaternion) {
    if (selected < 0) return;
    changePose({ ...edits, [selected]: delta.normalize().toArray() });
  }

  function commitGizmo() {
    const joint = pose?.joints[selected];
    if (joint) setJointRotation(joint.base.clone().invert().multiply(joint.bone.quaternion));
  }

  function commitMesh(result: WorkingMesh) {
    if (inflationRun.current) cancelOperation();
    setStylePreview(undefined);
    setBricks(undefined);
    setMeshHistory(history => [...history.slice(-3), working]);
    const { report, mesh, diagnostics, patchOverlapsSolid, smoothingLimited, printRepair } = result;
    const repairTextures = new Map(working?.repairTextures?.map(texture => [texture.material, texture]));
    for (const texture of result.repairTextures ?? []) repairTextures.set(texture.material, texture);
    setWorking({ kind: 'mesh', mesh, diagnostics, patchOverlapsSolid, smoothingLimited, printRepair,
      repairTextures: repairTextures.size ? [...repairTextures.values()] : undefined });
    setIssueInspection(report && (result.diagnostics.solids === null || report.intersectionsChecked) ? { mesh: result.mesh, report } : undefined);
    setSelectedIssue(-1);
    setCompare(false);
    setSolidInspection(undefined);
    setRepairPreview(undefined);
    setCut(undefined);
    setCutOutdated(false);
  }

  function discardRepairPreview() {
    setRepairPreview(undefined);
    setError('');
  }

  function perform(input: MeshData, operation: Operation) {
    const cached = inflationRun.current;
    const continuing = cached?.mesh === input && operation.kind === 'inflate' && canExtendInflation(cached.settings, operation.settings);
    if (!continuing) cancelOperation();
    setRepairPreview(undefined);
    setError('');
    setMergeError('');
    setPending(operation.kind);
    let progressMesh: MeshData | undefined;
    const handle = continuing ? cached.handle : runMeshOperation(input, operation, progress => {
      if (request.current?.cancel !== handle.cancel) return;
      const { topology, positions, volume } = progress;
      if (topology) progressMesh = { ...topology, positions };
      if (progressMesh) setInflationProgress({ mesh: progressMesh, positions, volume });
    }, work => {
      if (request.current?.cancel === handle.cancel) setWorkProgress(work);
    });
    const running = { cancel: handle.cancel };
    request.current = running;
    if (operation.kind === 'inflate') inflationRun.current = { mesh: input, settings: operation.settings, handle };
    const resultPromise = continuing ? handle.extend(operation.settings.volume) : handle.result;
    void resultPromise.then((result: Result) => {
      if (request.current !== running) return;
      if (result.kind === 'inspect') setDiagnostics(result.diagnostics);
      if (result.kind === 'issues') {
        setIssueInspection({ mesh: input, report: result.report });
        setSelectedIssue(-1);
      }
      if (result.kind === 'solids') {
        setSolidInspection({ mesh: input, solids: result.solids });
        setSelectedSolid(-1);
      }
      if (result.kind === 'restore') {
        if (result.prepared && working) setWorking({ ...working, mesh: result.prepared });
        if (result.cut) setCut(result.cut);
        if (result.diagnostics) setDiagnostics(result.diagnostics);
        if (result.issue) setError(result.issue);
      }
      if (result.kind === 'mesh') {
        if (operation.kind === 'solidify' || operation.kind === 'repair-intersections') setRepairPreview({ kind: operation.kind, result });
        else if (operation.kind === 'papercraft' || operation.kind === 'knit') setStylePreview({ kind: operation.kind, result });
        else if (operation.kind === 'melt') setMeltPreview({ settings: operation.settings, result });
        else if (operation.kind === 'inflate') setInflationPreview({ settings: operation.settings, result });
        else commitMesh(result);
      }
      if (result.kind === 'cut') {
        setCut(result);
        setCutOutdated(false);
      }
      if (result.kind === 'brickify') {
        setBricks(result.layout);
        setAssemblyStep(undefined);
        setShowBricks(true);
        setExportBricks(true);
      }
    }, (issue: unknown) => {
      if (request.current !== running) return;
      const message = issue instanceof Error ? issue.message : String(issue);
      if (operation.kind === 'merge') setMergeError(message);
      else {
        if (operation.kind === 'inflate') {
          inflationRun.current = undefined;
          setInflationPreview(undefined);
        }
        if (operation.kind === 'melt') setMeltPreview(undefined);
        setError(message);
      }
    }).finally(() => {
      if (request.current === running) {
        setWorkProgress(undefined);
        setInflationProgress(undefined);
        setPending(undefined);
        request.current = undefined;
      }
    });
  }

  // Debounce drag events. Outward volume changes reuse the active pressure solver.
  useEffect(() => {
    if (stage !== 'tinker' || !data) return;
    const operation = melt.amount > 0 ? { kind: 'melt' as const, settings: melt } :
      closed && inflation.volume !== 100 ? { kind: 'inflate' as const, settings: inflation } : undefined;
    if (!operation) return;
    const timer = window.setTimeout(() => {
      if (operation.kind === 'melt' && melt.fusePuddle !== false && meshMaterials)
        perform(data, { ...operation, materials: sampleBrickMaterials(meshMaterials) });
      else perform(data, operation);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [stage, closed, data, inflation, melt, meshMaterials]);

  function resetMelt() {
    setMelt(previous => previous.amount ? { ...previous, amount: 0 } : previous);
    setMeltPreview(undefined);
  }
  function changeMelt(settings: MeltSettings) {
    setStylePreview(undefined);
    if (pending === 'melt' || inflationRun.current) cancelOperation();
    setInflation(previous => previous.volume === 100 ? previous : { ...previous, volume: 100 });
    setInflationPreview(undefined);
    if (!settings.amount) setMeltPreview(undefined);
    setMelt(settings);
    setShowBricks(false);
    setError('');
  }
  function changeInflation(settings: InflationSettings) {
    setStylePreview(undefined);
    resetMelt();
    if (!inflationRun.current || !canExtendInflation(inflationRun.current.settings, settings) || !canExtendInflation(inflation, settings)) {
      if (inflationRun.current) cancelOperation();
      setInflationPreview(undefined);
    }
    setError('');
    setInflation(settings);
    setShowBricks(false);
  }

  function previewStyle(style: SurfaceStyle) {
    if (!data || !meshMaterials) return;
    changeInflation({ ...inflation, volume: 100 });
    perform(data, { ...style, materials: sampleBrickMaterials(meshMaterials, style.kind === 'papercraft' ? 768 : 256) });
  }

  function generateBricks() {
    if (!data || !pose) return;
    changeInflation({ ...inflation, volume: 100 });
    perform(data, { kind: 'brickify', settings: brickSettings, materials: sampleBrickMaterials(meshMaterials ?? pose.materials) });
  }

  function go(next: Stage) {
    if (!pose || stage === next) return;
    if (pending === 'papercraft' || pending === 'knit' || pending === 'auto-repair' || pending === 'solidify' || pending === 'repair-intersections' || pending === 'inflate' || pending === 'melt' || pending === 'brickify') cancelOperation();
    if (stage === 'tinker') {
      if (inflationRun.current) cancelOperation();
      setStylePreview(undefined);
      resetMelt();
      setInflation(previous => ({ ...previous, volume: 100 }));
      setInflationPreview(undefined);
      setError('');
    }
    setRepairPreview(undefined);
    if (next !== 'pose' && !baked) {
      try {
        const mesh = bakePose(pose);
        setBaked(mesh);
        const oldCut = cut?.parts.some(part => !part.appearance);
        if (oldCut || (working && !working.mesh.appearance)) {
          perform(mesh, { kind: 'restore', prepared: working?.mesh, cut: oldCut ? cutSettings : undefined });
        } else perform(mesh, { kind: 'inspect' });
      } catch (issue) {
        setError(issue instanceof Error ? issue.message : String(issue));
        return;
      }
    }
    setStage(next);
  }

  function undoMesh(reset = false) {
    setStylePreview(undefined);
    resetMelt();
    cancelOperation();
    setInflation(previous => ({ ...previous, volume: 100 }));
    setInflationPreview(undefined);
    setBricks(undefined);
    setWorking(reset ? undefined : meshHistory.at(-1));
    setMeshHistory(reset ? [] : meshHistory.slice(0, -1));
    setError('');
    setMergeError('');
    setSolidInspection(undefined);
    setIssueInspection(undefined);
    setRepairPreview(undefined);
    setCut(undefined);
    setCutOutdated(false);
    if (!diagnostics && baked) perform(baked, { kind: 'inspect' });
  }

  function changeCut<K extends keyof CutSettings>(key: K, value: CutSettings[K]) {
    setCutSettings(previous => ({ ...previous, [key]: value }));
    if (pending === 'cut' || pending === 'restore') cancelOperation();
    if (cut) {
      setCut(undefined);
      setCutOutdated(true);
    }
    setError('');
  }

  async function download(format: 'stl' | 'glb', index?: number) {
    if (!data || (!exportingBricks && cutOutdated)) return;
    setExporting(true);
    setError('');
    try {
      const { downloadMesh, downloadBricks } = await import('./export');
      const base = name.replace(/\.(glb|obj|stl)$/i, '') || 'mesh';
      if (exportingBricks) {
        await downloadBricks(bricks, `${base}-bricks`, format);
        return;
      }
      const parts = cut ? cut.parts.map((mesh, i) => ({ mesh, name: i === 0 ? 'Part A' : 'Part B' })) : [{ mesh: data, name: base }];
      await downloadMesh(index === undefined ? parts : [parts[index]], index === undefined ? base : `${base}-${index === 0 ? 'A' : 'B'}`, format, meshMaterials ?? []);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : String(issue));
    } finally { setExporting(false); }
  }

  const joint = pose?.joints[selected];
  const delta = edits[selected] ?? identity;
  const angles = new Euler().setFromQuaternion(new Quaternion(...delta), 'XYZ');
  const paired = pose ? pairedJoint(pose, selected) : -1;
  const limit = useMemo(() => data ? Math.max(...bounds(data).getSize(new Vector3()).toArray()) : size, [data, size]);
  const meshOperation = (operation: Operation) => { if (data) perform(data, operation); };
  const currentMelt = meltPreview?.settings === melt ? meltPreview.result : undefined;
  const groundY = useMemo(() => stage === 'tinker' && inflation.ground && inflation.volume !== 100 && data
    ? bounds(data).min.y : undefined, [stage, inflation.ground, inflation.volume, data]);
  const currentInflation = inflationPreview?.settings === inflation ? inflationPreview.result.inflation : undefined;
  const displayBricks = (stage === 'tinker' && showBricks) || (stage === 'export' && exportBricks) ? bricks : undefined;
  const brickAssembly = useMemo(() => bricks && (bricks.assembly ?? planBrickAssembly(bricks)), [bricks]);
  const currentStep = assemblyStep === undefined ? undefined : brickAssembly?.steps[assemblyStep - 1];
  const assemblyBrick = currentStep && bricks?.bricks[currentStep.piece];
  const displayCut = (stage === 'cut' || stage === 'export') && !displayBricks ? cut : undefined;
  const renderSource = stage === 'pose' || !data;
  const disabled = !!pending || !data;
  const number = new Intl.NumberFormat(language);
  const progressTitle = pending === 'melt' ? t('Melt preview {amount}%', { amount: melt.amount }) :
    pending === 'simplify' ? t('Simplify') : pending === 'auto-repair' ? t('Repair for printing') : undefined;
  const showSteps = !!progressTitle || pending === 'inflate';
  const stageProgress = workProgress?.phase && workProgress.phases
    ? (workProgress.phase - 1 + (workProgress.phaseFraction ?? workProgress.fraction ?? 0)) / workProgress.phases : undefined;
  const stageStatus = [
    progressTitle,
    workProgress?.phase && workProgress.phases && t('Stage {step}/{total}', { step: workProgress.phase, total: workProgress.phases }),
    workProgress?.attempt && workProgress.attempt > 1 && t('Pass {pass}', { pass: workProgress.attempt }),
  ].filter(Boolean).join(' · ');
  const measuredVolume = inflationProgress?.volume ?? inflationPreview?.result.inflation?.volume ?? 100;
  const volumeProgress = pending === 'inflate' && inflation.volume !== 100 ?
    Math.max(0, Math.min(1, (measuredVolume - 100) / (inflation.volume - 100))) : undefined;
  const formatVolume = (volume: number) => number.format(Number(volume.toFixed(1)));
  const meshCondition = shownStats ? (shownStats.solids === 1 ? t('One closed solid') :
    shownClosed ? t('{count} separate closed solids', { count: shownStats.solids! }) :
      t('Open, inconsistently oriented, or non-manifold mesh')) : pending === 'inspect' ? t('Checking geometry…') : undefined;

  return <>
    {createPortal(<div className="project-toolbar">
      <ProjectButton icon="export" label={t('Export')} disabled={!pose} onClick={() => go('export')}/>
      <ProjectButton icon="exit" label={t('Leave MeshTinker')} onClick={() => { location.href = '/'; }}/>
    </div>, toolbar)}
    <WorkspaceTabs tabs={stages.map(([id, label]) => ({ id, label: t(label), disabled: id !== 'pose' && !pose }))}
      active={stage} onSelect={go} label={t('MeshTinker workflow')} prefix="mesh"/>
    <div className="mesh-workbench" id="mesh-panel" role="tabpanel" aria-labelledby={`mesh-tab-${stage}`}>
      <aside className="mesh-sidebar">
        {stage === 'pose' && <>
          <Section title="Source model" defaultOpen>
            {name && <p className="mesh-filename">{name}</p>}
            <Action label="Select 3D model" onClick={() => setImporting(true)} disabled={restoring || exporting} primary/>
            {pose && <NumberField label={t('Largest dimension (mm)')} min={.1} max={10000} step={.1} value={size} onChange={value => {
              if (value === size || value < .1 || value > 10000 || !confirmDiscard()) return;
              pose.setSize(value);
              setSize(value);
              invalidateGeometry();
            }}/>}
          </Section>
          {!!pose?.joints.length && <Section title="Joint pose">
            <label className="mesh-field">{t('Joint')}
              <select value={selected} onChange={event => setSelected(Number(event.currentTarget.value))}>
                <option value={-1}>{t('Choose a joint')}</option>
                {pose.joints.map(({ bone, name }, index) => <option value={index} key={bone.uuid}>{name || t('Joint {number}', { number: index + 1 })}</option>)}
              </select>
            </label>
            {joint && <>
              <p>{t('Rotate the joint in the viewport or use the controls below.')}</p>
              {(['x', 'y', 'z'] as const).map(axis => <Range key={axis} label={`Local ${axis.toUpperCase()} (°)`} min={-180} max={180}
                value={Math.round(angles[axis] * degrees)} onChange={value => {
                  const next = angles.clone();
                  next[axis] = value / degrees;
                  setJointRotation(new Quaternion().setFromEuler(next));
                }}/>)}
              <Action label="Reset joint" disabled={!edits[selected]} onClick={() => {
                const next = { ...edits };
                delete next[selected];
                changePose(next);
              }}/>
              {paired >= 0 && <button className="suite-button" disabled={!edits[selected]} onClick={() =>
                changePose({ ...edits, [paired]: [delta[0], -delta[1], -delta[2], delta[3]] })}>
                {t('Mirror to {joint}', { joint: pose!.joints[paired].name })}
              </button>}
            </>}
            <Action label="Undo pose edit" disabled={!poseHistory.length} onClick={() => changePose(poseHistory.at(-1)!, true)}/>
          </Section>}
        </>}
        {stage === 'prepare' && <>
          <div className="mesh-quick-repair">
            <Action label="Repair for printing" disabled={disabled || compare} primary onClick={() => meshOperation({
              kind: 'auto-repair', detail, materials: meshMaterials && sampleRepairMaterials(meshMaterials),
            })}/>
            {working?.printRepair && <p role="status">{t(working.printRepair === 'local' ? 'Checked the original surfaces for openings and crossings.' :
              'Reconstructed damaged surfaces and checked for openings and crossings.')}</p>}
          </div>
          <Section title="Mesh condition" summary={meshCondition && <span className={!shownStats || shownClosed ? 'mesh-condition' : 'mesh-warning'}
            aria-live="polite">{meshCondition}</span>}>
            {shownStats && <>
              <dl className="mesh-stats">
                <dt>{t('Triangles')}</dt><dd>{number.format(shownStats.triangles)}</dd>
                <dt>{t('Open edges')}</dt><dd>{number.format(shownStats.open)}</dd>
                <dt>{t('Branching edges')}</dt><dd>{number.format(shownStats.branching)}</dd>
              </dl>
              {!compare && working?.patchOverlapsSolid && <p className="mesh-warning" role="status">
                {t('The patch overlaps a separate closed shell.')}
              </p>}
              {shownMesh && <>
                <button type="button" className="suite-button" aria-expanded={!!visibleIssues}
                  aria-controls={visibleIssues ? 'meshtinker-issue-list' : undefined} disabled={!!pending}
                  onClick={() => {
                    if (visibleIssues) {
                      setIssueInspection(undefined);
                      discardRepairPreview();
                    } else perform(shownMesh, { kind: 'issues' });
                  }}>
                  {t(visibleIssues ? 'Close problem inspector' : 'Inspect problems')}
                </button>
                {visibleIssues && <IssueInspector report={visibleIssues} selected={selectedIssue} disabled={!!pending}
                  canRepair={!compare} error={error} select={index => {
                    setSelectedIssue(index);
                    discardRepairPreview();
                  }} orient={() => perform(shownMesh, { kind: 'orient' })}
                  fill={() => perform(shownMesh, { kind: 'fill-opening', issue: selectedIssue })}
                  solidify={{
                    initialThickness: Math.max(.001, Math.round(size * 2.5) / 1000),
                    previewing: repairPreview?.kind === 'solidify',
                    preview: (thickness, join) => perform(shownMesh, { kind: 'solidify', issue: selectedIssue, thickness, join }),
                    apply: () => { if (repairPreview?.kind === 'solidify') commitMesh(repairPreview.result); },
                    cancel: discardRepairPreview,
                  }} intersections={{
                    method: repairPreview?.result.intersectionRepair,
                    detail,
                    changeDetail: value => { setDetail(value); discardRepairPreview(); },
                    preview: () => perform(shownMesh, { kind: 'repair-intersections', detail }),
                    apply: () => { if (repairPreview?.kind === 'repair-intersections') commitMesh(repairPreview.result); },
                    cancel: discardRepairPreview,
                  }}/>}
              </>}
              {shownClosed && shownStats.solids! > 1 && shownMesh && <>
                <button type="button" className="suite-button" aria-expanded={!!visibleSolids}
                  aria-controls={visibleSolids ? 'meshtinker-solid-list' : undefined} disabled={!visibleSolids && !!pending}
                  onClick={() => visibleSolids ? setSolidInspection(undefined) : perform(shownMesh, { kind: 'solids' })}>
                  {t(visibleSolids ? 'Close solid inspector' : 'Inspect solids')}
                </button>
                {!compare && <>
                  <Action label="Merge overlapping solids" onClick={() => perform(shownMesh, { kind: 'merge' })} disabled={disabled}/>
                  {mergeError && <p className="mesh-warning" role="alert">{t(mergeError)}</p>}
                </>}
                {visibleSolids && <div id="meshtinker-solid-list" className="mesh-solid-list" role="group" aria-label={t('Closed solids')}>
                  <p>{t('Select a solid in the list or click it in the preview.')}</p>
                  <button type="button" className="suite-button" aria-pressed={selectedSolid < 0}
                    onClick={() => setSelectedSolid(-1)}>{t('All solids')}</button>
                  <div className="mesh-solid-entries">
                    {visibleSolids.map(({ volume }, index) => <button key={index} type="button" className="suite-button"
                      aria-pressed={selectedSolid === index} onClick={() => setSelectedSolid(index)}>
                      <span>{t('Solid {number}', { number: index + 1 })}</span>
                      <span>{number.format(Number(volume.toPrecision(3)))} mm³</span>
                    </button>)}
                  </div>
                </div>}
              </>}
            </>}
            {!!working && <label className="mesh-check"><input type="checkbox" checked={compare} disabled={pending === 'solidify' || pending === 'repair-intersections'} onChange={event => {
              setCompare(event.target.checked);
              discardRepairPreview();
            }}/>{t('Show source mesh')}</label>}
            {!!meshHistory.length && <Action label="Undo mesh operation" disabled={disabled} onClick={() => undoMesh()}/>}
            {working && <Action label="Reset mesh" disabled={disabled} onClick={() => undoMesh(true)}/>}
          </Section>
          <Section title="Rebuild solid">
            <Range label={shell ? 'Detail (cells across model)' : 'Surface detail'} value={detail} min={24} max={192} onChange={setDetail}/>
            <label className="mesh-check"><input type="checkbox" checked={shell} onChange={event => setShell(event.target.checked)}/>{t('Wrap open surfaces')}</label>
            <p>{t(shell ? 'Wrapping thickens the surface and can leave the interior hollow.' : 'Lower detail can close larger gaps.')}</p>
            <Action label="Rebuild solid" disabled={disabled} primary onClick={() => meshOperation({
              kind: 'repair', detail, shell, materials: meshMaterials && sampleRepairMaterials(meshMaterials),
            })}/>
          </Section>
          <Section title="Simplify">
            <Range label="Target triangles (%)" value={percent} min={5} max={95} onChange={setPercent}/>
            <NumberField label={t('Maximum deviation (mm)')} value={deviation} min={.01} max={10} step={.01}
              onChange={value => { if (value >= .01 && value <= 10) setDeviation(value); }}/>
            <Action label="Simplify" disabled={disabled} onClick={() => meshOperation({ kind: 'simplify', percent, error: deviation })}/>
          </Section>
          <Section title="Subdivide">
            <p>{t('Splits each triangle into four and rounds the surface.')}</p>
            <Range label="Smoothing strength (%)" min={1} max={100} value={subdivision.strength}
              onChange={strength => setSubdivision(previous => ({ ...previous, strength }))}/>
            <Range label="Subdivision crease angle (°)" min={0} max={180} value={subdivision.crease}
              onChange={crease => setSubdivision(previous => ({ ...previous, crease }))}/>
            <label className="mesh-check">
              <input type="checkbox" checked={subdivision.preserveBoundaries}
                onChange={event => {
                  const preserveBoundaries = event.currentTarget.checked;
                  setSubdivision(previous => ({ ...previous, preserveBoundaries }));
                }}/>
              {t('Keep open boundaries fixed')}
            </label>
            <Action label="Subdivide ×4" disabled={disabled} onClick={() => meshOperation({ kind: 'subdivide', settings: subdivision })}/>
            {!compare && working?.smoothingLimited && <p className="mesh-warning" role="status">
              {t('Smoothing was reduced to keep the surface from crossing itself.')}
            </p>}
          </Section>
          <Section title="Surface shading">
            <Range label="Crease angle (°)" value={crease} min={0} max={180} onChange={setCrease}/>
            <p>{t('Smooth shading across edges up to this angle.')}</p>
            <Action label="Recalculate normals" disabled={disabled} onClick={() => meshOperation({ kind: 'normals', crease })}/>
          </Section>
        </>}
        {stage === 'tinker' && <Section title="Brickify">
          <Range label="Detail (studs across model)" {...brickDetailRange} value={brickSettings.studs}
            disabled={!!pending} onChange={studs => setBrickSettings(previous => ({ ...previous, studs }))}/>
          <label className="mesh-field">
            {t('Brick palette')}
            <select value={brickSettings.palette} disabled={!!pending} onChange={event => {
              const palette = event.target.value === 'lego' ? 'lego' : 'model';
              setBrickSettings(previous => ({ ...previous, palette }));
            }}>
              <option value="lego">{t('Common LEGO colors')}</option>
              <option value="model">{t('Model colors (up to 16)')}</option>
            </select>
          </label>
          <label className="mesh-check">
            <input type="checkbox" checked={!!brickSettings.includeSlopes} disabled={!!pending} onChange={event => {
              const includeSlopes = event.target.checked;
              setBrickSettings(previous => ({ ...previous, includeSlopes }));
            }}/>
            {t('Include slopes')}
          </label>
          <label className="mesh-check">
            <input type="checkbox" checked={!!brickSettings.detailedUnderside} disabled={!!pending} onChange={event => {
              const detailedUnderside = event.target.checked;
              setBrickSettings(previous => ({ ...previous, detailedUnderside }));
              setBricks(previous => previous && { ...previous, settings: { ...previous.settings, detailedUnderside } });
            }}/>
            {t('Detailed undersides')}
          </label>
          <Action label="Generate bricks" primary disabled={disabled} onClick={generateBricks}/>
          {bricks && <>
            <p role="status">{t('{count} bricks', { count: number.format(bricks.bricks.length) })}</p>
            {showBricks && brickAssembly && <>
              {brickAssembly.groups > 1 && <p className="mesh-warning">{t('{count} separate brick groups', { count: brickAssembly.groups })}</p>}
              {brickAssembly.blocked > 0 && <p className="mesh-warning">{t('{count} pieces have no clear straight insertion in this sequence.',
                { count: number.format(brickAssembly.blocked) })}</p>}
              {currentStep && assemblyBrick && assemblyStep !== undefined ? <>
                <Range label="Assembly step" min={1} max={brickAssembly.steps.length} value={assemblyStep} onChange={setAssemblyStep}/>
                <p aria-live="polite">{t(assemblyBrick.shape === 'slope' ? '2 × 2 slope' : assemblyBrick.shape === 'inverted' ?
                  '2 × 2 inverted slope' : '{width} × {depth} brick', assemblyBrick)} · {t(currentStep.direction === 'base' ?
                  'Start a group' : currentStep.direction === 'above' ? 'Attach from above' : 'Attach from below')}</p>
                <Action label="Show all bricks" onClick={() => setAssemblyStep(undefined)}/>
              </> : <Action label="Review assembly" onClick={() => setAssemblyStep(1)}/>}
            </>}
            <Action label={showBricks ? 'Show source model' : 'Show brick model'} disabled={!!pending} onClick={() => {
              changeInflation({ ...inflation, volume: 100 });
              setShowBricks(!showBricks);
            }}/>
            <Action label="Remove brick model" disabled={!!pending} onClick={() => setBricks(undefined)}/>
          </>}
        </Section>}
        {stage === 'tinker' && <Section title="Inflate / Deflate">
          {closed ? <>
            <Range label="Target volume (%)" {...inflationVolumeRange} value={inflation.volume}
              disabled={!!pending && pending !== 'inflate'} onChange={volume => changeInflation({ ...inflation, volume })}/>
            <Range label="Stretch resistance" min={0} max={100} value={inflation.stretch}
              disabled={!!pending && pending !== 'inflate'} onChange={stretch => changeInflation({ ...inflation, stretch })}/>
            <Range label="Strain stiffening" min={0} max={100} value={inflation.stiffening}
              disabled={!!pending && pending !== 'inflate'} onChange={stiffening => changeInflation({ ...inflation, stiffening })}/>
            <p>{t('Highly stretched areas resist stretching further.')}</p>
            <Range label="Bending resistance" min={0} max={100} value={inflation.bend}
              disabled={!!pending && pending !== 'inflate'} onChange={bend => changeInflation({ ...inflation, bend })}/>
            <label className="mesh-check">
              <input type="checkbox" checked={inflation.rebuild} disabled={!!pending && pending !== 'inflate'}
                onChange={event => changeInflation({ ...inflation, rebuild: event.target.checked })}/>
              {t('Rebuild simulation mesh')}
            </label>
            <label className="mesh-check"><input type="checkbox" checked={!!inflation.adaptive} disabled={!!pending && pending !== 'inflate'}
              onChange={event => changeInflation({ ...inflation, adaptive: event.target.checked })}/>{t('Subdivide stretched faces')}</label>
            <label className="mesh-check"><input type="checkbox" checked={!!inflation.ground} disabled={!!pending && pending !== 'inflate'}
              onChange={event => changeInflation({ ...inflation, ground: event.target.checked })}/>{t('Keep above ground plane')}</label>
            <p>{inflation.rebuild ? t('Volume is relative to the rebuilt mesh. Small details and texture seams may shift.') :
              t('Try rebuilding if the original mesh barely moves.')}</p>
            {currentInflation?.limited && <p className="mesh-warning" role="status">
              {t('Surface contact limits the preview to {volume}% volume.', { volume: formatVolume(currentInflation.volume) })}
            </p>}
            {currentInflation && !currentInflation.limited && <p>{t('Preview volume {volume}%', { volume: formatVolume(currentInflation.volume) })}</p>}
            <Action label="Apply deformation" primary disabled={!!pending || !currentInflation || Math.abs(currentInflation.volume - 100) < .1}
              onClick={() => {
                if (!inflationPreview) return;
                commitMesh(inflationPreview.result);
                changeInflation({ ...inflation, volume: 100 });
              }}/>
            {inflation.volume !== 100 && <Action label="Reset preview" onClick={() => changeInflation({ ...inflation, volume: 100 })}/>}
          </> : stats && <p className="mesh-warning">{t('Prepare a closed mesh before inflating it.')}</p>}
        </Section>}
        {stage === 'tinker' && <Section title="Melt">
          <label>{t('Melt style')}
            <select value={melt.mode ?? 'plate'} disabled={!data || (!!pending && pending !== 'melt')}
              onChange={event => changeMelt({ ...melt, mode: event.currentTarget.value === 'overhangs' ? 'overhangs' : 'plate' })}>
              <option value="plate">{t('Hot plate')}</option>
              <option value="overhangs">{t('Drooping wax')}</option>
            </select>
          </label>
          {melt.mode === 'overhangs' && <p>{t('Overhangs sag first. Pooling begins above 25% melt.')}</p>}
          <Range label="Melt amount (%)" min={0} max={100} value={melt.amount} disabled={!data || (!!pending && pending !== 'melt')}
            onChange={amount => changeMelt({ ...melt, amount })}/>
          <Range label="Puddle spread (%)" min={0} max={100} value={melt.spread} disabled={!data || (!!pending && pending !== 'melt')}
            onChange={spread => changeMelt({ ...melt, spread })}/>
          <label className="mesh-check"><input type="checkbox" checked={melt.fusePuddle !== false}
            disabled={!data || (!!pending && pending !== 'melt')}
            onChange={event => changeMelt({ ...melt, fusePuddle: event.target.checked })}/>{t('Fuse into a puddle')}</label>
          <Action label="Apply melt" primary disabled={!!pending || !currentMelt}
            onClick={() => {
              if (!currentMelt) return;
              commitMesh(currentMelt);
              resetMelt();
            }}/>
          {melt.amount > 0 && <Action label="Reset preview" onClick={() => changeMelt({ ...melt, amount: 0 })}/>}
        </Section>}
        {stage === 'tinker' && (['papercraft', 'knit'] as const).map(kind => <Section key={kind} title={kind === 'papercraft' ? 'Papercraft' : 'Knit Skin'}>
          {kind === 'papercraft' ?
            <Range label="Panel size (% of model)" min={5} max={25} value={paper.size} disabled={disabled}
              onChange={size => { setPaper({ size }); setStylePreview(undefined); }}/> : <>
              <Range label="Stitch width (% of model)" min={4} max={12} value={knit.size} disabled={disabled}
                onChange={size => { setKnit({ ...knit, size }); setStylePreview(undefined); }}/>
              <Range label="Yarn diameter (% of stitch width)" min={23} max={45} value={knit.thickness} disabled={disabled}
                onChange={thickness => { setKnit({ ...knit, thickness }); setStylePreview(undefined); }}/>
            </>}
          {stylePreview?.kind === kind ? <>
            <Action label={kind === 'papercraft' ? 'Apply papercraft' : 'Apply knit skin'} primary disabled={disabled}
              onClick={() => commitMesh(stylePreview.result)}/>
            <Action label="Reset preview" disabled={disabled} onClick={() => setStylePreview(undefined)}/>
          </> : <Action label={kind === 'papercraft' ? 'Preview papercraft' : 'Preview knit skin'} primary disabled={disabled}
            onClick={() => previewStyle(kind === 'papercraft' ? { kind, settings: paper } : { kind, settings: knit })}/>}
        </Section>)}
        {stage === 'tinker' && !!meshHistory.length && <Action label="Undo mesh operation" disabled={disabled} onClick={() => undoMesh()}/>}
        {stage === 'cut' && <>
          <Section title="Cut plane">
            <Range label="Offset (mm)" value={cutSettings.offset} min={-limit} max={limit} step={.1} onChange={value => changeCut('offset', value)}/>
            <Range label="Tilt (°)" value={cutSettings.tilt} min={0} max={180} onChange={value => changeCut('tilt', value)}/>
            <Range label="Turn (°)" value={cutSettings.yaw} min={-180} max={180} onChange={value => changeCut('yaw', value)}/>
          </Section>
          <Section title="Alignment pin">
            <label className="mesh-check"><input type="checkbox" checked={cutSettings.pin} onChange={event => changeCut('pin', event.target.checked)}/>{t('Add pin and socket')}</label>
            {cutSettings.pin && <>
              <div className="mesh-fields">
                {([
                  ['diameter', 'Diameter (mm)', .6, 100, .1],
                  ['depth', 'Depth (mm)', .5, 100, .1],
                  ['clearance', 'Radial clearance (mm)', 0, 5, .05],
                  ['across', 'Across plane (mm)', -limit, limit, .1],
                  ['up', 'Along plane (mm)', -limit, limit, .1],
                ] as const).map(([key, label, min, max, step]) => <NumberField key={key} label={t(label)} value={cutSettings[key]}
                  min={min} max={max} step={step} onChange={value => { if (value >= min && value <= max) changeCut(key, value); }}/>)}
              </div>
            </>}
          </Section>
          {cut && <Section title="Cut parts">
            <Range label="Part separation (preview only)" value={separation} min={0} max={Math.max(14, limit / 2)} onChange={setSeparation}/>
            {exportSourceMaterials && <p>{t('Cut faces, pins, and sockets use a solid neutral color.')}</p>}
          </Section>}
          <div className="mesh-actions">
            {stats && !closed && <p className="mesh-warning">{t('Rebuild a closed solid in Prepare before cutting.')}</p>}
            <Action label="Preview cut" disabled={disabled || !closed} primary onClick={() => meshOperation({ kind: 'cut', settings: cutSettings })}/>
            {(cut || cutOutdated) && <Action label="Discard cut" disabled={!!pending} onClick={() => {
              setCut(undefined);
              setCutOutdated(false);
              setError('');
            }}/>}
          </div>
        </>}
        {stage === 'export' && <Section title="Export mesh" defaultOpen>
          {bricks && <label className="mesh-check">
            <input type="checkbox" checked={exportBricks} disabled={exporting}
              onChange={event => { setError(''); setExportBricks(event.target.checked); }}/>
            {t('Export brick model')}
          </label>}
          {exportingBricks ? <p>{t('GLB preserves the brick colors. STL dimensions are in millimetres.')}</p> : <>
            <p>{t(exportSourceMaterials ? 'GLB includes model materials and textures. STL dimensions are in millimetres.' :
              'GLB uses a neutral material for this mesh. STL dimensions are in millimetres.')}</p>
            {stats && !closed && <p className="mesh-warning">{t('Rebuild the mesh in Prepare to get a closed solid for printing.')}</p>}
            {closed && stats.solids! > 1 && !cut && <p className="mesh-warning">{t('The mesh has separate solids. Check their fit or spacing in your slicer.')}</p>}
            {cutOutdated && <p className="mesh-warning">{t('The cut settings changed. Preview the cut again to export updated parts.')}</p>}
          </>}
          <Action label="Download GLB" primary disabled={disabled || exporting || (!exportingBricks && cutOutdated)} onClick={() => void download('glb')}/>
          {cut && !exportingBricks ? <>
            <Action label="Download part A (STL)" disabled={disabled || exporting} onClick={() => void download('stl', 0)}/>
            <Action label="Download part B (STL)" disabled={disabled || exporting} onClick={() => void download('stl', 1)}/>
          </> : <Action label="Download STL" disabled={disabled || exporting || (!exportingBricks && cutOutdated)} onClick={() => void download('stl')}/>}
          {exporting && <p role="status">{t('Exporting…')}</p>}
        </Section>}
        {((error && !visibleIssues) || saveError) && <div className="mesh-errors" role="alert">
          {error && !visibleIssues && <p>{t(error)}</p>}{saveError && <p>{t(saveError)}</p>}
        </div>}
      </aside>

      <div className="mesh-preview">
        <Viewport groundY={groundY} pose={pose} source={renderSource} materials={stage === 'tinker' && previewMaterials ? previewMaterials.materials : compare && stage === 'prepare' ? pose?.materials : meshMaterials}
          bricks={displayBricks} assemblyStep={stage === 'tinker' ? assemblyStep : undefined}
          mesh={renderSource || displayCut || displayBricks ? undefined : repairPreview?.result.mesh ??
            (stage === 'tinker' ? stylePreview?.result.mesh ?? meltPreview?.result.mesh ?? inflationProgress?.mesh ?? inflationPreview?.result.mesh : undefined) ?? shownMesh}
          previewPositions={stage === 'tinker' ? inflationProgress?.positions : undefined}
          solids={visibleSolids} selectedSolid={selectedSolid} onSolid={setSelectedSolid}
          issues={repairPreview?.kind === 'repair-intersections' ? undefined : visibleIssues?.issues} selectedIssue={selectedIssue}
          cut={displayCut} settings={stage === 'cut' && !cut ? cutSettings : undefined}
          size={size} separation={separation} selected={stage === 'pose' ? selected : -1} onJoint={setSelected} onPose={commitGizmo}
          title={t('3D preview')} resetLabel={t('Reset view')} wireLabel={t('Wireframe')}
          failedLabel={t('WebGL is unavailable. You can still prepare and export your model.')}/>
        {!pose && <div className="mesh-empty">
          <svg viewBox="0 0 64 64" aria-hidden="true"><path d="m32 5 24 14v26L32 59 8 45V19Zm0 0v54M8 19l48 26M56 19 8 45M8 19l24 14 24-14M8 45l24-12 24 12"/></svg>
          <h2>{t(restoring ? 'Getting your model back…' : 'Start with a 3D model')}</h2>
          {!restoring && <p>{t('Open a file, choose a sample, or create a procedural model.')}</p>}
        </div>}
        {pending && pending !== 'inspect' && <div className={showSteps ? 'mesh-progress mesh-progress-steps' : 'mesh-progress'} role="status">
          {showSteps && <span aria-live="off">{pending === 'inflate'
            ? t('Preview volume {volume}%', { volume: formatVolume(measuredVolume) })
            : stageStatus}
          </span>}
          <progress value={pending === 'inflate' ? volumeProgress : stageProgress} aria-label={t(pending === 'inflate' ? 'Volume preview progress' : pending === 'melt' ? 'Melt preview progress' : progressTitle ?? 'Processing mesh…')}/>
          {showSteps && <>
            <span aria-live="off">{t(workProgress?.label ?? 'Processing mesh…')}{workProgress?.fraction !== undefined && ` · ${Math.round(workProgress.fraction * 100)}%`}</span>
            <progress value={workProgress?.fraction} aria-label={t('Current step progress')}/>
          </>}
          <Action label="Cancel operation" onClick={() => {
            if (pending === 'inflate') changeInflation({ ...inflation, volume: 100 });
            else if (pending === 'melt') changeMelt({ ...melt, amount: 0 });
            else cancelOperation();
          }}/>
        </div>}
      </div>
    </div>
    {importing && <Suspense><ModelSelector t={t} initial={pose?.prepared} initialDirection={new Vector3(1, .7, 1.6).normalize()}
      onClose={() => setImporting(false)} onApply={applySelected}/></Suspense>}
  </>;
}
