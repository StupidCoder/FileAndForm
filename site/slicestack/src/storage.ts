import { defaultSmoothing, validModelRecipe, type ModelRecipe, type ModelSelection } from '../../shared/model-selection';
import type { GeometrySmoothing } from '../../shared/model-preview';
import { validSheetSettings, type SheetSettings } from './geometry/sheetSettings';
import { validMarkingSettings, type MarkingSettings } from './geometry/markingSettings';
import { DEFAULT_SLICE_SETUP, validSliceSetup, type SliceSetup } from './geometry/types';

export interface SlicePose {
  animationIndex: number;
  animationTime: number;
}

export interface SlicesDocument {
  version: 1;
  source?: ModelFile;
  selection?: ModelRecipe;
  materialFiles?: ModelFile[];
  smoothing?: GeometrySmoothing;
  pose: SlicePose;
  viewQuaternion: [number, number, number, number];
  setup?: SliceSetup;
  omittedPieceIds?: string[];
  markingSettings?: MarkingSettings;
  sheetSettings?: SheetSettings;
}

type ModelFile = { name: string; data: Blob };
const isModelFile = (file: ModelFile | undefined) => !!file && typeof file.name === 'string' && file.data instanceof Blob;

const restoreFile = ({ name, data }: ModelFile) => data instanceof File && data.name === name ? data :
  new File([data], name, { type: data.type });

export function selectionFromDocument(document: SlicesDocument): ModelSelection {
  const { source, materialFiles, pose, viewQuaternion, smoothing } = document;
  return {
    recipe: document.selection ?? {
      source: { kind: 'file', name: source!.name }, pose: { index: pose.animationIndex, seconds: pose.animationTime },
      smoothing: smoothing ?? defaultSmoothing, orientation: viewQuaternion,
    },
    files: source ? { file: restoreFile(source), materialFiles: materialFiles?.map(restoreFile) } : undefined,
  };
}

const CURRENT = 'current';
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fileandform-slicestack', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('projects');
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close other SliceStack tabs and try again.'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = undefined; };
        resolve(db);
      };
    }).catch((error) => { database = undefined; throw error; });
  }
  return database;
}

export async function saveSlicesDocument(document: SlicesDocument): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('projects', 'readwrite');
    transaction.objectStore('projects').put(document, CURRENT);
    // Resolve on commit, not request success: quota failures can abort later.
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Browser storage could not save this model.'));
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function readSlicesDocument(): Promise<SlicesDocument | undefined> {
  const db = await openDatabase();
  const result = await new Promise<unknown>((resolve, reject) => {
    const request = db.transaction('projects').objectStore('projects').get(CURRENT);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (result === undefined) return undefined;
  const doc = result as SlicesDocument;
  if (doc?.version !== 1 || (doc.selection !== undefined && !validModelRecipe(doc.selection))
    || ((!doc.selection || doc.selection.source.kind === 'file') && !isModelFile(doc.source))
    || (doc.materialFiles !== undefined && (!Array.isArray(doc.materialFiles) || !doc.materialFiles.every(isModelFile)))
    || !Number.isInteger(doc.pose?.animationIndex) || doc.pose.animationIndex < -1
    || !Number.isFinite(doc.pose.animationTime) || doc.pose.animationTime < 0
    || !Array.isArray(doc.viewQuaternion) || doc.viewQuaternion.length !== 4
    || !doc.viewQuaternion.every(Number.isFinite) || Math.hypot(...doc.viewQuaternion) < 0.001) {
    throw new Error('This saved SliceStack project cannot be read. Please choose the model file again.');
  }
  if (doc.smoothing !== undefined && (!doc.smoothing || typeof doc.smoothing.enabled !== 'boolean'
    || ![2, 4, 8].includes(doc.smoothing.segments) || !Number.isFinite(doc.smoothing.strength)
    || doc.smoothing.strength < 0 || doc.smoothing.strength > 1)) {
    throw new Error('The saved smoothing settings are invalid. Please choose the model file again.');
  }
  if (doc.setup !== undefined && !validSliceSetup(doc.setup)) {
    throw new Error('The saved physical model settings are invalid. Please choose the model file again.');
  }
  if (doc.sheetSettings !== undefined && !validSheetSettings(doc.sheetSettings)) throw new Error('The saved sheet settings are invalid.');
  if (doc.markingSettings !== undefined && !validMarkingSettings(doc.markingSettings)) throw new Error('The saved marking settings are invalid.');
  if (doc.omittedPieceIds !== undefined && (!Array.isArray(doc.omittedPieceIds)
    || doc.omittedPieceIds.length > 10000 || !doc.omittedPieceIds.every(id => typeof id === 'string' && /^\d+\.\d+$/.test(id)))) {
    throw new Error('The saved piece omissions are invalid. Please choose the model file again.');
  }
  return { ...doc, setup: doc.setup ?? { ...DEFAULT_SLICE_SETUP, rotationDeg: [0, 0, 0] } };
}
