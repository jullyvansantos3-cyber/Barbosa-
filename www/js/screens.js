// screens.js — Telas: Home (hero + carrosséis), Ao Vivo/Filmes/Séries, Busca, Detalhes,
// formulário de lista (manual), QR Code (celular) e boas-vindas.

import { h, btn, icon, toast, busy, confirmDialog, infoDialog, pinDialog, field, chooseDialog } from './ui.js';
import { store } from './store.js';
import { router } from './router.js';
import { catalog, loadCatalog, refreshList, itemsOf, groupsOf, search, trending, heroCandidates, parental, findById } from './catalog.js';
import { play } from './player.js';
import { nowNext } from './epg.js';
import { drawQR } from './qr.js';
import { normalizeServer } from './sources.js';
import { Nav, focus } from './nav.js';
import { nativePlugin } from './native.js';

// ======================= Componentes =======================
const initials = (n) => (n || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function img(src, cls = '') {
  const i = h('img', { class: cls, src, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', alt: '' });
  i.addEventListener('error', () => i.remove());
  return i;
}

/** Abre um item conforme o tipo. */
export function openItem(it) {
  if (it.type === 'live' || it.type === 'episode') return play(it);
  router.go('detail', { item: findById(it.id) || it });
}

export function posterCard(it) {
  const prog = store.getProgress(it.id);
  return h('div', { class: 'card poster', 'data-f': '', tabindex: '0', role: 'button', onclick: () => openItem(it) },
    h('div', { class: 'poster-art' },
      h('span', { class: 'poster-fallback' }, initials(it.name)),
      it.cover ? img(it.cover) : null,
      store.isFav(it.id) ? h('span', { class: 'fav-badge' }, icon('star')) : null,
      prog && prog.dur ? h('div', { class: 'mini-prog' }, h('i', { style: { width: Math.min(100, prog.pos / prog.dur * 100) + '%' } })) : null),
    h('div', { class: 'card-title' }, it.name));
}

export function liveCard(it) {
  const nn = nowNext(it);
  return h('div', { class: 'card live', 'data-f': '', tabindex: '0', role: 'button', 'data-id': it.id, onclick: () => play(it) },
    h('div', { class: 'live-logo' }, h('span', { class: 'poster-fallback' }, initials(it.name)), it.logo ? img(it.logo) : null),
    h('div', { class: 'live-info' },
      h('div', { class: 'live-name' }, it.name),
      h('div', { class: 'live-epg' }, nn?.now?.t || it.group),
      h('div', { class: 'live-bar' }, h('i', { style: { width: ((nn?.progress || 0) * 100) + '%' } }))));
}

function continueCard(entry) {
  const it = entry.item;
  return h('div', { class: 'card wide', 'data-f': '', tabindex: '0', role: 'button', onclick: () => play(it) },
    h('div', { class: 'wide-art' }, h('span', { class: 'poster-fallback' }, initials(it.name)), it.cover ? img(it.cover) : null,
      h('div', { class: 'wide-play' }, icon('play')),
      h('div', { class: 'mini-prog' }, h('i', { style: { width: Math.min(100, entry.pos / Math.max(1, entry.dur) * 100) + '%' } }))),
    h('div', { class: 'card-title' }, it.seriesName ? `${it.seriesName} · T${it.season}E${it.ep}` : it.name));
}

function row(title, items, make, onMore, cls = '') {
  if (!items.length) return null;
  const more = onMore ? h('div', { class: 'card more', 'data-f': '', tabindex: '0', role: 'button', onclick: onMore }, icon('plus'), h('span', {}, 'Ver tudo')) : null;
  return h('section', { class: 'row ' + cls }, h('h2', { class: 'row-title' }, title), h('div', { class: 'row-scroll' }, items.map(make), more));
}

/** Atualiza o "agora no ar" dos cartões de TV ao vivo visíveis (EPG carrega em segundo plano). */
function liveEpgTicker(root) {
  const t = setInterval(() => {
    root.querySelectorAll('.card.live').forEach((c) => {
      const it = findById(c.dataset.id); if (!it) return;
      const nn = nowNext(it);
      if (!nn?.now) return;
      c.querySelector('.live-epg').textContent = nn.now.t;
      c.querySelector('.live-bar i').style.width = (nn.progress * 100) + '%';
    });
  }, 20000);
  return () => clearInterval(t);
}

// ======================= Home =======================
export async function homeScreen() {
  const cat = catalog();
  const view = h('div', { class: 'home' });
  const cleanups = [];
  if (!cat || !cat.items.length) {
    view.appendChild(emptyState('Nenhum conteúdo carregado', 'Atualize a lista ou adicione outra em Configurações.', [btn('Configurações', () => router.go('settings'), 'primary')]));
    return view;
  }

  // ---- Banner Hero ----
  const cands = heroCandidates(6);
  if (cands.length) {
    let i = 0;
    const bg = h('div', { class: 'hero-bg' });
    const title = h('h1', { class: 'hero-title' });
    const meta = h('div', { class: 'hero-meta' });
    const plot = h('p', { class: 'hero-plot' });
    const watch = btn([icon('play'), ' Assistir'], () => { const it = cands[i]; if (it.type === 'movie') play(it); else router.go('detail', { item: it }); }, 'primary', { 'data-autofocus': '' });
    const more = btn([icon('info'), ' Mais detalhes'], () => router.go('detail', { item: cands[i] }), 'ghost');
    const paint = () => {
      const it = cands[i];
      bg.style.backgroundImage = `url("${it.cover.replace(/"/g, '%22')}")`;
      title.textContent = it.name;
      meta.textContent = [it.type === 'movie' ? 'Filme' : 'Série', it.group, it.year, it.rating ? '★ ' + it.rating : ''].filter(Boolean).join('  •  ');
      plot.textContent = it.plot || '';
    };
    paint();
    const timer = setInterval(() => { if (document.getElementById('screen').scrollTop < 40) { i = (i + 1) % cands.length; paint(); } }, 10000);
    cleanups.push(() => clearInterval(timer));
    view.appendChild(h('section', { class: 'hero' }, bg, h('div', { class: 'hero-shade' }),
      h('div', { class: 'hero-content' }, title, meta, plot, h('div', { class: 'hero-actions' }, watch, more))));
  }

  // ---- Carrosséis ----
  const rows = h('div', { class: 'rows' });
  const hist = store.continueWatching();
  const add = (n) => n && rows.appendChild(n);
  add(row('Continuar Assistindo', hist, continueCard));
  add(row('Em Alta', trending(24), posterCard));
  const live = itemsOf('live');
  add(row('Canais ao Vivo', live.slice(0, 30), liveCard, () => router.go('browse', { type: 'live' }), 'live-row'));
  const movies = itemsOf('movie'), series = itemsOf('series');
  add(row('Filmes', movies.slice(0, 30), posterCard, () => router.go('browse', { type: 'movie' })));
  add(row('Séries', series.slice(0, 30), posterCard, () => router.go('browse', { type: 'series' })));
  // Mais carrosséis: maiores categorias de filmes/séries
  [...groupsOf('movie').slice(0, 4).map((g) => ['movie', g]), ...groupsOf('series').slice(0, 3).map((g) => ['series', g])]
    .filter(([, g]) => !g.locked)
    .forEach(([type, g]) => add(row(g.name, itemsOf(type, g.name).slice(0, 24), posterCard, () => router.go('browse', { type, group: g.name }))));
  view.appendChild(rows);
  cleanups.push(liveEpgTicker(view));
  view.cleanup = () => cleanups.forEach((f) => f());
  return view;
}

function emptyState(title, text, actions = []) {
  return h('div', { class: 'empty' }, h('h2', {}, title), h('p', {}, text), h('div', { class: 'empty-actions' }, actions));
}

// ======================= Ao Vivo / Filmes / Séries =======================
const TYPE_TITLE = { live: 'Canais ao Vivo', movie: 'Filmes', series: 'Séries' };

export async function browseScreen({ type, group = null }) {
  const view = h('div', { class: 'browse' });
  const cats = h('aside', { class: 'cats' });
  const content = h('main', { class: 'content' });
  let current = group; // null = Todos, '__fav' = Favoritos
  let io = null;

  const itemsFor = () => {
    if (current === '__fav') return store.state.favorites.map((id) => findById(id)).filter((i) => i && i.type === type);
    return itemsOf(type, current);
  };

  function renderCats() {
    cats.innerHTML = '';
    cats.appendChild(h('h2', { class: 'cats-title' }, TYPE_TITLE[type]));
    const mk = (label, value, locked, count) => h('button', {
      class: 'cat' + (current === value ? ' active' : ''), 'data-f': '', type: 'button',
      onclick: () => selectCat(value, locked),
    }, locked ? icon('lock') : null, h('span', { class: 'cat-name' }, label), count != null ? h('span', { class: 'cat-count' }, count) : null);
    cats.appendChild(mk('Todos', null, false));
    cats.appendChild(mk('★ Favoritos', '__fav', false));
    groupsOf(type).forEach((g) => cats.appendChild(mk(g.name, g.name, g.locked, g.count)));
  }

  async function selectCat(value, locked) {
    if (locked) {
      const ok = await pinDialog('Categoria bloqueada', { verify: (p) => parental.check(p), subtitle: 'Digite o PIN de 4 dígitos' });
      if (!ok) return;
      parental.unlock(value);
    }
    current = value;
    renderCats(); renderGrid();
    const first = content.querySelector('[data-f]');
    if (first) focus(first); else focus(cats.querySelector('.cat.active'));
  }

  function renderGrid() {
    io?.disconnect();
    content.innerHTML = '';
    const items = itemsFor();
    content.appendChild(h('h2', { class: 'content-title' }, current === '__fav' ? 'Favoritos' : (current || 'Todos'), h('small', {}, ` ${items.length} itens`)));
    if (!items.length) { content.appendChild(h('p', { class: 'muted' }, current === '__fav' ? 'Marque itens como favoritos na tela de detalhes.' : 'Nada por aqui.')); return; }
    const grid = h('div', { class: 'grid ' + (type === 'live' ? 'live-grid' : 'poster-grid') });
    const sentinel = h('div', { class: 'sentinel' });
    content.append(grid, sentinel);
    let n = 0;
    const CH = type === 'live' ? 40 : 60;
    const make = type === 'live' ? liveCard : posterCard;
    const more = () => {
      const frag = document.createDocumentFragment();
      items.slice(n, n + CH).forEach((it) => frag.appendChild(make(it)));
      n += CH; grid.appendChild(frag);
      if (n >= items.length) { io.disconnect(); sentinel.remove(); }
    };
    io = new IntersectionObserver((e) => { if (e[0].isIntersecting) more(); }, { rootMargin: '900px' });
    more(); io.observe(sentinel);
  }

  renderCats(); renderGrid();
  view.append(cats, content);
  const stopTicker = liveEpgTicker(view);
  view.cleanup = () => { io?.disconnect(); stopTicker(); };
  // Foco inicial: primeiro item do conteúdo (ou categoria ativa)
  view.querySelector = view.querySelector.bind(view);
  return view;
}

// ======================= Busca =======================
export async function searchScreen() {
  const view = h('div', { class: 'search' });
  const { wrap, input } = field('Buscar', { placeholder: 'Digite para buscar canais, filmes e séries…' });
  wrap.classList.add('search-field');
  const results = h('div', { class: 'search-results' });
  let timer;
  const run = () => {
    results.innerHTML = '';
    const q = input.value.trim();
    if (q.length < 2) { results.appendChild(h('p', { class: 'muted' }, 'Digite pelo menos 2 letras. No controle, pressione OK sobre o campo para abrir o teclado.')); return; }
    const found = search(q);
    if (!found.length) { results.appendChild(h('p', { class: 'muted' }, 'Nenhum resultado.')); return; }
    const sec = (label, type, make, cls) => {
      const arr = found.filter((i) => i.type === type);
      if (arr.length) results.append(h('h2', { class: 'content-title' }, label), h('div', { class: 'grid ' + cls }, arr.map(make)));
    };
    sec('Canais', 'live', liveCard, 'live-grid'); sec('Filmes', 'movie', posterCard, 'poster-grid'); sec('Séries', 'series', posterCard, 'poster-grid');
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  view.append(wrap, results);
  run();
  input.setAttribute('data-autofocus', '');
  return view;
}

// ======================= Detalhes (filme / série) =======================
export async function detailScreen({ item }) {
  const cat = catalog();
  const xt = cat?.xt;
  const view = h('div', { class: 'detail' });
  const art = h('div', { class: 'detail-art' }, h('span', { class: 'poster-fallback' }, initials(item.name)), item.cover ? img(item.cover) : null);
  const title = h('h1', { class: 'detail-title' }, item.name);
  const meta = h('div', { class: 'detail-meta' }, [item.type === 'movie' ? 'Filme' : 'Série', item.group, item.year, item.rating ? '★ ' + item.rating : ''].filter(Boolean).join('  •  '));
  const plot = h('p', { class: 'detail-plot' }, item.plot || '');
  const actions = h('div', { class: 'detail-actions' });
  const favBtn = btn([icon('star'), store.isFav(item.id) ? ' Remover favorito' : ' Favoritar'], () => {
    store.toggleFav(item.id);
    favBtn.lastChild.textContent = store.isFav(item.id) ? ' Remover favorito' : ' Favoritar';
  }, 'ghost');
  const body = h('div', { class: 'detail-body' });
  view.append(art, h('div', { class: 'detail-info' }, title, meta, plot, actions, body));

  if (item.type === 'movie') {
    const prog = store.getProgress(item.id);
    actions.append(
      btn([icon('play'), prog ? ' Continuar' : ' Assistir'], () => play(item), 'primary', { 'data-autofocus': '' }),
      prog ? btn('Do início', () => { store.state.history[item.id] && delete store.state.history[item.id]; play(item); }, 'ghost') : null,
      favBtn);
    if (xt && item.streamId) {
      xt.vodInfo(item.streamId).then((i) => {
        if (i.plot || i.description) plot.textContent = i.plot || i.description;
        const extra = [i.genre, i.releasedate && i.releasedate.slice(0, 4), i.duration, i.country].filter(Boolean);
        if (extra.length) meta.textContent += '  •  ' + extra.join('  •  ');
        if (i.movie_image && !item.cover) art.appendChild(img(i.movie_image));
      }).catch(() => {});
    }
    return view;
  }

  // ----- Série -----
  body.appendChild(h('div', { class: 'spinner' }));
  let episodes = [];
  try {
    if (item.episodes) episodes = item.episodes;
    else if (xt && item.seriesId) {
      const info = await xt.seriesInfo(item.seriesId);
      episodes = info.episodes;
      if (info.info.plot) plot.textContent = info.info.plot;
      if (info.info.genre) meta.textContent += '  •  ' + info.info.genre;
    }
  } catch (e) { body.innerHTML = ''; body.appendChild(h('p', { class: 'muted' }, 'Não foi possível carregar os episódios: ' + e.message)); return view; }
  body.innerHTML = '';
  if (!episodes.length) { body.appendChild(h('p', { class: 'muted' }, 'Sem episódios disponíveis.')); return view; }

  // Normaliza episódios para o player (fila completa da série)
  const queue = episodes.map((e) => ({ ...e, type: 'episode', name: `${item.name} T${e.season}E${e.ep}`, seriesName: item.name, group: item.group, cover: e.cover || item.cover }));
  const seasons = [...new Set(queue.map((e) => e.season))];
  let season = seasons[0];
  const resumeIdx = queue.findIndex((e) => store.getProgress(e.id));
  const startIdx = resumeIdx >= 0 ? resumeIdx : 0;
  if (resumeIdx >= 0) season = queue[resumeIdx].season;

  actions.append(
    btn([icon('play'), resumeIdx >= 0 ? ` Continuar T${queue[startIdx].season}E${queue[startIdx].ep}` : ' Assistir'], () => play(queue[startIdx], { queue, index: startIdx }), 'primary', { 'data-autofocus': '' }),
    favBtn);

  const seasonBar = h('div', { class: 'seasons' });
  const list = h('div', { class: 'episodes' });
  const paint = () => {
    seasonBar.innerHTML = ''; list.innerHTML = '';
    seasons.forEach((s) => seasonBar.appendChild(h('button', { class: 'chip' + (s === season ? ' active' : ''), 'data-f': '', type: 'button', onclick: () => { season = s; paint(); focus(seasonBar.querySelector('.active')); } }, 'Temporada ' + s)));
    queue.forEach((e, idx) => {
      if (e.season !== season) return;
      const p = store.getProgress(e.id);
      list.appendChild(h('button', { class: 'episode', 'data-f': '', type: 'button', onclick: () => play(e, { queue, index: idx }) },
        h('span', { class: 'ep-num' }, e.ep),
        h('span', { class: 'ep-body' }, h('span', { class: 'ep-title' }, e.title), e.plot ? h('span', { class: 'ep-plot' }, e.plot) : null,
          p ? h('span', { class: 'mini-prog inline' }, h('i', { style: { width: Math.min(100, p.pos / Math.max(1, p.dur) * 100) + '%' } })) : null),
        icon('play')));
    });
  };
  paint();
  body.append(seasonBar, list);
  return view;
}

// ======================= Adicionar lista (manual) =======================
/** Valida, baixa e salva uma lista. Retorna a lista ou null. Usado pelo formulário e pelo QR Code. */
export async function ingestList(data, { editing = null } = {}) {
  const d = { ...data };
  d.name = (d.name || '').trim() || (d.type === 'xtream' ? 'Xtream' : 'Minha lista');
  if (d.type === 'xtream') {
    d.server = normalizeServer(d.server); d.user = (d.user || '').trim(); d.pass = (d.pass || '').trim();
    if (!d.server || !d.user || !d.pass) { await infoDialog('Dados incompletos', 'Informe servidor, usuário e senha.'); return null; }
  } else {
    d.url = (d.url || '').trim();
    if (!d.url) { await infoDialog('Dados incompletos', 'Informe o link da lista M3U/M3U8.'); return null; }
    if (!/^[a-z]+:\/\//i.test(d.url)) d.url = 'http://' + d.url;
  }
  const b = busy('Baixando lista…');
  let list = editing ? store.updateList(editing.id, d) : store.addList(d);
  try {
    await refreshList(list, (p) => b.set(`Processando… ${Math.round((p || 0) * 100)}%`));
    store.setActive(list.id);
    b.set('Montando catálogo…');
    await loadCatalog(store.lists.find((l) => l.id === list.id));
    b.done();
    toast(`Lista "${d.name}" pronta!`);
    return list;
  } catch (e) {
    b.done();
    const keep = await confirmDialog('Não foi possível carregar', `${e.message}\n\nDeseja salvar a lista mesmo assim para tentar depois?`, 'Salvar assim mesmo');
    if (!keep && !editing) store.removeList(list.id);
    return keep ? list : null;
  }
}

export async function listFormScreen({ list = null, first = false } = {}) {
  const view = h('div', { class: 'form-screen' });
  const v = { type: list?.type || 'm3u', name: list?.name || '', url: list?.url || '', server: list?.server || '', user: list?.user || '', pass: list?.pass || '', epgUrl: list?.epgUrl || '' };
  const body = h('div', { class: 'form' });
  const render = () => {
    body.innerHTML = '';
    const tabs = h('div', { class: 'seg' },
      h('button', { class: 'chip' + (v.type === 'm3u' ? ' active' : ''), 'data-f': '', type: 'button', onclick: () => { v.type = 'm3u'; render(); focus(body.querySelector('.chip.active')); } }, 'Link M3U / M3U8'),
      h('button', { class: 'chip' + (v.type === 'xtream' ? ' active' : ''), 'data-f': '', type: 'button', onclick: () => { v.type = 'xtream'; render(); focus(body.querySelectorAll('.chip')[1]); } }, 'Xtream Codes'));
    const fName = field('Nome da lista', { value: v.name, placeholder: 'Ex.: Minha lista' });
    const fields = [fName];
    let fUrl, fSrv, fUser, fPass;
    if (v.type === 'm3u') { fUrl = field('Link da lista (M3U / M3U8)', { value: v.url, placeholder: 'http://servidor.com/lista.m3u', type: 'url' }); fields.push(fUrl); }
    else {
      fSrv = field('Servidor', { value: v.server, placeholder: 'http://servidor.com:8080' });
      fUser = field('Usuário', { value: v.user }); fPass = field('Senha', { value: v.pass });
      fields.push(fSrv, fUser, fPass);
    }
    const fEpg = field('Guia de programação — XMLTV (opcional)', { value: v.epgUrl, placeholder: 'http://servidor.com/epg.xml' });
    fields.push(fEpg);
    const save = btn([icon('check'), ' Salvar e carregar'], async () => {
      const data = { type: v.type, name: fName.input.value, epgUrl: fEpg.input.value.trim() };
      if (v.type === 'm3u') data.url = fUrl.input.value; else Object.assign(data, { server: fSrv.input.value, user: fUser.input.value, pass: fPass.input.value });
      Object.assign(v, data);
      const res = await ingestList(data, { editing: list });
      if (res) router.go('home', {}, { reset: true });
    }, 'primary');
    const paste = v.type === 'm3u' ? btn('Colar', async () => {
      try { const t = await navigator.clipboard.readText(); if (t) { fUrl.input.value = t.trim(); toast('Colado!'); } else toast('Área de transferência vazia'); }
      catch { toast('Não foi possível ler a área de transferência. Use o teclado.'); }
    }, 'ghost') : null;
    const cancel = btn('Cancelar', () => router.back().then((ok) => { if (!ok) router.go('home', {}, { reset: true }); }), 'ghost');
    body.append(tabs, ...fields.map((f) => f.wrap), h('div', { class: 'form-actions' }, save, paste, cancel));
  };
  render();
  view.append(h('h1', { class: 'screen-title' }, list ? 'Editar lista' : 'Adicionar lista'),
    h('p', { class: 'muted' }, 'Pressione OK sobre um campo para abrir o teclado da TV. Aceita qualquer link M3U/M3U8 ou login Xtream Codes.'), body);
  return view;
}

// ======================= Adicionar via celular (QR Code) =======================
export async function qrScreen() {
  const view = h('div', { class: 'qr-screen' });
  const canvas = h('canvas', { class: 'qr-canvas' });
  const status = h('p', { class: 'qr-status' }, 'Preparando…');
  const urlText = h('p', { class: 'qr-url' });
  const steps = h('ol', { class: 'qr-steps' },
    h('li', {}, 'Conecte o celular na mesma rede Wi-Fi da TV.'),
    h('li', {}, 'Aponte a câmera para o QR Code.'),
    h('li', {}, 'Cole o link M3U ou dados Xtream e toque em Enviar.'));
  view.append(
    h('div', { class: 'qr-left' }, h('h1', { class: 'screen-title' }, 'Adicionar lista via celular'), steps, urlText, status,
      h('div', { class: 'form-actions' }, btn('Digitar no controle', () => router.go('listform', {}, { replace: true }), 'ghost', { 'data-autofocus': '' }))),
    h('div', { class: 'qr-box' }, canvas));

  let stop = () => {};
  const token = Math.random().toString(36).slice(2, 10);
  let done = false;
  const onData = async (d) => {
    if (done) return; done = true;
    status.textContent = 'Lista recebida! Carregando…';
    const list = await ingestList(d);
    if (list) router.go('home', {}, { reset: true }); else done = false;
  };

  (async () => {
    const P = nativePlugin('PhoneBridge');
    if (P) {   // Modo 1 (padrão no Android TV): a própria TV serve a página na rede local
      try {
        const info = await P.start({ token });
        const url = `http://${info.ip}:${info.port}/?k=${token}`;
        const sub = await P.addListener('listReceived', onData);
        stop = () => { sub.remove(); P.stop().catch(() => {}); };
        if (canvas) { canvas.style.display = ''; if (canvas.parentElement) canvas.parentElement.style.display = ''; }
        drawQR(canvas, url); urlText.textContent = url; status.textContent = 'Aguardando o celular…';
        return;
      } catch (e) { console.warn('[qr] servidor local falhou', e); }
    }
    const relay = (store.settings.relayUrl || '').replace(/\/+$/, '');
    if (relay) {  // Modo 2: servidor relay (Node) — funciona mesmo fora da mesma rede
      try {
        const { code } = await (await fetch(relay + '/api/session', { method: 'POST' })).json();
        const ctl = new AbortController();
        stop = () => ctl.abort();
        const url = `${relay}/p/${code}`;
        if (canvas) { canvas.style.display = ''; if (canvas.parentElement) canvas.parentElement.style.display = ''; }
        drawQR(canvas, url); urlText.textContent = url; status.textContent = 'Aguardando o celular…';
        while (!ctl.signal.aborted && !done) {
          try {
            const r = await fetch(`${relay}/api/poll/${code}`, { signal: ctl.signal });
            if (r.status === 200) { onData(await r.json()); break; }
            if (r.status === 404) throw new Error('sessão expirada');
          } catch (e) { if (ctl.signal.aborted) return; await new Promise((res) => setTimeout(res, 2500)); }
        }
        return;
      } catch (e) { status.textContent = 'Falha ao contatar o relay: ' + e.message; return; }
    }
      if (canvas) { canvas.style.display = 'none'; if (canvas.parentElement) canvas.parentElement.style.display = 'none'; }
    status.textContent = 'Servidor local indisponível neste dispositivo. Configure um relay em Configurações → Avançado, ou use a digitação manual.';
  })();

  view.cleanup = () => { done = true; stop(); };
  return view;
}

// ======================= Boas-vindas (sem listas) =======================
export async function welcomeScreen() {
  return h('div', { class: 'welcome' },
    h('div', { class: 'brand-big' }, 'JULLYN ', h('b', {}, 'BR')),
    h('p', { class: 'welcome-text' }, 'Bem-vindo! Adicione sua lista para começar a assistir.'),
    h('div', { class: 'welcome-actions' },
      btn([icon('qr'), ' Adicionar via celular (QR Code)'], () => router.go('qr'), 'primary', { 'data-autofocus': '' }),
      btn([icon('edit'), ' Digitar manualmente'], () => router.go('listform', { first: true }), 'ghost')));
}
