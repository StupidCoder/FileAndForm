import { validSheetSettings, type SheetSettings } from './geometry/sheetSettings';
import { validMarkingSettings, type MarkingSettings } from './geometry/markingSettings';
import { create } from 'zustand';
import { smoothModel } from '../../shared/model-smoothing';
import type { ModelAsset, PosedModel } from '../../shared/posed-model';
import { defaultPose, defaultSmoothing, loadModelSelection, type PreparedModel } from '../../shared/model-selection';
import { readSlicesDocument, saveSlicesDocument, selectionFromDocument, type SlicePose, type SlicesDocument } from './storage';
import { DEFAULT_MIN_FEATURE_MM, DEFAULT_SLICE_SETUP, validSliceSetup, type SliceSetup, type LayerRepair } from './geometry/types';

interface SlicesState {
  document?: SlicesDocument;
  model?: PosedModel;
  asset?: ModelAsset;
  initialized: boolean;
  busy: boolean;
  error?: string;
  saveStatus: 'saved' | 'saving' | 'unavailable';
}

export const useSlicesStore = create<SlicesState>(() => ({ initialized: false, busy: false, saveStatus: 'saved' }));
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
let operation = 0;
let saveRevision = 0;
let initializing: Promise<void> | undefined;
let pendingSave: Promise<void> | undefined;

function persist(document: SlicesDocument) {
  const revision = ++saveRevision;
  useSlicesStore.setState({ saveStatus: 'saving' });
  pendingSave = saveSlicesDocument(document).then(() => {
    if (revision === saveRevision) useSlicesStore.setState({ saveStatus: 'saved' });
  }).catch(() => {
    if (revision === saveRevision) useSlicesStore.setState({ saveStatus: 'unavailable' });
  });
  return pendingSave;
}

export async function finishSavingSlices() {
  let saving: Promise<void> | undefined;
  do {
    saving = pendingSave;
    await saving;
  } while (saving !== pendingSave);
  return useSlicesStore.getState().saveStatus !== 'unavailable';
}

function sample(model: PosedModel, pose: SlicePose, smoothing: SlicesDocument['smoothing']): ModelAsset {
  const asset = model.sample(pose.animationIndex, pose.animationTime);
  return smoothing?.enabled ? smoothModel(asset, smoothing.segments, smoothing.strength) : asset;
}

async function install(document: SlicesDocument, token: number, prepared?: PreparedModel): Promise<void> {
  const { model, asset } = prepared ?? await loadModelSelection(selectionFromDocument(document));
  if (token !== operation) { model.dispose(); return; }
  const clip = model.animations[document.pose.animationIndex];
  const pose = {
    animationIndex: clip ? document.pose.animationIndex : -1,
    animationTime: clip ? Math.min(document.pose.animationTime, clip.duration) : 0,
  };
  const previous = useSlicesStore.getState().model;
  const setup = document.setup ?? DEFAULT_SLICE_SETUP;
  // Legacy omissions are tied to the unfiltered piece IDs.
  const minimumFeatureMm = setup.minimumFeatureMm ?? (document.omittedPieceIds?.length ? 0 : DEFAULT_MIN_FEATURE_MM);
  const next = { ...document, pose, setup: { ...setup, minimumFeatureMm, repairMode: setup.repairMode ?? 'assisted' as const } };
  useSlicesStore.setState({ model, asset, document: next, initialized: true, busy: false, error: undefined });
  previous?.dispose();
  await persist(next);
}

/** Restore one local working copy. Concurrent mounts share the same operation. */
export function initializeSlices(): Promise<void> {
  if (initializing) return initializing;
  if (useSlicesStore.getState().initialized) return Promise.resolve();
  const token = ++operation;
  useSlicesStore.setState({ busy: true, error: undefined });
  initializing = (async () => {
    try {
      const document = await readSlicesDocument();
      if (token !== operation) return;
      if (document) await install(document, token);
      else useSlicesStore.setState({ initialized: true, busy: false });
    } catch (error) {
      if (token === operation) useSlicesStore.setState({ initialized: true, busy: false, error: message(error) });
    } finally { initializing = undefined; }
  })();
  return initializing;
}

export function applySelectedModel(prepared: PreparedModel, previous?: SlicesDocument) {
  const { recipe, files } = prepared;
  const previousSelection = previous && selectionFromDocument(previous);
  const priorSource = previousSelection?.recipe.source;
  const sameSource = priorSource?.kind === 'procedural' && recipe.source.kind === 'procedural'
    ? priorSource.id === recipe.source.id
    : !!priorSource && JSON.stringify(priorSource) === JSON.stringify(recipe.source) && previousSelection?.files?.file === files?.file;
  const sameFiles = files?.file === previousSelection?.files?.file &&
    (files?.materialFiles ?? []).length === (previousSelection?.files?.materialFiles ?? []).length &&
    (files?.materialFiles ?? []).every((file, index) => file === previousSelection?.files?.materialFiles?.[index]);
  const sameGeometry = previousSelection && sameFiles &&
    JSON.stringify(recipe.source) === JSON.stringify(previousSelection.recipe.source) &&
    JSON.stringify(recipe.pose) === JSON.stringify(previousSelection.recipe.pose) &&
    ((!recipe.smoothing.enabled && !previousSelection.recipe.smoothing.enabled) ||
      JSON.stringify(recipe.smoothing) === JSON.stringify(previousSelection.recipe.smoothing));
  return install({
    ...previous, version: 1, selection: recipe,
    source: files && { name: files.file.name, data: files.file },
    materialFiles: files?.materialFiles?.map(file => ({ name: file.name, data: file })),
    pose: { animationIndex: recipe.pose.index, animationTime: recipe.pose.seconds },
    viewQuaternion: recipe.orientation,
    setup: sameSource && previous?.setup ? (sameGeometry ? previous.setup : { ...previous.setup, layerRepairs: undefined }) : {
      ...DEFAULT_SLICE_SETUP,
      thicknessMm: previous?.setup?.thicknessMm ?? DEFAULT_SLICE_SETUP.thicknessMm,
      minimumFeatureMm: previous?.setup?.minimumFeatureMm ?? DEFAULT_MIN_FEATURE_MM,
    },
    smoothing: recipe.smoothing,
    omittedPieceIds: sameGeometry ? previous?.omittedPieceIds : undefined,
  }, ++operation, prepared);
}

