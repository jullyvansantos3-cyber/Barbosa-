// router.js — Roteador simples com pilha de histórico, restauração de foco/scroll e limpeza de telas.

import { Nav, focus } from './nav.js';

const routes = {};
const stack = [];            // { name, params, focusIdx, scroll }
let currentView = null;
let token = 0;               // evita render fora de ordem em navegações rápidas

const screenEl = () => document.getElementById('screen');
const focusables = () => [...screenEl().querySelectorAll('[data-f]')];

export const router = {
  register(name, fn) { routes[name] = fn; },
  get current() { return stack[stack.length - 1]; },
  get depth() { return stack.length; },

  /** Navega. opts.replace troca a rota atual; opts.reset limpa o histórico. */
  async go(name, params = {}, opts = {}) {
    const cur = stack[stack.length - 1];
    if (cur) {
      cur.focusIdx = focusables().indexOf(document.activeElement);
      cur.scroll = screenEl().scrollTop;
    }
    if (opts.reset) stack.length = 0;
    else if (opts.replace) stack.pop();
    stack.push({ name, params, focusIdx: -1, scroll: 0 });
    await render(false);
  },

  async back() {
    if (stack.length <= 1) return false;
    stack.pop();
    await render(true);
    return true;
  },
  /** Re-renderiza a rota atual (ex.: depois de mudar configurações). */
  refresh() { return render(true); },
};

async function render(restore) {
  const my = ++token;
  const entry = stack[stack.length - 1];
  const root = screenEl();
  try { currentView?.cleanup?.(); } catch (e) { console.warn(e); }
  currentView = null;
  const fn = routes[entry.name];
  if (!fn) { root.textContent = 'Tela não encontrada: ' + entry.name; return; }
  let view;
  try { view = await fn(entry.params); }
  catch (e) { console.error(e); view = document.createTextNode('Erro ao abrir a tela: ' + e.message); }
  if (my !== token) return;
  root.innerHTML = '';
  root.appendChild(view);
  currentView = view;
  document.dispatchEvent(new CustomEvent('routechange', { detail: entry }));
  requestAnimationFrame(() => {
    const list = focusables();
    if (restore && entry.focusIdx >= 0 && list[entry.focusIdx]) { focus(list[entry.focusIdx], { scroll: false }); root.scrollTop = entry.scroll; }
    else { root.scrollTop = 0; const first = view.querySelector?.('[data-autofocus]') || list[0]; if (first) focus(first, { scroll: false }); }
  });
}
