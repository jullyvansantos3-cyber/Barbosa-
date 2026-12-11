// store.js — Estado persistente do app (listas, configurações, controle parental, histórico)
// + cache de catálogo/EPG em IndexedDB (localStorage é pequeno demais para listas grandes).

const LS_KEY = 'jullynbr.state.v1';

export const DEFAULT_SETTINGS = {
  player: 'internal',          // 'internal' | 'external'
  externalPackage: '',         // '' = escolher sempre | 'org.videolan.vlc' | 'com.mxtech.videoplayer.ad' ...
  buffer: 'normal',            // 'small' | 'normal' | 'large'
  streamFormat: 'm3u8',        // formato padrão para canais Xtream ao vivo: 'm3u8' | 'ts'
  autoUpdate: true,            // atualizar listas automaticamente
  autoUpdateHours: 12,
  epgUrl: '',                  // URL XMLTV global (opcional)
  aspect: 'fit',               // 'fit' | 'fill' | 'stretch'
  relayUrl: '',                // servidor relay (opcional) para QR Code fora da rede local
  lastCatalogRefresh: 0,
};

const DEFAULT_STATE = {
  lists: [],                   // { id, name, type:'m3u'|'xtream', url, server, user, pass, epgUrl, updatedAt }
  activeId: null,
  settings: { ...DEFAULT_SETTINGS },
  parental: { enabled: false, pin: '', locked: [] },
  history: {},                 // { [itemId]: { pos, dur, t, item } }  — "Continuar assistindo"
  favorites: [],               // ids de itens favoritos
};

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (!raw) return structuredClone(DEFAULT_STATE);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...raw,
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      parental: { ...DEFAULT_STATE.parental, ...(raw.parental || {}) },
    };
  } catch (e) {
    console.warn('[store] estado corrompido, reiniciando', e);
    return structuredClone(DEFAULT_STATE);
  }
}

let state = load();
const listeners = new Set();
let saveTimer = null;

function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
  catch (e) { console.warn('[store] falha ao salvar', e); }
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 150); // agrupa gravações seguidas
}

// Garante que nada se perde se o app for para segundo plano ou fechar logo após uma alteração.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { if (saveTimer) flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) flush(); });
}

function emit(what) { listeners.forEach((fn) => { try { fn(what, state); } catch (e) { console.error(e); } }); }

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const store = {
  get state() { return state; },
  get settings() { return state.settings; },
  get parental() { return state.parental; },
  get lists() { return state.lists; },
  get activeList() { return state.lists.find((l) => l.id === state.activeId) || state.lists[0] || null; },

  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  // ---- Listas (sem limite de quantidade) ----
  addList(data) {
    const list = { id: uid(), name: data.name || 'Minha lista', type: data.type || 'm3u', updatedAt: 0, ...data };
    state.lists.push(list);
    state.activeId = list.id; // a lista recém-adicionada vira a ativa
    persist(); emit('lists');
    return list;
  },
  updateList(id, patch) {
    const l = state.lists.find((x) => x.id === id);
    if (l) { Object.assign(l, patch); persist(); emit('lists'); }
    return l;
  },
  removeList(id) {
    state.lists = state.lists.filter((l) => l.id !== id);
    if (state.activeId === id) state.activeId = state.lists[0]?.id || null;
    cache.del('catalog:' + id); cache.del('epg:' + id);
    persist(); emit('lists');
  },
  setActive(id) { state.activeId = id; persist(); emit('lists'); },

  // ---- Configurações ----
  set(key, value) { state.settings[key] = value; persist(); emit('settings'); },

  // ---- Controle parental ----
  setParental(patch) { Object.assign(state.parental, patch); persist(); emit('parental'); },
  toggleLockedCategory(name) {
    const a = state.parental.locked;
    const i = a.indexOf(name);
    if (i >= 0) a.splice(i, 1); else a.push(name);
    persist(); emit('parental');
  },

  // ---- Histórico / Continuar assistindo ----
  saveProgress(item, pos, dur) {
    if (!item || item.type === 'live') return;
    const done = dur > 0 && pos / dur > 0.95;
    if (done) delete state.history[item.id];
    else if (pos > 15) state.history[item.id] = { pos, dur, t: Date.now(), item: slim(item) };
    persist();
  },
  getProgress(id) { return state.history[id]; },
  continueWatching() {
    return Object.values(state.history).sort((a, b) => b.t - a.t).slice(0, 30);
  },
  clearHistory() { state.history = {}; persist(); emit('history'); },

  // ---- Favoritos ----
  isFav(id) { return state.favorites.includes(id); },
  toggleFav(id) {
    const i = state.favorites.indexOf(id);
    if (i >= 0) state.favorites.splice(i, 1); else state.favorites.push(id);
    persist(); emit('favorites');
  },
};

// Guarda só o necessário de um item no histórico (evita inflar o localStorage).
function slim(it) {
  return { id: it.id, type: it.type, name: it.name, cover: it.cover, logo: it.logo, url: it.url, group: it.group, seriesName: it.seriesName, season: it.season, ep: it.ep };
}

// ---------------------------------------------------------------------------
// Cache em IndexedDB: catálogo e EPG podem ter dezenas de MB.
// ---------------------------------------------------------------------------
let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('jullynbr', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('kv', mode);
    const r = fn(t.objectStore('kv'));
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
  });
}

export const cache = {
  get: (k) => tx('readonly', (s) => s.get(k)).catch(() => undefined),
  set: (k, v) => tx('readwrite', (s) => s.put(v, k)).catch((e) => console.warn('[cache] set', e)),
  del: (k) => tx('readwrite', (s) => s.delete(k)).catch(() => {}),
  clear: () => tx('readwrite', (s) => s.clear()).catch(() => {}),
  async usage() {
    try { const e = await navigator.storage.estimate(); return e.usage || 0; } catch { return 0; }
  },
};

/** Limpa todo o cache (catálogos, EPG). Não apaga listas nem configurações. */
export async function clearAllCache() {
  await cache.clear();
  store.clearHistory();
}
