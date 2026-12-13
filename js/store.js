// 설정 = localStorage, 학습노트·단어장 = IndexedDB (모두 이 브라우저에만 저장)

const SETTINGS_KEY = 'oy.settings';
const DEFAULTS = {
  apiKey: '',
  pinyin: false,
  level: 'normal',
  voice: 'Fola',
  grader: 'gemma-4-26b-a4b-it',
  voiceList: [],
  lastLive: null, // 마지막으로 연결에 성공한 {model, voice, lang}
};

export function getSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setSettings(patch) {
  const next = { ...getSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

// ---------- IndexedDB ----------
let dbPromise;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('oy-tycoon', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('notes')) d.createObjectStore('notes', { keyPath: 'id', autoIncrement: true });
        if (!d.objectStoreNames.contains('words')) d.createObjectStore('words', { keyPath: 'hanzi' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const notes = {
  all: async () => (await tx('notes', 'readonly', (s) => s.getAll())).sort((a, b) => b.date - a.date),
  put: (note) => tx('notes', 'readwrite', (s) => s.put(note)),
  add: (note) => tx('notes', 'readwrite', (s) => s.add(note)),
  remove: (id) => tx('notes', 'readwrite', (s) => s.delete(id)),
  clear: () => tx('notes', 'readwrite', (s) => s.clear()),
};

export const words = {
  all: async () => (await tx('words', 'readonly', (s) => s.getAll())).sort((a, b) => b.added - a.added),
  get: (hanzi) => tx('words', 'readonly', (s) => s.get(hanzi)),
  put: (w) => tx('words', 'readwrite', (s) => s.put(w)),
  remove: (hanzi) => tx('words', 'readwrite', (s) => s.delete(hanzi)),
  clear: () => tx('words', 'readwrite', (s) => s.clear()),
  // 없는 단어만 추가. 추가된 개수 반환
  async addMany(list, source = 'auto') {
    let n = 0;
    for (const w of list) {
      const hanzi = (w.hanzi || '').trim();
      if (!hanzi || !/[一-鿿]/.test(hanzi)) continue;
      if (await words.get(hanzi)) continue;
      await words.put({ hanzi, pinyin: w.pinyin || '', meaning: w.meaning_ko || w.meaning || '', source, added: Date.now() + n });
      n++;
    }
    return n;
  },
};
