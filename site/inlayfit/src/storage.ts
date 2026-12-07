import { validateInlayProject, type FitProfile, type InlayProject } from './model';

let database: Promise<IDBDatabase> | undefined;

function openDb() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('file-and-form-inlayfit', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
  return database;
}

export async function restoreInlay(key = 'current', session?: string): Promise<{ project?: InlayProject; profiles: FitProfile[]; projectInvalid: boolean }> {
  const db = await openDb();
  const values = await new Promise<{ project?: InlayProject; profiles?: FitProfile[]; session?: string } | undefined>((resolve, reject) => {
    const request = db.transaction('workspace').objectStore('workspace').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (session !== values?.session) return {project:undefined,profiles:[],projectInvalid:false};
  let project: InlayProject | undefined;
  try { if (values?.project) project = validateInlayProject(values.project); }
  catch { /* Keep the previous copy in storage until there are new edits. */ }
  return { project, profiles: Array.isArray(values?.profiles) ? values.profiles : [], projectInvalid: !!values?.project && !project };
}

export async function saveInlay(project: InlayProject, profiles: FitProfile[], key = 'current', session?:string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('workspace', 'readwrite');
    transaction.objectStore('workspace').put({ project, profiles, session }, key);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}
