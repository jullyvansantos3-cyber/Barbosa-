// player.js — Reprodutor em tela cheia.
// Motores (com fallback automático em cadeia): hls.js → mpegts.js → <video> nativo → player externo (VLC/MX).
// Controles: play/pause, ±10s, faixas de áudio/legenda, proporção, troca de canal/episódio, player externo.

import { store } from './store.js';
import { Nav, focus } from './nav.js';
import { h, icon, toast, chooseDialog, confirmDialog, fmtTime, fmtClock } from './ui.js';
import { resolveUrl, neighbors, catalog, itemsOf } from './catalog.js';
import { nowNext } from './epg.js';
import { nativePlugin } from './native.js';

const BUFFER = {
  small:  { hls: 12, stash: 128 * 1024 },
  normal: { hls: 30, stash: 384 * 1024 },
  large:  { hls: 90, stash: 1024 * 1024 },
};
const ASPECTS = { fit: ['Ajustar', 'contain'], fill: ['Preencher', 'cover'], stretch: ['Esticar', 'fill'] };

// ---------- Player externo (VLC / MX Player) ----------
const EXTERNAL = [
  { label: 'VLC', value: 'org.videolan.vlc' },
  { label: 'MX Player', value: 'com.mxtech.videoplayer.ad' },
  { label: 'MX Player Pro', value: 'com.mxtech.videoplayer.pro' },
  { label: 'Outro (escolher no sistema)', value: '' },
];
export const EXTERNAL_PLAYERS = EXTERNAL;

export async function openExternal(url, title = '', pkg = store.settings.externalPackage) {
  const plugin = nativePlugin('ExternalPlayer');
  if (!plugin) { window.open(url, '_blank'); return true; }
  try { await plugin.open({ url, title, package: pkg || '' }); return true; }
  catch (e) {
    toast(pkg ? 'Player externo não instalado. Escolha outro em Configurações.' : 'Nenhum player externo encontrado.');
    return false;
  }
}

// ---------- Escolha do motor pela URL ----------
function guessEngines(url, item) {
  const clean = url.toLowerCase().split('?')[0];
  const live = item.type === 'live';
  if (/\.m3u8?$/.test(clean) || /m3u8/.test(url.toLowerCase())) return ['hls', 'native'];
  if (/\.ts$/.test(clean)) return ['mpegts', 'native'];
  if (/\.flv$/.test(clean)) return ['mpegts', 'native'];
  if (/\.(mp4|m4v|mov|webm|mkv|avi|wmv)$/.test(clean)) return ['native'];
  // Sem extensão (muito comum em IPTV): ao vivo normalmente é MPEG-TS; tenta todos em cadeia.
  return live ? ['mpegts', 'hls', 'native'] : ['native', 'hls', 'mpegts'];
}

let active = null; // apenas um player por vez

/**
 * Reproduz um item.
 * opts.queue: lista de itens (episódios) para próximo/anterior; opts.index: posição atual.
 */
export async function play(item, opts = {}) {
  if (active) active.close();
  const url = resolveUrl(item);
  if (!url) { toast('Este item não tem URL reproduzível.'); return; }
  if (store.settings.player === 'external') {
    const ok = await openExternal(url, item.name);
    if (ok) return;               // se falhar, cai para o player interno
  }
  active = createPlayer(item, opts);
}

