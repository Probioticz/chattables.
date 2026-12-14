let db = null;
let currentUser = null;

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function openCache(userId) {
  if (db && currentUser === userId) return Promise.resolve(db);
  if (db) { try { db.close(); } catch { /* ignore */ } }
  db = null;
  currentUser = userId;
  return new Promise((resolve) => {
    let open;
    try {
      open = indexedDB.open(`chattables:${userId}`, 1);
    } catch {
      resolve(null);
      return;
    }
    open.onupgradeneeded = () => {
      const database = open.result;
      if (!database.objectStoreNames.contains('messages')) {
        const store = database.createObjectStore('messages', { keyPath: 'id' });
        store.createIndex('byConv', ['conversationId', 'seq']);
      }
      if (!database.objectStoreNames.contains('meta')) database.createObjectStore('meta', { keyPath: 'key' });
      if (!database.objectStoreNames.contains('convs')) database.createObjectStore('convs', { keyPath: 'id' });
    };
    open.onsuccess = () => { db = open.result; resolve(db); };
    open.onerror = () => resolve(null);
    open.onblocked = () => resolve(null);
  });
}

async function store(name, mode = 'readonly') {
  if (!db) return null;
  try {
    return db.transaction(name, mode).objectStore(name);
  } catch {
    return null;
  }
}

export async function cachePut(name, value) {
  const objectStore = await store(name, 'readwrite');
  if (!objectStore) return;
  try { await request(objectStore.put(value)); } catch { /* quota or private mode */ }
}

export async function cacheBulk(name, values) {
  if (!values.length) return;
  const objectStore = await store(name, 'readwrite');
  if (!objectStore) return;
  try {
    const tx = objectStore.transaction;
    for (const value of values) objectStore.put(value);
    await new Promise((resolve) => { tx.oncomplete = resolve; tx.onerror = resolve; tx.onabort = resolve; });
  } catch { /* ignore */ }
}

export async function cacheGet(name, key) {
  const objectStore = await store(name);
  if (!objectStore) return null;
  try { return (await request(objectStore.get(key))) ?? null; } catch { return null; }
}

export async function cacheAll(name) {
  const objectStore = await store(name);
  if (!objectStore) return [];
  try { return await request(objectStore.getAll()); } catch { return []; }
}

export async function cacheDelete(name, key) {
  const objectStore = await store(name, 'readwrite');
  if (!objectStore) return;
  try { await request(objectStore.delete(key)); } catch { /* ignore */ }
}

export async function cacheMessages(conversationId, limit = 120) {
  const objectStore = await store('messages');
  if (!objectStore) return [];
  try {
    const index = objectStore.index('byConv');
    const range = IDBKeyRange.bound([conversationId, 0], [conversationId, Number.MAX_SAFE_INTEGER]);
    const rows = await request(index.getAll(range));
    return rows.sort((a, b) => a.seq - b.seq).slice(-limit);
  } catch {
    return [];
  }
}

export async function cacheClear() {
  if (!db) return;
  for (const name of ['messages', 'meta', 'convs']) {
    const objectStore = await store(name, 'readwrite');
    if (objectStore) { try { await request(objectStore.clear()); } catch { /* ignore */ } }
  }
}
