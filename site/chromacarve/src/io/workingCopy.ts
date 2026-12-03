import { decodeBitmap } from '../../../shared/bitmap-import';
import type { ModelFiles } from '../../../shared/model-recipe';
import { getImageAsset, getModelInput, restorePreparedModel, setImageAsset } from '../assets/assetStore';
import type { Project } from '../state/store';

type Asset = { kind: 'model'; files: ModelFiles } | { kind: 'image'; file: File };
type WorkingCopy = { project: Project; assetKeys: Record<string, string> };

const CURRENT = 'current';
const STORE = 'workspace';
const assetVersions = new WeakMap<object, string>();
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('fileandform-chromacarve', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
  }).catch(error => { database = undefined; throw error; });
  return database;
}

function read<T>(store: IDBObjectStore, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const modelKey = (ref: string) => `model:${ref}`;
const imageKey = (ref: string) => `image:${ref}`;

function sources(project: Project) {
  const entries = new Map<string, { version: string; asset: Asset } | undefined>();
  const register = (ref: string, input: object, asset: Asset) => {
    const version = assetVersions.get(input) ?? crypto.randomUUID();
    assetVersions.set(input, version);
    entries.set(ref, { version, asset });
  };
  for (const { model } of [project.foreground, project.background]) {
    if (!model.assetRef || model.selection && model.selection.source.kind !== 'file') continue;
    const key = modelKey(model.assetRef);
    const input = getModelInput(model.assetRef);
    if (input?.file) register(key, input, { kind: 'model', files: { file: input.file, materialFiles: input.materialFiles } });
    else entries.set(key, undefined);
  }
  const imageRef = project.background.image.assetRef;
  if (imageRef) {
    const input = getImageAsset(imageRef);
    if (input) register(imageKey(imageRef), input, { kind: 'image', file: input.file });
    else entries.set(imageKey(imageRef), undefined);
  }
  return entries;
}

export async function saveWorkingCopy(project: Project): Promise<void> {
  const entries = sources(project);
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const request = store.get(CURRENT);
    request.onsuccess = () => {
      const previous = (request.result as WorkingCopy | undefined)?.assetKeys ?? {};
      const assetKeys: Record<string, string> = {};
      for (const [ref, entry] of entries) {
        const key = entry?.version ?? previous[ref];
        if (!key) continue;
        // Settings edits only write metadata. Replace large files when the source changes.
        if (entry && key !== previous[ref]) store.put(entry.asset, key);
        assetKeys[ref] = key;
      }
      const kept = new Set(Object.values(assetKeys));
      for (const key of Object.values(previous)) if (!kept.has(key)) store.delete(key);
      store.put({ project, assetKeys } satisfies WorkingCopy, CURRENT);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function restoreWorkingCopy(): Promise<{ project: Project; assetFailed: boolean } | undefined> {
  const db = await openDatabase();
  const store = db.transaction(STORE).objectStore(STORE);
  const saved = await new Promise<{ copy: WorkingCopy; assets: Map<string, Asset | undefined> } | undefined>((resolve, reject) => {
    const request = store.get(CURRENT);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const copy = request.result as WorkingCopy | undefined;
      if (!copy) { resolve(undefined); return; }
      // Queue asset reads within the transaction before yielding to the browser.
      const reads = Object.entries(copy.assetKeys).map(async ([ref, key]) => [ref, await read<Asset>(store, key)] as const);
      void Promise.all(reads).then(entries => resolve({ copy, assets: new Map(entries) }), reject);
    };
  });
  if (!saved) return undefined;
  const { copy: { project, assetKeys }, assets } = saved;

  const restored = await Promise.allSettled([
    ...[project.foreground.model, project.background.model].map(async model => {
      const ref = model.assetRef;
      const key = ref && modelKey(ref);
      const asset = key ? assets.get(key) : undefined;
      await restorePreparedModel(model, asset?.kind === 'model' ? asset.files : undefined);
      if (ref && key && asset?.kind === 'model') {
        const input = getModelInput(ref);
        if (input) assetVersions.set(input, assetKeys[key]);
      }
    }),
    (async () => {
      const ref = project.background.image.assetRef;
      if (!ref) return;
      const key = imageKey(ref);
      const asset = assets.get(key);
      if (asset?.kind !== 'image') return;
      const url = URL.createObjectURL(asset.file);
      try {
        setImageAsset(ref, await decodeBitmap(url), asset.file);
        assetVersions.set(getImageAsset(ref)!, assetKeys[key]);
      } finally { URL.revokeObjectURL(url); }
    })(),
  ]);
  return { project, assetFailed: restored.some(result => result.status === 'rejected') };
}