export async function importSlicesModel(file: File, materialFiles: File[] = []) {
  const token = ++operation;
  useSlicesStore.setState({ busy: true, error: undefined });
  try {
    const prepared = await loadModelSelection({
      files: { file, materialFiles },
      recipe: { source: { kind: 'file', name: file.name }, pose: defaultPose, orientation: [0, 0, 0, 1], smoothing: defaultSmoothing },
    });
    if (token !== operation) { prepared.model.dispose(); return; }
    await applySelectedModel(prepared);
  } catch (error) {
    if (token === operation) useSlicesStore.setState({ busy: false, error: message(error) });
  }
}

export function setSlicesPose(pose: SlicePose) {
  const { model, document, busy } = useSlicesStore.getState();
  if (!model || !document || busy) return;
  const clip = model.animations[pose.animationIndex];
  const normalized = {
    animationIndex: clip ? pose.animationIndex : -1,
    animationTime: clip && Number.isFinite(pose.animationTime) ? Math.max(0, Math.min(pose.animationTime, clip.duration)) : 0,
  };
  if (normalized.animationIndex === document.pose.animationIndex && normalized.animationTime === document.pose.animationTime) return;
  const selection = document.selection && {
    ...document.selection, pose: { index: normalized.animationIndex, seconds: normalized.animationTime },
  };
  const next = { ...document, selection, pose: normalized, omittedPieceIds: [],
    setup: document.setup && { ...document.setup, layerRepairs: undefined } };
  try {
    const asset = sample(model, normalized, document.smoothing);
    useSlicesStore.setState({ document: next, asset, error: undefined });
    void persist(next);
  } catch (error) {
    useSlicesStore.setState({ error: message(error) });
  }
}

export function setSliceSetup(patch: Partial<SliceSetup>) {
  const { document, busy } = useSlicesStore.getState();
  if (!document || busy) return;
  const setup = { ...(document.setup ?? DEFAULT_SLICE_SETUP), ...patch };
  setup.samplingOffsetMm = Math.max(-setup.thicknessMm / 2, Math.min(setup.thicknessMm / 2, setup.samplingOffsetMm));
  if (!validSliceSetup(setup)) return;
  const previous = document.setup;
  const sameSections = previous && previous.sizeMm === setup.sizeMm && previous.thicknessMm === setup.thicknessMm
    && previous.samplingOffsetMm === setup.samplingOffsetMm
    && previous.repairMode === setup.repairMode && previous.repairGapMm === setup.repairGapMm
    && previous.rotationDeg.every((angle, i) => angle === setup.rotationDeg[i]);
  const sameWidth = previous?.minimumFeatureMm === setup.minimumFeatureMm;
  if (sameSections && sameWidth && previous.layerRepairs === setup.layerRepairs) return;
  if (!sameSections && patch.layerRepairs === undefined) setup.layerRepairs = undefined;
  const next = { ...document, setup, omittedPieceIds: sameSections && sameWidth ? document.omittedPieceIds : [] };
  useSlicesStore.setState({ document: next });
  void persist(next);
}

export function setLayerRepair(index: number, action?: LayerRepair) {
  const { document } = useSlicesStore.getState();
  const layerRepairs = { ...document?.setup?.layerRepairs };
  if (action === undefined) delete layerRepairs[index];
  else layerRepairs[index] = action;
  setSliceSetup({ layerRepairs });
}

export function setOmittedPieces(ids: string[]) {
  const { document, busy } = useSlicesStore.getState();
  if (!document || busy) return;
  const next = { ...document, omittedPieceIds: [...new Set(ids)] };
  useSlicesStore.setState({ document: next });
  void persist(next);
}

export function setMarkingSettings(settings: MarkingSettings) {
  const { document, busy } = useSlicesStore.getState();
  if (!document || busy || !validMarkingSettings(settings)) return;
  const next = { ...document, markingSettings: settings };
  useSlicesStore.setState({ document: next });
  void persist(next);
}

export function setSheetSettings(settings: SheetSettings) {
  const { document, busy } = useSlicesStore.getState();
  if (!document || busy || !validSheetSettings(settings)) return;
  const next = { ...document, sheetSettings: settings };
  useSlicesStore.setState({ document: next });
  void persist(next);
}
