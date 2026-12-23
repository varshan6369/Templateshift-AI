import type { SessionProject } from '../types/workspace';

export interface SavedProjectSummary {
  id: string;
  name: string;
  topicTitle: string;
  templateFileName: string;
  sectionCount: number;
  doneCount: number;
  updatedAt: string;
}

interface StoredLibraryRecord extends SavedProjectSummary {
  project: SessionProject;
}

const DB_NAME = 'templateshift_local_library_v1';
const DB_VERSION = 1;
const STORE_NAME = 'projects';

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Local project storage (IndexedDB) is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local project library.'));
  });
}

function summarizeRecord(rec: StoredLibraryRecord): SavedProjectSummary {
  return {
    id: rec.id,
    name: rec.name,
    topicTitle: rec.topicTitle,
    templateFileName: rec.templateFileName,
    sectionCount: rec.sectionCount,
    doneCount: rec.doneCount,
    updatedAt: rec.updatedAt,
  };
}

export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  try {
    const db = await openLibraryDb();
    return await new Promise<SavedProjectSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredLibraryRecord[] | undefined) ?? [];
        items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        resolve(items.map(summarizeRecord));
      };
      req.onerror = () => reject(req.error ?? new Error('Could not read saved projects.'));
    });
  } catch {
    return [];
  }
}

export async function saveProjectToLibrary(
  name: string,
  project: SessionProject,
  existingId?: string
): Promise<SavedProjectSummary> {
  const db = await openLibraryDb();
  const id = existingId || `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const cleanName = name.trim() || project.topic.title.trim() || project.template?.fileName || 'Untitled Project';
  const sections = project.template?.sections ?? [];
  const rec: StoredLibraryRecord = {
    id,
    name: cleanName.slice(0, 120),
    topicTitle: project.topic.title || 'Untitled Study',
    templateFileName: project.template?.fileName || 'No template',
    sectionCount: sections.length,
    doneCount: sections.filter((s) => s.status === 'done' || s.status === 'skipped').length,
    updatedAt: new Date().toISOString(),
    project: {
      ...project,
      savedAt: new Date().toISOString(),
    },
  };

  return new Promise<SavedProjectSummary>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(rec);
    req.onsuccess = () => resolve(summarizeRecord(rec));
    req.onerror = () => reject(req.error ?? new Error('Failed to save project locally.'));
  });
}

export async function loadProjectFromLibrary(id: string): Promise<SessionProject | null> {
  const db = await openLibraryDb();
  return new Promise<SessionProject | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      const rec = req.result as StoredLibraryRecord | undefined;
      resolve(rec?.project ?? null);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to load project from library.'));
  });
}

export async function deleteProjectFromLibrary(id: string): Promise<void> {
  const db = await openLibraryDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Failed to delete project from library.'));
  });
}

export async function duplicateProjectInLibrary(id: string): Promise<SavedProjectSummary | null> {
  const db = await openLibraryDb();
  const original = await new Promise<StoredLibraryRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as StoredLibraryRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read project for duplication.'));
  });
  if (!original) return null;
  return saveProjectToLibrary(`${original.name} (Copy)`, original.project);
}
