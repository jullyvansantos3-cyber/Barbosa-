// epg.js — Guia de programação (XMLTV). Parser por regex: leve para arquivos de dezenas de MB.

import { cache } from './store.js';
import { fetchText } from './sources.js';

let epgMap = new Map();   // channelId(lowercase) -> [{ s, e, t, d }] ordenado por início
let nameMap = new Map();  // nome de exibição normalizado -> channelId
let loadedFor = null;

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** "20240131120000 +0000" -> timestamp em ms */
export function parseXmltvTime(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(s || '');
  if (!m) return 0;
  const [, Y, Mo, D, H, Mi, S = '00', tz = '+0000'] = m;
  const off = (tz[0] === '-' ? -1 : 1) * (+tz.slice(1, 3) * 60 + +tz.slice(3, 5));
  return Date.UTC(+Y, +Mo - 1, +D, +H, +Mi, +S) - off * 60000;
}

const decode = (s) => (s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').trim();

/** Faz o parse de XMLTV mantendo apenas a janela [agora-2h, agora+36h]. */
export function parseXmltv(xml) {
  const now = Date.now();
  const lo = now - 2 * 3600e3, hi = now + 36 * 3600e3;
  const map = new Map();
  const names = new Map();

  const chRe = /<channel\s+id="([^"]*)"[^>]*>([\s\S]*?)<\/channel>/g;
  let m;
  while ((m = chRe.exec(xml))) {
    const dn = /<display-name[^>]*>([\s\S]*?)<\/display-name>/.exec(m[2]);
    if (dn) names.set(norm(decode(dn[1])), m[1].toLowerCase());
  }

  const prRe = /<programme\s+([^>]*)>([\s\S]*?)<\/programme>/g;
  while ((m = prRe.exec(xml))) {
    const a = m[1];
    const start = /start="([^"]*)"/.exec(a), stop = /stop="([^"]*)"/.exec(a), ch = /channel="([^"]*)"/.exec(a);
    if (!start || !stop || !ch) continue;
    const s = parseXmltvTime(start[1]), e = parseXmltvTime(stop[1]);
    if (e < lo || s > hi) continue;
    const t = /<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2]);
    const d = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[2]);
    const key = ch[1].toLowerCase();
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push({ s, e, t: decode(t?.[1]), d: decode(d?.[1]) });
  }
  map.forEach((arr) => arr.sort((x, y) => x.s - y.s));
  return { map, names };
}

/** Baixa o XMLTV; suporta arquivos .gz (descompacta com DecompressionStream). */
async function fetchXmltv(url) {
  if (!/\.gz(\?|$)/i.test(url)) return fetchText(url, { timeout: 180000 });
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // alguns servidores já entregam descompactado; confere o "magic number" do gzip (1f 8b)
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  const ds = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
  return ds.text();
}

/** Carrega EPG de uma lista (usa cache; baixa se vazio ou expirado). */
export async function loadEpg(listId, url, { force = false, maxAgeH = 6 } = {}) {
  if (!url) return false;
  if (!force && loadedFor === listId && epgMap.size) return true;
  const cached = !force && await cache.get('epg:' + listId);
  if (cached && Date.now() - cached.t < maxAgeH * 3600e3) {
    epgMap = new Map(cached.entries); nameMap = new Map(cached.names); loadedFor = listId;
    return true;
  }
  try {
    const xml = await fetchXmltv(url);
    const { map, names } = parseXmltv(xml);
    epgMap = map; nameMap = names; loadedFor = listId;
    cache.set('epg:' + listId, { t: Date.now(), entries: [...map], names: [...names] });
    return map.size > 0;
  } catch (e) {
    console.warn('[epg] falha ao carregar', e);
    return false;
  }
}

function programmes(item) {
  if (item.epgId && epgMap.has(item.epgId.toLowerCase())) return epgMap.get(item.epgId.toLowerCase());
  const id = nameMap.get(norm(item.name));
  return id ? epgMap.get(id) : null;
}

/** Programa atual e próximo de um canal: { now, next, progress(0-1) } */
export function nowNext(item, at = Date.now()) {
  const list = item._shortEpg || programmes(item);
  if (!list) return null;
  const i = list.findIndex((p) => p.s <= at && p.e > at);
  if (i < 0) {
    const nx = list.find((p) => p.s > at);
    return nx ? { now: null, next: nx, progress: 0 } : null;
  }
  const now = list[i];
  return { now, next: list[i + 1] || null, progress: (at - now.s) / Math.max(1, now.e - now.s) };
}

export const epgReady = () => epgMap.size > 0;
export const epgSchedule = (item) => programmes(item) || item._shortEpg || [];
export function resetEpg() { epgMap = new Map(); nameMap = new Map(); loadedFor = null; }
