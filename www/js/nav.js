// nav.js — Navegação espacial por controle remoto (D-Pad) + pilha do botão Voltar.
// Qualquer elemento com o atributo [data-f] é focável. Funciona junto com toque/mouse.

const KEYMAP = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  Enter: 'enter', NumpadEnter: 'enter', Select: 'enter', ' ': null,
  Escape: 'back', Backspace: 'back', GoBack: 'back', BrowserBack: 'back',
  MediaPlayPause: 'playpause', MediaPlay: 'play', MediaPause: 'pause', MediaStop: 'stop',
  MediaTrackNext: 'next', MediaTrackPrevious: 'prev', MediaFastForward: 'ff', MediaRewind: 'rw',
  ChannelUp: 'chup', ChannelDown: 'chdown', PageUp: 'chup', PageDown: 'chdown',
};
// keyCodes de TVs (Tizen / webOS / Android) quando "key" vem vazio
const CODEMAP = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter', 23: 'enter',
  4: 'back', 27: 'back', 8: 'back', 10009: 'back', 461: 'back',
  415: 'play', 19: 'pause', 413: 'stop', 417: 'ff', 412: 'rw', 85: 'playpause', 179: 'playpause',
  427: 'chup', 428: 'chdown',
};

let scope = document.body;               // área onde o foco pode se mover (modais restringem)
const scopes = [];
const backStack = [];
const keyHandlers = [];                   // handlers globais de teclas (player usa)

export const Nav = {
  /** Restringe a navegação a um container (ex.: modal). Retorna função para remover. */
  pushScope(el) {
    const prev = scope;
    scopes.push(prev); scope = el;
    return () => {
      scope = prev;
      const i = scopes.lastIndexOf(prev);
      if (i >= 0) scopes.splice(i, 1);
    };
  },
  /** Registra handler do botão Voltar (LIFO). Deve retornar true se consumiu o evento. */
  onBack(fn) { backStack.push(fn); return () => { const i = backStack.indexOf(fn); if (i >= 0) backStack.splice(i, 1); }; },
  /** Registra handler de teclas; recebe (action, event). Retorne true para consumir. */
  onKey(fn) { keyHandlers.unshift(fn); return () => { const i = keyHandlers.indexOf(fn); if (i >= 0) keyHandlers.splice(i, 1); }; },
  back() { for (let i = backStack.length - 1; i >= 0; i--) { if (backStack[i]() !== false) return true; } return false; },
  focus,
  focusFirst(container = scope, selector) {
    const list = focusables(container);
    const el = (selector && container.querySelector(selector)) || list[0];
    if (el) focus(el);
    return el;
  },
};

const isVisible = (el) => {
  if (el.disabled || el.hasAttribute('hidden')) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  return getComputedStyle(el).visibility !== 'hidden';
};
const focusables = (root) => [...root.querySelectorAll('[data-f]')].filter(isVisible);

export function focus(el, { scroll = true } = {}) {
  if (!el) return;
  el.focus({ preventScroll: true });
  if (scroll) {
    // Linhas horizontais centralizam o card; a página rola o mínimo necessário na vertical.
    el.scrollIntoView({ block: 'nearest', inline: el.closest('.row-scroll') ? 'center' : 'nearest', behavior: 'auto' });
    const row = el.closest('.row');
    if (row) {
      const root = document.scrollingElement || document.documentElement;
      const pane = el.closest('.screen');
      const r = row.getBoundingClientRect();
      const target = pane || root;
      const vh = window.innerHeight;
      if (r.top < 120 || r.bottom > vh - 20) target.scrollBy({ top: r.top - vh * 0.28, behavior: 'auto' });
    }
  }
}

function pickNext(from, dir, cands) {
  const a = from.getBoundingClientRect();
  const ac = { x: a.left + a.width / 2, y: a.top + a.height / 2 };
  let best = null, bestScore = Infinity;
  for (const el of cands) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const bc = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    let prim, sec;
    if (dir === 'left') { if (bc.x >= ac.x - 2) continue; prim = Math.max(0, a.left - b.right); sec = Math.abs(bc.y - ac.y); }
    else if (dir === 'right') { if (bc.x <= ac.x + 2) continue; prim = Math.max(0, b.left - a.right); sec = Math.abs(bc.y - ac.y); }
    else if (dir === 'up') { if (bc.y >= ac.y - 2) continue; prim = Math.max(0, a.top - b.bottom); sec = Math.abs(bc.x - ac.x); }
    else { if (bc.y <= ac.y + 2) continue; prim = Math.max(0, b.top - a.bottom); sec = Math.abs(bc.x - ac.x); }
    // Penaliza fortemente candidatos fora do eixo (mantém o movimento "reto").
    const score = prim + sec * (dir === 'left' || dir === 'right' ? 3 : 1.4);
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

function move(dir) {
  const cands = focusables(scope);
  if (!cands.length) return;
  let cur = document.activeElement;
  if (!cur || !scope.contains(cur) || !cur.hasAttribute('data-f')) {
    cur = cur && cur.closest && cur.closest('[data-f]');
    if (!cur || !scope.contains(cur)) { focus(cands[0]); return; }
  }
  const next = pickNext(cur, dir, cands);
  if (next) focus(next);
}

let lastT = 0;
function onKeyDown(e) {
  let action = KEYMAP[e.key] !== undefined ? KEYMAP[e.key] : CODEMAP[e.keyCode];
  // Teclas numéricas do controle (0-9) — usadas no PIN do controle parental
  if (!action && /^[0-9]$/.test(e.key)) action = 'digit';
  if (!action) return;

  const tag = document.activeElement && document.activeElement.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA';
  // Em campos de texto, setas esquerda/direita, dígitos e Enter pertencem ao campo (Enter abre o teclado).
  if (typing && (action === 'left' || action === 'right' || action === 'enter' || action === 'digit')) return;

  for (const h of keyHandlers) { if (h(action, e) === true) { e.preventDefault(); return; } }

  const now = performance.now();
  if (now - lastT < 45 && (action === 'left' || action === 'right' || action === 'up' || action === 'down')) { e.preventDefault(); return; }
  lastT = now;

  if (action === 'back') { if (Nav.back()) e.preventDefault(); return; }
  if (action === 'enter') {
    const el = document.activeElement;
    if (el && el.hasAttribute && el.hasAttribute('data-f') && el.tagName !== 'BUTTON' && el.tagName !== 'A') { e.preventDefault(); el.click(); }
    return;
  }
  if (['left', 'right', 'up', 'down'].includes(action)) { e.preventDefault(); move(action); }
}

export function initNav() {
  document.addEventListener('keydown', onKeyDown, true);
  // O botão Voltar físico do Android chega pelo plugin @capacitor/app (ver main.js).
  window.__jbBack = () => Nav.back();
}
