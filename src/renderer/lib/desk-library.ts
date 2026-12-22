export interface DeskSource {
  id: string;
  name: string;
  pdf?: Blob;
  pages: string[];
}

export interface DeskEvidence {
  sourceId: string;
  name: string;
  kind: 'original' | 'report';
  page: number | null;
  excerpt: string;
}

export interface DeskClaim {
  text: string;
  sources: DeskEvidence[];
}

export interface DeskTurn {
  question: string;
  claims: DeskClaim[];
  overview?: boolean;
}

export interface DeskDocument extends DeskSource {
  pdf: Blob;
  added: number;
  reports: DeskSource[];
  turns: DeskTurn[];
}

type LibraryEntry = Pick<DeskDocument, 'id' | 'name' | 'added'>;
let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('offline-pdf-desk', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('documents', { keyPath: 'id' });
        request.result.createObjectStore('library', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
  }
  return opening;
}

async function read<T>(store: string, get: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = get(db.transaction(store, 'readonly').objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listDocuments(): Promise<LibraryEntry[]> {
  const records = await read<LibraryEntry[]>('library', (store) => store.getAll());
  return records.sort((left, right) => right.added - left.added);
}

export function getDocument(id: string): Promise<DeskDocument | undefined> {
  return read('documents', (store) => store.get(id));
}

export async function saveDocument(document: DeskDocument): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['documents', 'library'], 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not save changes to the local library.'));
    const { id, name, added } = document;
    transaction.objectStore('documents').put(document);
    transaction.objectStore('library').put({ id, name, added });
  });
}

export async function sourceId(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
