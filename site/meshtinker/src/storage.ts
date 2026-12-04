import type { ModelSelection } from '../../shared/model-selection';
import type { CutSettings, MeshData } from './mesh';
import type { Result } from './operations';
import type { PoseEdits } from './pose';
import type { BrickLayout } from './brickify';

export type WorkingMesh = Extract<Result, { kind: 'mesh' }>;
export type CutMesh = Extract<Result, { kind: 'cut' }>;

export interface Project {
  selection: ModelSelection;
  edits: PoseEdits;
  size: number;
  working?: WorkingMesh;
  cut?: CutMesh;
  cutSettings?: CutSettings;
  cutOutdated?: boolean;
  bricks?: BrickLayout;
}

let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('fileandform-meshtinker', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
  }).catch(issue => { database = undefined; throw issue; });
  return database;
}

export async function restoreProject(): Promise<Project | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects');
    const request = tx.objectStore('projects').get('current');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveProject(project: Project) {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    tx.objectStore('projects').put(project, 'current');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export type ExportPart = { mesh: MeshData; name: string };
