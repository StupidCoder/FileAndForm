import { parseInlayProject, type FitProfile, type InlayProject } from './model';

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('file-and-form-inlayfit', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function restoreInlay(): Promise<{ project?: InlayProject; profiles: FitProfile[] }> {
  const db = await openDb();
  try {
    const values = await new Promise<{ project?: InlayProject; profiles?: FitProfile[] } | undefined>((resolve, reject) => {
      const request = db.transaction('workspace').objectStore('workspace').get('current');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    let project: InlayProject | undefined;
    try { if (values?.project) project = parseInlayProject(JSON.stringify(values.project)); }
    catch { /* Leave an invalid working copy outside the editor. */ }
    return { project, profiles: Array.isArray(values?.profiles) ? values.profiles : [] };
  } finally { db.close(); }
}

export async function saveInlay(project: InlayProject, profiles: FitProfile[]) {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('workspace', 'readwrite');
      transaction.objectStore('workspace').put({ project, profiles }, 'current');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
