// Berkas musik pengguna disimpan sebagai Blob di IndexedDB browser ini. Tidak ada yang diunggah.
const DB_NAME = 'musicku';
const STORE = 'files';

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('IndexedDB tidak tersedia di browser ini.'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Penyimpanan browser tidak bisa dibuka.'));
  });
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function listFiles() {
  const db = await openDb();
  const rows = await tx(db, 'readonly', (s) => s.getAll());
  return (rows || []).sort((a, b) => a.addedAt - b.addedAt);
}

export async function saveFile(record) {
  const db = await openDb();
  await tx(db, 'readwrite', (s) => s.put(record));
}

export async function removeFile(id) {
  const db = await openDb();
  await tx(db, 'readwrite', (s) => s.delete(id));
}

export function readDuration(blob) {
  return new Promise((resolve) => {
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : null);
    audio.onerror = () => done(null);
    setTimeout(() => done(null), 4000);
    audio.src = url;
  });
}

export function recordFromFile(file, duration) {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    type: file.type,
    blob: file,
    duration,
    addedAt: Date.now(),
  };
}

export function titleFromName(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || name;
}
