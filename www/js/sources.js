// sources.js — Leitura de listas: parser M3U/M3U8 e cliente Xtream Codes.
// Nenhuma restrição artificial: qualquer URL, qualquer quantidade de entradas.

import { store } from './store.js';

// ---------- Utilitários ----------
export function hash(str) { // FNV-1a — id estável a partir de uma URL
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
const tick = () => new Promise((r) => setTimeout(r, 0));

const DEFAULT_HEADERS = {
  'Accept': '*/*',
  'Cache-Control': 'no-cache',
};

function xhrText(url, timeout, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = timeout;
    xhr.setRequestHeader('Accept', '*/*');
    const onAbort = () => { try { xhr.abort(); } catch {} reject(new Error('Cancelado')); };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    xhr.onload = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText || '');
      else reject(new Error('HTTP ' + xhr.status));
    };
    xhr.onerror = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(new Error('Falha de rede (XHR)'));
    };
    xhr.ontimeout = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(new Error('Tempo esgotado'));
    };
    xhr.send();
  });
}

export async function fetchText(url, { timeout = 120000, signal } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const onParentAbort = () => ctl.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });

  try {
    let text = '';
    try {
      const res = await fetch(url, {
        signal: ctl.signal,
        cache: 'no-store',
        redirect: 'follow',
        headers: DEFAULT_HEADERS,
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      text = await res.text();
    } catch (err) {
      if (signal?.aborted) throw err;
      text = await xhrText(url, timeout, signal);
    }

    if (!text || !text.trim()) {
      throw new Error('Servidor respondeu, mas sem conteúdo.');
    }
    return text;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

export async function fetchJSON(url, opts) {
  const t = await fetchText(url, { timeout: 60000, ...opts });
  try {
    return JSON.parse(t.trim());
  } catch {
    throw new Error('Resposta inválida do servidor');
  }
}

// ---------- Parser M3U / M3U8 ----------
const ATTR_RE = /([\w-]+)="([^"]*)"/g;
const EP_RE = /^(.*?)[\s._-]*[Ss](\d{1,2})\s*[Ee](\d{1,3})\b[\s._-]*(.*)$/;
const EP_RE2 = /^(.*?)[\s._-]+(\d{1,2})x(\d{1,3})\b[\s._-]*(.*)$/;

function guessKind(url, group, name) {
  const u = url.toLowerCase();
  const g = (group || '').toLowerCase();
  const isEp = EP_RE.test(name) || EP_RE2.test(name);
  if (/\/series\//.test(u)) return 'episode';
  if (/\/movie\//.test(u)) return 'movie';
  if (/(s[eé]rie|series|novela|anime|doram|temporada)/.test(g)) return isEp ? 'episode' : 'movie';
  if (/(filme|movie|vod|cinema|lan[cç]amento)/.test(g)) return isEp ? 'episode' : 'movie';
  if (/\.(mp4|mkv|avi|mov|wmv|flv|m4v)(\?|$)/.test(u)) return isEp ? 'episode' : 'movie';
  return 'live';
}

/**
 * Converte texto M3U em itens normalizados.
 * Retorna { items, epgUrl }. Episódios (SxxExx) são agrupados em itens do tipo 'series'.
 */
export async function parseM3U(text, onProgress) {
  const lines = (text || '').split(/\r?\n/);
  const items = [];
  const seriesMap = new Map();
  let epgUrl = '';
  let cur = null;
  let groupOverride = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      const m = /(?:url-tvg|x-tvg-url)="([^"]+)"/i.exec(line);
      if (m) epgUrl = m[1].split(',')[0].trim();
    } else if (line.startsWith('#EXTINF')) {
      const comma = line.lastIndexOf(',');
      const head = comma >= 0 ? line.slice(0, comma) : line;
      const attrs = {};
      let m; ATTR_RE.lastIndex = 0;
      while ((m = ATTR_RE.exec(head))) attrs[m[1].toLowerCase()] = m[2];
      cur = {
        name: (comma >= 0 ? line.slice(comma + 1) : '').trim() || attrs['tvg-name'] || 'Sem nome',
        logo: attrs['tvg-logo'] || '',
        group: attrs['group-title'] || '',
        epgId: attrs['tvg-id'] || '',
      };
    } else if (line.startsWith('#EXTGRP:')) {
      groupOverride = line.slice(8).trim();
    } else if (line.startsWith('#')) {
      continue;
    } else {
      const e = cur || { name: line.split('/').pop() || 'Item', logo: '', group: '', epgId: '' };
      if (!e.group && groupOverride) e.group = groupOverride;
      const group = e.group || 'Sem categoria';
      const kind = guessKind(line, group, e.name);
      if (kind === 'episode') {
        const mm = EP_RE.exec(e.name) || EP_RE2.exec(e.name);
        const sName = (mm[1] || e.name).replace(/[\s._-]+$/, '').trim();
        const key = group + '|' + sName.toLowerCase();
        let s = seriesMap.get(key);
        if (!s) {
          s = { id: 's:' + hash(key), type: 'series', name: sName, cover: e.logo, group, episodes: [] };
          seriesMap.set(key, s);
          items.push(s);
        }
        s.episodes.push({ id: 'e:' + hash(line), season: +mm[2], ep: +mm[3], title: mm[4] || `Episódio ${+mm[3]}`, url: line, cover: e.logo });
      } else {
        items.push({
          id: (kind === 'live' ? 'l:' : 'm:') + hash(line + e.name),
          type: kind === 'live' ? 'live' : 'movie',
          name: e.name, logo: e.logo, cover: e.logo, group, url: line, epgId: e.epgId,
        });
      }
      cur = null;
    }
    if (i % 8000 === 0) { onProgress?.(i / lines.length); await tick(); }
  }
  seriesMap.forEach((s) => s.episodes.sort((a, b) => a.season - b.season || a.ep - b.ep));
  return { items, epgUrl };
}

