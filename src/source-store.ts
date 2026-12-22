const database = 'paperneuron.sources';

function transact<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(database, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('pages');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('pages', mode);
        const operation = request(tx.objectStore('pages'));
        tx.oncomplete = () => {
          db.close();
          resolve(operation.result);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('本地原文存储失败。'));
        };
      } catch (issue) {
        db.close();
        reject(issue);
      }
    };
  });
}

export async function readSource(id: string) {
  const pages: unknown = await transact('readonly', store => store.get(id));
  if (!Array.isArray(pages) || !pages.length || !pages.every((page): page is string => typeof page === 'string')) {
    throw new Error('本机没有这份原文，请重新关联 PDF。');
  }
  return pages;
}

export async function writeSource(pages: string[]) {
  const id = crypto.randomUUID();
  await transact('readwrite', store => store.add(pages, id));
  return id;
}

export const hasSource = async (id: string) => (await transact('readonly', store => store.count(id))) > 0;

export function onSourceRemoved(id: string, removed: () => void) {
  const channel = new BroadcastChannel(database);
  channel.onmessage = event => {
    if (event.data === null || event.data === id) removed();
  };
  return () => channel.close();
}

function notifyRemoval(id: string | null) {
  const channel = new BroadcastChannel(database);
  channel.postMessage(id);
  channel.close();
}

export async function forgetSource(id: string) {
  await transact('readwrite', store => store.delete(id));
  notifyRemoval(id);
}

export async function purgeSources() {
  await transact('readwrite', store => store.clear());
  notifyRemoval(null);
}
