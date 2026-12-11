// main.js — Inicialização: barra superior, rotas, tecla Voltar, carregamento da lista ativa e auto-atualização.

import { injectIcons } from './icons.js';
import { initNav, Nav, focus } from './nav.js';
import { router } from './router.js';
import { store } from './store.js';
import { loadCatalog, autoUpdateLists, parental } from './catalog.js';
import { h, icon, busy, confirmDialog, infoDialog } from './ui.js';
import { homeScreen, browseScreen, searchScreen, detailScreen, listFormScreen, qrScreen, welcomeScreen } from './screens.js';
import { settingsScreen } from './settings.js';
import { nativePlugin } from './native.js';

injectIcons();
initNav();

// ---------- Rotas ----------
router.register('home', homeScreen);
router.register('browse', browseScreen);
router.register('search', searchScreen);
router.register('detail', detailScreen);
router.register('settings', settingsScreen);
router.register('listform', listFormScreen);
router.register('qr', qrScreen);
router.register('welcome', welcomeScreen);

// ---------- Barra superior (estilo Netflix) ----------
const NAV = [
  { id: 'home', label: 'Início', ic: 'home', route: ['home', {}] },
  { id: 'live', label: 'Ao Vivo', ic: 'tv', route: ['browse', { type: 'live' }] },
  { id: 'movie', label: 'Filmes', ic: 'film', route: ['browse', { type: 'movie' }] },
  { id: 'series', label: 'Séries', ic: 'series', route: ['browse', { type: 'series' }] },
  { id: 'search', label: 'Buscar', ic: 'search', route: ['search', {}] },
  { id: 'settings', label: 'Ajustes', ic: 'gear', route: ['settings', {}] },
];
const navEl = document.getElementById('nav');
navEl.appendChild(h('div', { class: 'brand' }, 'JULLYN ', h('b', {}, 'BR')));
const navItems = h('nav', { class: 'nav-items' }, NAV.map((n) =>
  h('button', { class: 'nav-item', 'data-f': '', 'data-id': n.id, type: 'button', onclick: () => router.go(n.route[0], n.route[1], { reset: true }) }, icon(n.ic), h('span', {}, n.label))));
navEl.appendChild(navItems);

document.addEventListener('routechange', (e) => {
  const { name, params } = e.detail;
  const id = name === 'browse' ? params.type : name === 'detail' ? '' : name;
  navItems.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
  document.body.classList.toggle('no-nav', name === 'welcome' || name === 'qr' || name === 'listform');
  document.getElementById('screen').scrollTop = 0;
});

// Barra superior fica opaca quando a página está rolada (legibilidade sobre o conteúdo)
document.getElementById('screen').addEventListener('scroll', (e) => document.body.classList.toggle('scrolled', e.target.scrollTop > 30), { passive: true });

// ---------- Botão Voltar ----------
Nav.onBack(async () => {
  if (router.depth > 1) { await router.back(); return true; }
  if (router.current?.name !== 'home' && store.lists.length) { router.go('home', {}, { reset: true }); return true; }
  const exit = await confirmDialog('Sair', 'Deseja sair do Jullyn Br?', 'Sair');
  if (exit) { const App = nativePlugin('App'); if (App?.exitApp) App.exitApp(); else window.close(); }
  return true;
});
// Android: o botão Voltar do controle chega pelo plugin @capacitor/app
nativePlugin('App')?.addListener('backButton', () => { if (!Nav.back()) nativePlugin('App').exitApp(); });

// Ao sair do app, categorias liberadas voltam a ficar bloqueadas
document.addEventListener('visibilitychange', () => { if (document.hidden) parental.relockAll(); });

// ---------- Boot ----------
async function boot() {
  if (!store.lists.length) return router.go('welcome', {}, { reset: true });
  const b = busy('Carregando sua lista…');
  try {
    await loadCatalog(store.activeList, { onProgress: (p) => b.set(`Processando lista… ${Math.round((p || 0) * 100)}%`) });
  } catch (e) {
    b.done();
    await infoDialog('Não foi possível carregar a lista', e.message + '\n\nVerifique a conexão ou edite a lista em Ajustes.');
    return router.go('home', {}, { reset: true });
  }
  b.done();
  await router.go('home', {}, { reset: true });
  setTimeout(() => autoUpdateLists(), 8000); // atualização automática em segundo plano
}
boot();

// Esconde a splash depois do primeiro desenho
requestAnimationFrame(() => document.getElementById('splash')?.classList.add('gone'));