// ---------- Xtream Codes ----------
export function normalizeServer(input) {
  let s = (input || '').trim();
  if (!s) return '';
  if (!/^[a-z]+:\/\//i.test(s)) s = 'http://' + s;
  s = s.replace(/\/(player_api|get|xmltv|panel_api)\.php.*$/i, '').replace(/\/+$/, '');
  return s;
}

export function xtreamFromUrl(url) {
  try {
    const u = new URL(url);
    const user = u.searchParams.get('username');
    const pass = u.searchParams.get('password');
    if (user && pass && /get\.php|player_api\.php/i.test(u.pathname)) {
      return { server: u.origin + u.pathname.replace(/\/[^/]*$/, ''), user, pass };
    }
  } catch { /* URL inválida */ }
  return null;
}

export class Xtream {
  constructor(list) {
    this.server = normalizeServer(list.server);
    this.user = list.user; this.pass = list.pass;
  }
  api(action, extra = '') {
    const q = `username=${encodeURIComponent(this.user)}&password=${encodeURIComponent(this.pass)}`;
    return `${this.server}/player_api.php?${q}${action ? '&action=' + action : ''}${extra}`;
  }
  get epgUrl() { return `${this.server}/xmltv.php?username=${encodeURIComponent(this.user)}&password=${encodeURIComponent(this.pass)}`; }
  auth() { return fetchJSON(this.api('')); }
  liveUrl(id, fmt) { return `${this.server}/live/${this.user}/${this.pass}/${id}.${fmt || store.settings.streamFormat}`; }
  movieUrl(id, ext) { return `${this.server}/movie/${this.user}/${this.pass}/${id}.${ext || 'mp4'}`; }
  episodeUrl(id, ext) { return `${this.server}/series/${this.user}/${this.pass}/${id}.${ext || 'mp4'}`; }

  async catalog(onProgress) {
    const get = async (a) => {
      try {
        const r = await fetchJSON(this.api(a));
        return Array.isArray(r) ? r : [];
      } catch (e) {
        console.warn('[xtream]', a, e);
        return [];
      }
    };
    const catMap = (arr) => Object.fromEntries(arr.map((c) => [String(c.category_id), c.category_name]));
    onProgress?.(0.05);
    const [lc, vc, sc] = await Promise.all([get('get_live_categories'), get('get_vod_categories'), get('get_series_categories')]);
    const lcm = catMap(lc), vcm = catMap(vc), scm = catMap(sc);
    onProgress?.(0.2);
    const live = await get('get_live_streams'); onProgress?.(0.5);
    const vod = await get('get_vod_streams'); onProgress?.(0.75);
    const ser = await get('get_series'); onProgress?.(0.95);
    const items = [];
    for (const s of live) items.push({
      id: 'xl:' + s.stream_id, type: 'live', name: s.name, logo: s.stream_icon || '', cover: s.stream_icon || '',
      group: lcm[String(s.category_id)] || 'Sem categoria', epgId: s.epg_channel_id || '', streamId: s.stream_id,
      xt: 'live',
    });
    for (const s of vod) items.push({
      id: 'xm:' + s.stream_id, type: 'movie', name: s.name, cover: s.stream_icon || '', logo: s.stream_icon || '',
      group: vcm[String(s.category_id)] || 'Sem categoria', rating: +s.rating || 0, added: +s.added || 0,
      streamId: s.stream_id, ext: s.container_extension || 'mp4', xt: 'movie',
    });
    for (const s of ser) items.push({
      id: 'xs:' + s.series_id, type: 'series', name: s.name, cover: s.cover || '', logo: s.cover || '',
      group: scm[String(s.category_id)] || 'Sem categoria', rating: +s.rating || 0, added: +s.last_modified || 0,
      plot: s.plot || '', year: (s.releaseDate || s.release_date || '').slice(0, 4), seriesId: s.series_id, xt: 'series',
    });
    return { items, epgUrl: this.epgUrl };
  }

  resolve(item) {
    if (item.url) return item.url;
    if (item.xt === 'live') return this.liveUrl(item.streamId);
    if (item.xt === 'movie') return this.movieUrl(item.streamId, item.ext);
    return '';
  }

  async seriesInfo(seriesId) {
    const r = await fetchJSON(this.api('get_series_info', `&series_id=${seriesId}`));
    const episodes = [];
    const eps = r.episodes || {};
    const groups = Array.isArray(eps) ? eps : Object.values(eps);
    groups.flat().forEach((e) => episodes.push({
      id: 'xe:' + e.id, season: +e.season || 1, ep: +e.episode_num || 0,
      title: e.title || `Episódio ${e.episode_num}`, plot: e.info?.plot || '',
      cover: e.info?.movie_image || r.info?.cover || '', url: this.episodeUrl(e.id, e.container_extension),
      duration: e.info?.duration || '',
    }));
    episodes.sort((a, b) => a.season - b.season || a.ep - b.ep);
    return { info: r.info || {}, episodes };
  }

  async vodInfo(vodId) {
    const r = await fetchJSON(this.api('get_vod_info', `&vod_id=${vodId}`));
    return r.info || {};
  }

  async shortEpg(streamId, limit = 4) {
    const r = await fetchJSON(this.api('get_short_epg', `&stream_id=${streamId}&limit=${limit}`));
    const b64 = (s) => { try { return decodeURIComponent(escape(atob(s))); } catch { return s || ''; } };
    return (r.epg_listings || []).map((e) => ({ s: +e.start_timestamp * 1000, e: +e.stop_timestamp * 1000, t: b64(e.title), d: b64(e.description) }));
  }
}
