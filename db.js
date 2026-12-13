// A tiny IndexedDB wrapper. Everything lives on your phone, nothing is uploaded.

const DB_NAME = 'comfort-zone-passport';
const DB_VERSION = 1;
const STORES = {
  stamps: { keyPath: 'id', indexes: ['date'] },
  photos: { keyPath: 'id' },
  checkins: { keyPath: 'date' },
  reflections: { keyPath: 'month' },
  kv: { keyPath: 'key' },
};

let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, cfg] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const s = db.createObjectStore(name, { keyPath: cfg.keyPath });
          (cfg.indexes || []).forEach((i) => s.createIndex(i, i));
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // If iOS closes the connection, reopen next time.
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let result;
    Promise.resolve(fn(t.objectStore(store))).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  get: (store, key) => tx(store, 'readonly', (s) => wrap(s.get(key))),
  all: (store) => tx(store, 'readonly', (s) => wrap(s.getAll())),
  put: (store, value) => tx(store, 'readwrite', (s) => wrap(s.put(value))),
  del: (store, key) => tx(store, 'readwrite', (s) => wrap(s.delete(key))),
  clear: (store) => tx(store, 'readwrite', (s) => wrap(s.clear())),
  async getKV(key, fallback = null) {
    const row = await this.get('kv', key);
    return row ? row.value : fallback;
  },
  setKV(key, value) { return this.put('kv', { key, value }); },
  stores: Object.keys(STORES),
};

// Ask the browser to keep our data even when the phone is low on space.
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* not supported */ }
  return false;
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}
