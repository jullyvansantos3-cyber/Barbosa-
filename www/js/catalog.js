// catalog.js — Carrega/atualiza a lista ativa, indexa por tipo/categoria e oferece busca e vitrines.

import { store, cache } from './store.js';
import { parseM3U, fetchText, Xtream, xtreamFromUrl } from './sources.js';
import { loadEpg, resetEpg } from './epg.js';

let cat = null; // catálogo atual indexado

/** Cria o objeto Xtream de uma lista (se for do tipo xtream ou URL get.php). */
export function xtreamOf(list) {
  if (!list) return null;
  if (list.type === 'xtream') return new Xtream(list);
  return null;
}

/** Baixa e processa a lista, salvando no cache. Aceita qualquer URL M3U/M3U8 ou login Xtream. */
export async function refreshList(list, onProgress) {
  let data;
  if (list.type === 'xtream') {
    const xt = new Xtream(list);
    data = await xt.catalog(onProgress);
    if (!data.items.length) throw new Error('Servidor respondeu, mas sem conteúdo. Confira usuário e senha.');
  } else {
    const text = await fetchText(list.url, { timeout: 240000 });
    if (!/#EXTM3U|#EXTINF/i.test(text) && !/^\s*(https?|rtmp|rtsp|udp):\/\//im.test(text)) {
      throw new Error('O link não retornou uma lista M3U válida.');
    }
    data = await parseM3U(text, onProgress);
    if (!data.items.length) throw new Error('A lista não contém itens reproduzíveis.');
  }
  await cache.set('catalog:' + list.id, { t: Date.now(), items: data.items, epgUrl: data.epgUrl });
  store.updateList(list.id, { updatedAt: Date.now(), count: data.items.length });
  return data;
}

/** Carrega o catálogo da lista (cache primeiro; baixa se não houver). */
export async function loadCatalog(list, { force = false, onProgress } = {}) {
  if (!list) { cat = null; return null; }
  let data = !force && await cache.get('catalog:' + list.id);
  if (!data) data = await refreshList(list, onProgress);
  cat = index(list, data);
  resetEpg();
  const epgUrl = list.epgUrl || store.settings.epgUrl || data.epgUrl;
  if (epgUrl) loadEpg(list.id, epgUrl).catch(() => {}); // em segundo plano
  return cat;
}

function index(list, data) {
  const byType = { live: [], movie: [], series: [] };
  const groups = { live: new Map(), movie: new Map(), series: new Map() };
  const byId = new Map();
  for (const it of data.items) {
    byType[it.type].push(it);
    byId.set(it.id, it);
    groups[it.type].set(it.group, (groups[it.type].get(it.group) || 0) + 1);
  }
  return { list, items: data.items, byType, groups, byId, xt: xtreamOf(list), epgUrl: data.epgUrl };
}

export const catalog = () => cat;

/** URL reproduzível de um item (Xtream monta na hora, respeitando o formato escolhido). */
export function resolveUrl(item) {
  if (item.url) return item.url;
  return cat?.xt ? cat.xt.resolve(item) : '';
}

// ---------- Controle parental ----------
const unlocked = new Set(); // categorias liberadas nesta sessão
export const parental = {
  get enabled() { return store.parental.enabled && !!store.parental.pin; },
  isLocked(group) { return this.enabled && store.parental.locked.includes(group) && !unlocked.has(group); },
  unlock(group) { unlocked.add(group); },
  relockAll() { unlocked.clear(); },
  check(pin) { return pin === store.parental.pin; },
};

const visible = (it) => !parental.isLocked(it.group);

// ---------- Consultas ----------
export function itemsOf(type, group) {
  if (!cat) return [];
  const arr = cat.byType[type];
  return group ? arr.filter((i) => i.group === group) : arr.filter(visible);
}

export function groupsOf(type) {
  if (!cat) return [];
  return [...cat.groups[type]].map(([name, count]) => ({ name, count, locked: parental.isLocked(name) }));
}

export function search(q, limit = 120) {
  if (!cat || !q) return [];
  const n = q.toLowerCase().trim();
  const out = [];
  for (const it of cat.items) {
    if (it.name.toLowerCase().includes(n) && visible(it)) { out.push(it); if (out.length >= limit) break; }
  }
  return out;
}

const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** "Em Alta": melhores notas/mais recentes (Xtream) ou amostra (M3U). */
export function trending(n = 24) {
  if (!cat) return [];
  const pool = [...cat.byType.movie, ...cat.byType.series].filter((i) => visible(i) && i.cover);
  const rated = pool.filter((i) => i.rating > 0 || i.added > 0);
  if (rated.length >= n) {
    return rated.sort((a, b) => (b.added - a.added) || (b.rating - a.rating)).slice(0, n * 3).sort(() => Math.random() - 0.5).slice(0, n);
  }
  return shuffle(pool).slice(0, n);
}

/** Candidatos para o banner Hero (com capa). */
export function heroCandidates(n = 6) {
  if (!cat) return [];
  const pool = [...cat.byType.movie, ...cat.byType.series].filter((i) => visible(i) && i.cover);
  return shuffle(pool).slice(0, n);
}

export const findById = (id) => cat?.byId.get(id) || null;

/** Canais vizinhos (para trocar de canal no player). */
export function neighbors(item, dir) {
  if (!cat) return null;
  const arr = cat.byType.live.filter((i) => i.group === item.group && visible(i));
  const i = arr.findIndex((x) => x.id === item.id);
  if (i < 0 || arr.length < 2) return null;
  return arr[(i + dir + arr.length) % arr.length];
}

/** Atualização automática em segundo plano das listas vencidas. */
export async function autoUpdateLists() {
  const s = store.settings;
  if (!s.autoUpdate) return;
  const maxAge = s.autoUpdateHours * 3600e3;
  for (const l of store.lists) {
    if (Date.now() - (l.updatedAt || 0) > maxAge) {
      try { await refreshList(l); if (cat && cat.list.id === l.id) await loadCatalog(l); }
      catch (e) { console.warn('[auto-update]', l.name, e.message); }
    }
  }
}
