import { setSheetSettings } from './store';
import { DEFAULT_SHEETS } from './geometry/sheetSettings';
import { setMarkingSettings } from './store';
import { setOmittedPieces } from './store';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importSlicesModel, initializeSlices, setSlicesPose, setSliceSetup, useSlicesStore } from './store';
import * as storage from './storage';
import { animatedModelFile } from '../../shared/__tests__/fixtures/animated-model';

beforeEach(() => {
  vi.restoreAllMocks();
  useSlicesStore.getState().model?.dispose();
  useSlicesStore.setState({ initialized: false, busy: false, saveStatus: 'saved', model: undefined, asset: undefined, document: undefined, error: undefined }, true);
});

describe('Slices workspace lifecycle', () => {
  it('restores the original file and selected animated pose in a fresh workspace', async () => {
    const file = animatedModelFile();
    await storage.saveSlicesDocument({ version: 1, source: { name: file.name, data: file }, pose: { animationIndex: 0, animationTime: 0.75 }, viewQuaternion: [0, 0, 0, 1] });
    const first = initializeSlices();
    expect(initializeSlices()).toBe(first);
    await first;
    expect(useSlicesStore.getState().asset!.geometry.boundingBox!.max.x).toBeCloseTo(1.25);
    useSlicesStore.getState().model!.dispose();
    useSlicesStore.setState({ initialized: false, model: undefined, asset: undefined, document: undefined });
    await initializeSlices();
    expect(useSlicesStore.getState().document?.pose.animationTime).toBe(0.75);
    expect(useSlicesStore.getState().asset!.geometry.boundingBox!.max.x).toBeCloseTo(1.25);
  });

  it('keeps the current model after a failed replacement', async () => {
    await importSlicesModel(animatedModelFile());
    const previous = useSlicesStore.getState().model;
    await importSlicesModel(new File([''], 'empty.glb'));
    expect(useSlicesStore.getState().model).toBe(previous);
    expect(useSlicesStore.getState().busy).toBe(false);
    expect(useSlicesStore.getState().error).toContain('valid GLB');
  });

  it('keeps imports usable when browser storage fails', async () => {
    vi.spyOn(storage, 'saveSlicesDocument').mockRejectedValue(new Error('Quota exceeded'));
    await importSlicesModel(animatedModelFile());
    expect(useSlicesStore.getState().asset).toBeDefined();
    expect(useSlicesStore.getState().saveStatus).toBe('unavailable');
    setSlicesPose({ animationIndex: 0, animationTime: 1 });
    expect(useSlicesStore.getState().asset!.geometry.boundingBox!.max.x).toBeCloseTo(1.5);
    await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('unavailable'));
  });


});


it('keeps physical setup through pose edits and bounds offsets to the measured thickness', async () => {
  await importSlicesModel(animatedModelFile());
  setSliceSetup({ sizeMm: 200, samplingOffsetMm: 1 });
  setSliceSetup({ thicknessMm: 1 });
  expect(useSlicesStore.getState().document?.setup?.samplingOffsetMm).toBe(0.5);
  setSlicesPose({ animationIndex: 0, animationTime: 1 });
  expect(useSlicesStore.getState().document?.setup?.sizeMm).toBe(200);
  setSliceSetup({ thicknessMm: NaN });
  expect(useSlicesStore.getState().document?.setup?.thicknessMm).toBe(1);
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
});

it('updates repair-only settings, persists them and rejects invalid tolerances', async () => {
  await importSlicesModel(animatedModelFile());
  setSliceSetup({ repairMode: 'automatic', repairGapMm: 1 });
  expect(useSlicesStore.getState().document?.setup?.repairMode).toBe('automatic');
  setSliceSetup({ repairGapMm: -1 });
  expect(useSlicesStore.getState().document?.setup?.repairGapMm).toBe(1);
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
  expect((await storage.readSlicesDocument())?.setup?.repairGapMm).toBe(1);
  setSliceSetup({ repairMode: 'strict' });
  expect(useSlicesStore.getState().document?.setup?.repairMode).toBe('strict');
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
});

it('saves omissions and clears them when piece identity changes', async () => {
  await importSlicesModel(animatedModelFile());
  setOmittedPieces(['18.1', '18.8']);
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
  expect((await storage.readSlicesDocument())?.omittedPieceIds).toEqual(['18.1', '18.8']);
  setSliceSetup({ sizeMm: 200 });
  expect(useSlicesStore.getState().document?.omittedPieceIds).toEqual([]);
  setOmittedPieces(['1.1']);
  setSlicesPose({ animationIndex: 0, animationTime: 1 });
  expect(useSlicesStore.getState().document?.omittedPieceIds).toEqual([]);
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
});

it('persists marking settings without changing slice setup or omissions', async () => {
  await importSlicesModel(animatedModelFile());
  const setup = useSlicesStore.getState().document!.setup;
  setOmittedPieces(['18.1']);
  setMarkingSettings({ clearanceMm: 0.7, labelHeightMm: 3 });
  setMarkingSettings({ clearanceMm: 0, labelHeightMm: 3 });
  expect(useSlicesStore.getState().document?.setup).toBe(setup);
  expect(useSlicesStore.getState().document?.omittedPieceIds).toEqual(['18.1']);
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
  expect((await storage.readSlicesDocument())?.markingSettings).toEqual({ clearanceMm: 0.7, labelHeightMm: 3 });
});

it('persists sheet settings independently of slice geometry', async () => {
  await importSlicesModel(animatedModelFile());
  const setup=useSlicesStore.getState().document!.setup;
  setOmittedPieces(['18.1']);
  setSheetSettings({...DEFAULT_SHEETS,widthMm:400,kerfMm:0.15});
  setSheetSettings({...DEFAULT_SHEETS,widthMm:NaN});
  await vi.waitFor(() => expect(useSlicesStore.getState().saveStatus).toBe('saved'));
  expect((await storage.readSlicesDocument())?.sheetSettings?.kerfMm).toBe(0.15);
  expect(useSlicesStore.getState().document!.setup).toBe(setup);
  expect(useSlicesStore.getState().document!.omittedPieceIds).toEqual(['18.1']);
});