function createPlayer(startItem, opts) {
  const root = document.getElementById('player-root');
  const S = {
    item: startItem, queue: opts.queue || null, index: opts.index || 0,
    engines: [], engine: null, hls: null, mpegts: null, url: '',
    started: false, watchdog: null, reconnects: 0, netRetries: 0, mediaRetries: 0,
    hideTimer: null, controlsOn: false, lastSave: 0, epgTimer: null, closed: false, resumeAt: opts.startAt || 0,
  };

  // ----- DOM -----
  const video = h('video', { class: 'p-video', playsinline: '', autoplay: '' });
  const title = h('div', { class: 'p-title' });
  const sub = h('div', { class: 'p-sub' });
  const clock = h('div', { class: 'p-clock' });
  const badge = h('div', { class: 'p-badge' });
  const spinner = h('div', { class: 'spinner p-spinner' });
  const live = h('span', { class: 'p-live' }, '● AO VIVO');
  const cur = h('span', { class: 'p-time' }, '0:00');
  const dur = h('span', { class: 'p-time' }, '0:00');
  const fill = h('div', { class: 'p-fill' });
  const buf = h('div', { class: 'p-buf' });
  const progress = h('div', { class: 'p-progress', 'data-f': '', tabindex: '0' }, buf, fill);
  const cb = (name, label, fn) => h('button', { class: 'p-btn', 'data-f': '', type: 'button', 'data-label': label, 'aria-label': label, onclick: fn }, icon(name));
  const playBtn = cb('pause', 'Pausar', () => togglePlay());
  const btnPrev = cb('prev', 'Anterior', () => change(-1));
  const btnNext = cb('next', 'Próximo', () => change(+1));
  const btnRew = cb('rew', 'Voltar 10s', () => seekBy(-10));
  const btnFf = cb('ff', 'Avançar 10s', () => seekBy(10));
  const btnAudio = cb('audio', 'Áudio', () => pickAudio());
  const btnSubs = cb('subs', 'Legendas', () => pickSubs());
  const btnAspect = cb('aspect', 'Proporção', () => cycleAspect());
  const btnList = cb('list', 'Lista', () => pickFromList());
  const btnExt = cb('ext', 'Player externo', () => externalNow());
  const btnClose = cb('close', 'Fechar', () => close());

  const top = h('div', { class: 'p-top' }, h('div', {}, h('div', { class: 'p-titlerow' }, title, live), sub), clock);
  const bottom = h('div', { class: 'p-bottom' },
    h('div', { class: 'p-bar' }, cur, progress, dur),
    h('div', { class: 'p-btns' }, btnPrev, btnRew, playBtn, btnFf, btnNext, h('span', { class: 'p-gap' }), btnAudio, btnSubs, btnAspect, btnList, btnExt, btnClose));
  const el = h('div', { class: 'player', tabindex: '-1' }, video, top, badge, spinner, bottom);
  root.innerHTML = ''; root.appendChild(el); root.hidden = false;
  document.body.classList.add('playing');
  video.style.objectFit = ASPECTS[store.settings.aspect]?.[1] || 'contain';

  const popScope = Nav.pushScope(el);
  const popBack = Nav.onBack(() => { if (S.controlsOn) { hideControls(); return true; } close(); return true; });
  const popKey = Nav.onKey(onKey);

  // ----- Controles: mostrar/ocultar -----
  function showControls(focusPlay = true) {
    S.controlsOn = true; el.classList.add('show');
    if (focusPlay && !el.contains(document.activeElement) || document.activeElement === el) focus(playBtn, { scroll: false });
    bump();
  }
  function hideControls() {
    S.controlsOn = false; el.classList.remove('show');
    clearTimeout(S.hideTimer); el.focus({ preventScroll: true });
  }
  function bump() {
    clearTimeout(S.hideTimer);
    S.hideTimer = setTimeout(() => { if (!video.paused) hideControls(); }, 6000);
  }
  function flash(text) {
    badge.textContent = text; badge.classList.add('on');
    clearTimeout(flash.t); flash.t = setTimeout(() => badge.classList.remove('on'), 900);
  }

  // ----- Teclas -----
  function onKey(action, e) {
    if (S.closed) return false;
    if (document.querySelector('#modal-root .overlay')) return false; // há diálogo aberto
    if (!/(back|stop)/.test(action)) bump();
    const isLive = S.item.type === 'live';
    switch (action) {
      case 'playpause': togglePlay(); return true;
      case 'play': video.play().catch(() => {}); return true;
      case 'pause': video.pause(); return true;
      case 'stop': close(); return true;
      case 'ff': seekBy(30); return true;
      case 'rw': seekBy(-30); return true;
      case 'next': case 'chup': change(+1); return true;
      case 'prev': case 'chdown': change(-1); return true;
      default: break;
    }
    if (!S.controlsOn) {
      if (action === 'enter') { if (!isLive) togglePlay(); showControls(); return true; }
      if (action === 'left' || action === 'right') {
        if (!isLive) { seekBy((action === 'left' ? -1 : 1) * (e.repeat ? 30 : 10)); showControls(false); return true; }
        showControls(); return true;
      }
      if (action === 'up' || action === 'down') {
        if (isLive && (S.queue || neighbors(S.item, 1))) { change(action === 'up' ? +1 : -1); return true; }
        showControls(); return true;
      }
    } else if ((action === 'left' || action === 'right') && document.activeElement === progress) {
      seekBy((action === 'left' ? -1 : 1) * (e.repeat ? 30 : 10)); return true;
    }
    return false;
  }

  // ----- Reprodução básica -----
  function togglePlay() {
    if (video.paused) video.play().catch(() => {}); else video.pause();
  }
  function seekBy(sec) {
    if (S.item.type === 'live' || !isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + sec));
    flash((sec > 0 ? '+' : '') + sec + 's');
  }
  function cycleAspect() {
    const keys = Object.keys(ASPECTS);
    const next = keys[(keys.indexOf(store.settings.aspect) + 1) % keys.length];
    store.set('aspect', next);
    video.style.objectFit = ASPECTS[next][1];
    flash(ASPECTS[next][0]);
  }

  // ----- Troca de canal / episódio -----
  function change(dir) {
    if (S.queue) {
      const i = S.index + dir;
      if (i < 0 || i >= S.queue.length) { flash(dir > 0 ? 'Último episódio' : 'Primeiro episódio'); return; }
      S.index = i; load(S.queue[i]);
    } else if (S.item.type === 'live') {
      const n = neighbors(S.item, dir);
      if (n) load(n);
    }
  }
  async function pickFromList() {
    let opts;
    if (S.queue) {
      opts = S.queue.map((it, i) => ({ label: it.title || it.name, hint: it.season ? `T${it.season} E${it.ep}` : '', value: i }));
      const v = await chooseDialog('Episódios', opts, S.index);
      if (v !== undefined) { S.index = v; load(S.queue[v]); }
    } else if (S.item.type === 'live') {
      const chans = itemsOf('live', S.item.group);
      const i0 = Math.max(0, chans.findIndex((c) => c.id === S.item.id));
      const slice = chans.slice(Math.max(0, i0 - 150), i0 + 250); // evita criar milhares de botões
      opts = slice.map((c) => { const nn = nowNext(c); return { label: c.name, hint: nn?.now?.t || '', value: c.id }; });
      const v = await chooseDialog(S.item.group || 'Canais', opts, S.item.id);
      if (v !== undefined) { const c = chans.find((x) => x.id === v); if (c) load(c); }
    } else toast('Sem lista para este conteúdo.');
  }

  // ----- Faixas de áudio / legendas -----
  async function pickAudio() {
    if (S.hls && S.hls.audioTracks.length > 1) {
      const opts = S.hls.audioTracks.map((t, i) => ({ label: t.name || t.lang || 'Faixa ' + (i + 1), hint: t.lang || '', value: i }));
      const v = await chooseDialog('Áudio', opts, S.hls.audioTrack);
      if (v !== undefined) S.hls.audioTrack = v;
    } else if (video.audioTracks && video.audioTracks.length > 1) {
      const tr = [...video.audioTracks];
      const v = await chooseDialog('Áudio', tr.map((t, i) => ({ label: t.label || t.language || 'Faixa ' + (i + 1), value: i })), tr.findIndex((t) => t.enabled));
      if (v !== undefined) tr.forEach((t, i) => { t.enabled = i === v; });
    } else toast('Este conteúdo tem apenas uma faixa de áudio.');
  }
  async function pickSubs() {
    const opts = [{ label: 'Desativadas', value: -1 }];
    if (S.hls && S.hls.subtitleTracks.length) {
      S.hls.subtitleTracks.forEach((t, i) => opts.push({ label: t.name || t.lang || 'Legenda ' + (i + 1), value: i }));
      const v = await chooseDialog('Legendas', opts, S.hls.subtitleTrack);
      if (v !== undefined) { S.hls.subtitleDisplay = v >= 0; S.hls.subtitleTrack = v; }
    } else if (video.textTracks && video.textTracks.length) {
      const tr = [...video.textTracks].filter((t) => /subtitles|captions/.test(t.kind));
      if (!tr.length) return toast('Sem legendas disponíveis.');
      tr.forEach((t, i) => opts.push({ label: t.label || t.language || 'Legenda ' + (i + 1), value: i }));
      const v = await chooseDialog('Legendas', opts, tr.findIndex((t) => t.mode === 'showing'));
      if (v !== undefined) tr.forEach((t, i) => { t.mode = i === v ? 'showing' : 'disabled'; });
    } else toast('Sem legendas disponíveis.');
  }

  async function externalNow() {
    video.pause();
    await openExternal(S.url, S.item.name);
  }

  // ----- Motores -----
  function stopEngine() {
    clearTimeout(S.watchdog);
    if (S.hls) { try { S.hls.destroy(); } catch {} S.hls = null; }
    if (S.mpegts) { try { S.mpegts.pause(); S.mpegts.unload(); S.mpegts.detachMediaElement(); S.mpegts.destroy(); } catch {} S.mpegts = null; }
    video.removeAttribute('src'); video.load();
  }

  function load(item) {
    saveProgressNow();
    S.item = item; S.started = false; S.reconnects = 0; S.netRetries = 0; S.mediaRetries = 0;
    S.resumeAt = 0;
    stopEngine();
    const url = resolveUrl(item);
    if (!url) return showError('Item sem URL reproduzível.');
    S.url = url;
    S.engines = guessEngines(url, item);
    // retoma de onde parou (filmes/episódios)
    const prog = store.getProgress(item.id);
    if (prog && item.type !== 'live' && !opts.startAt) S.resumeAt = prog.pos;
    renderInfo();
    nextEngine();
  }

  function nextEngine(reason) {
    stopEngine();
    const kind = S.engines.shift();
    if (!kind) return showError(reason);
    S.engine = kind;
    spinner.classList.add('on');
    S.watchdog = setTimeout(() => { if (!S.started) nextEngine('timeout'); }, kind === 'native' ? 30000 : 25000);
    try {
      if (kind === 'hls') startHls();
      else if (kind === 'mpegts') startMpegts();
      else startNative();
    } catch (e) { console.warn('[player]', kind, e); nextEngine(String(e)); }
  }

  function startHls() {
    if (!window.Hls || !Hls.isSupported()) return nextEngine('hls indisponível');
    const b = BUFFER[store.settings.buffer] || BUFFER.normal;
    const hls = new Hls({
      enableWorker: true, lowLatencyMode: false,
      maxBufferLength: b.hls, maxMaxBufferLength: b.hls * 2, maxBufferSize: 80 * 1000 * 1000, backBufferLength: 30,
      maxBufferHole: 0.6, nudgeOffset: 0.1, nudgeMaxRetry: 12, highBufferWatchdogPeriod: 3,
      manifestLoadingMaxRetry: 6, manifestLoadingRetryDelay: 1000, manifestLoadingMaxRetryTimeout: 16000,
      levelLoadingMaxRetry: 6, levelLoadingRetryDelay: 1000, levelLoadingMaxRetryTimeout: 16000,
      fragLoadingMaxRetry: 8, fragLoadingRetryDelay: 1000, fragLoadingMaxRetryTimeout: 16000,
      startFragPrefetch: true, liveSyncDurationCount: 4, liveMaxLatencyDurationCount: 14,
      startLevel: -1, capLevelToPlayerSize: false,
    });
    S.hls = hls;
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && S.netRetries++ < 6) { setTimeout(() => S.hls === hls && hls.startLoad(), 1000 * S.netRetries); return; }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && S.mediaRetries++ < 3) { if (S.mediaRetries === 2) hls.swapAudioCodec(); hls.recoverMediaError(); return; }
      nextEngine(d.details);
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => { if (S.resumeAt) video.currentTime = S.resumeAt; video.play().catch(() => {}); });
    hls.loadSource(S.url);
    hls.attachMedia(video);
  }

  function startMpegts() {
    if (!window.mpegts || !mpegts.isSupported()) return nextEngine('mpegts indisponível');
    const b = BUFFER[store.settings.buffer] || BUFFER.normal;
    const isFlv = /\.flv(\?|$)/i.test(S.url);
    const p = mpegts.createPlayer(
      { type: isFlv ? 'flv' : 'mpegts', isLive: S.item.type === 'live', url: S.url, withCredentials: false },
      {
        enableWorker: true, enableStashBuffer: true, stashInitialSize: b.stash,
        liveBufferLatencyChasing: false, autoCleanupSourceBuffer: true,
        autoCleanupMaxBackwardDuration: 60, autoCleanupMinBackwardDuration: 30, lazyLoad: false,
      });
    S.mpegts = p;
    p.on(mpegts.Events.ERROR, (type, detail) => {
      // Live: tenta reconectar algumas vezes antes de trocar de motor
      if (S.started && S.item.type === 'live' && S.reconnects++ < 5) { setTimeout(() => S.mpegts === p && (p.unload(), p.load(), p.play()), 1500); return; }
      nextEngine(type + ':' + detail);
    });
    p.attachMediaElement(video);
    p.load();
    const r = p.play(); if (r && r.catch) r.catch(() => {});
    if (S.resumeAt) video.addEventListener('loadedmetadata', () => { video.currentTime = S.resumeAt; }, { once: true });
  }

  function startNative() {
    video.src = S.url;
    if (S.resumeAt) video.addEventListener('loadedmetadata', () => { video.currentTime = S.resumeAt; }, { once: true });
    video.load();
    video.play().catch(() => {});
  }

  async function showError(reason) {
    spinner.classList.remove('on');
    const ext = await confirmDialog('Não foi possível reproduzir',
      'Os motores internos não conseguiram abrir este conteúdo' + (reason ? ` (${reason})` : '') + '. Deseja abrir em um player externo (VLC / MX Player)?', 'Abrir externo');
    if (ext && !S.closed) { const ok = await openExternal(S.url, S.item.name); if (ok) return close(); }
    if (!S.closed) showControls();
  }

  // ----- Eventos do <video> -----
  video.addEventListener('playing', () => {
    S.started = true; clearTimeout(S.watchdog); spinner.classList.remove('on');
    playBtn.firstChild.className = 'ic ic-pause'; playBtn.dataset.label = 'Pausar';
  });
  video.addEventListener('pause', () => { playBtn.firstChild.className = 'ic ic-play'; playBtn.dataset.label = 'Reproduzir'; if (S.started) showControls(false); });
  video.addEventListener('play', () => { bump(); });
  video.addEventListener('waiting', () => spinner.classList.add('on'));
  video.addEventListener('canplay', () => spinner.classList.remove('on'));
  video.addEventListener('error', () => { if (S.engine === 'native') nextEngine('video error ' + (video.error && video.error.code)); });
  video.addEventListener('ended', () => {
    if (S.item.type === 'live') { if (S.reconnects++ < 5) nextEngineSame(); return; }
    store.saveProgress({ ...S.item, url: S.url }, video.duration, video.duration); // marca como concluído
    if (S.queue && S.index < S.queue.length - 1) { flash('Próximo episódio…'); change(+1); } else close();
  });
  function nextEngineSame() { S.engines.unshift(S.engine); nextEngine(); }
  video.addEventListener('timeupdate', () => {
    const isLive = S.item.type === 'live';
    cur.textContent = fmtTime(video.currentTime);
    if (!isLive && isFinite(video.duration) && video.duration > 0) {
      dur.textContent = fmtTime(video.duration);
      fill.style.width = (video.currentTime / video.duration * 100) + '%';
      if (video.buffered.length) buf.style.width = (video.buffered.end(video.buffered.length - 1) / video.duration * 100) + '%';
    }
    if (!isLive && Date.now() - S.lastSave > 10000) saveProgressNow();
  });

  function saveProgressNow() {
    S.lastSave = Date.now();
    if (S.item.type !== 'live' && video.currentTime > 0 && isFinite(video.duration)) {
      const it = S.item.type === 'episode' ? S.item : S.item;
      store.saveProgress({ ...it, url: S.url }, video.currentTime, video.duration);
    }
  }

  // ----- Informações do topo (título, EPG) -----
  function renderInfo() {
    const it = S.item, isLive = it.type === 'live';
    title.textContent = it.seriesName ? `${it.seriesName} — ${it.title || it.name}` : (it.title || it.name);
    el.classList.toggle('is-live', isLive);
    live.style.display = isLive ? '' : 'none';
    [btnRew, btnFf, progress, cur, dur].forEach((n) => { n.style.display = isLive ? 'none' : ''; });
    const hasList = isLive || !!S.queue;
    btnPrev.style.display = btnNext.style.display = btnList.style.display = hasList ? '' : 'none';
    fill.style.width = '0'; buf.style.width = '0';
    updateEpg();
  }
  async function updateEpg() {
    clock.textContent = fmtClock(Date.now());
    const it = S.item;
    if (it.type !== 'live') { sub.textContent = it.group || ''; return; }
    let nn = nowNext(it);
    const xt = catalog()?.xt;
    if (!nn && xt && it.streamId && !it._shortEpgTried) {
      it._shortEpgTried = true;
      try { it._shortEpg = await xt.shortEpg(it.streamId); nn = nowNext(it); } catch { /* sem EPG */ }
    }
    sub.textContent = nn?.now ? `Agora: ${nn.now.t}` + (nn.next ? `   •   Depois: ${nn.next.t}` : '') : (it.group || '');
  }
  S.epgTimer = setInterval(updateEpg, 30000);

  // ----- Encerramento -----
  function close() {
    if (S.closed) return; S.closed = true;
    saveProgressNow();
    clearInterval(S.epgTimer); clearTimeout(S.hideTimer);
    stopEngine();
    popKey(); popBack(); popScope();
    root.hidden = true; root.innerHTML = '';
    document.body.classList.remove('playing');
    active = null;
    opts.onClose?.();
  }

  load(startItem);
  showControls();
  return { close };
}

export const closePlayer = () => active?.close();
export const isPlaying = () => !!active;
