// ui.js — Helpers de interface: criação de DOM, toast, diálogos, PIN pad e seletores. Tudo navegável por D-Pad.

import { Nav, focus } from './nav.js';

/** Criador de elementos. h('div', {class:'x', onclick}, filhos...) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (Array.isArray(c)) c.forEach(add);
    else if (c instanceof Node) el.appendChild(c);
    else if (c !== undefined && c !== null && c !== false) el.appendChild(document.createTextNode(String(c)));
  };
  children.forEach(add);
  return el;
}

/** Botão focável (D-Pad + toque). */
export const btn = (label, onclick, cls = '', extra = {}) =>
  h('button', { class: 'btn ' + cls, 'data-f': '', type: 'button', onclick, ...extra }, label);

export const icon = (name) => h('span', { class: 'ic ic-' + name, 'aria-hidden': 'true' });

// ---------- Toast ----------
let toastTimer;
export function toast(msg, ms = 3200) {
  const root = document.getElementById('toast');
  root.textContent = msg;
  root.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => root.classList.remove('show'), ms);
}

// ---------- Diálogo base ----------
/**
 * Abre um modal. Retorna { close, el }. `content` são nós; `actions` = [{label, cls, onclick}].
 * O foco fica preso no modal e o Voltar fecha.
 */
export function dialog({ title, content = [], actions = [], wide = false, onClose, focusSelector }) {
  const root = document.getElementById('modal-root');
  const prevFocus = document.activeElement;
  const box = h('div', { class: 'dialog' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' },
    title ? h('h2', { class: 'dialog-title' }, title) : null,
    h('div', { class: 'dialog-body' }, content),
    actions.length ? h('div', { class: 'dialog-actions' }, actions.map((a) => btn(a.label, () => { a.onclick?.(api); }, a.cls || ''))) : null);
  const overlay = h('div', { class: 'overlay' }, box);
  root.appendChild(overlay);

  const popScope = Nav.pushScope(overlay);
  const popBack = Nav.onBack(() => { api.close(); return true; });
  let closed = false;
  const api = {
    el: box,
    close(result) {
      if (closed) return; closed = true;
      popBack(); popScope(); overlay.remove();
      if (prevFocus && document.contains(prevFocus)) focus(prevFocus, { scroll: false });
      onClose?.(result);
    },
  };
  requestAnimationFrame(() => Nav.focusFirst(overlay, focusSelector));
  return api;
}

export const confirmDialog = (title, message, okLabel = 'Confirmar', danger = false) =>
  new Promise((resolve) => {
    dialog({
      title, content: [h('p', { class: 'dialog-text' }, message)],
      actions: [
        { label: 'Cancelar', cls: 'ghost', onclick: (d) => { resolve(false); d.close(); } },
        { label: okLabel, cls: danger ? 'danger' : 'primary', onclick: (d) => { resolve(true); d.close(); } },
      ],
      onClose: () => resolve(false),
    });
  });

export const infoDialog = (title, lines) =>
  new Promise((resolve) => dialog({
    title, content: (Array.isArray(lines) ? lines : [lines]).map((l) => h('p', { class: 'dialog-text' }, l)),
    actions: [{ label: 'OK', cls: 'primary', onclick: (d) => d.close() }], onClose: resolve,
  }));

/** Lista de opções (seletor). options = [{label, value, hint}] */
export const chooseDialog = (title, options, current) =>
  new Promise((resolve) => {
    const list = h('div', { class: 'choice-list' }, options.map((o) =>
      h('button', {
        class: 'choice' + (o.value === current ? ' active' : ''), 'data-f': '', type: 'button',
        onclick: () => { resolve(o.value); d.close(); },
      }, h('span', { class: 'choice-label' }, o.label), o.hint ? h('span', { class: 'choice-hint' }, o.hint) : null)));
    const d = dialog({ title, content: [list], onClose: () => resolve(undefined), focusSelector: '.choice.active' });
  });

/** Entrada de texto. Em TV, OK sobre o campo abre o teclado na tela; também aceita colar. */
export const promptDialog = (title, { value = '', placeholder = '', type = 'text', okLabel = 'Salvar' } = {}) =>
  new Promise((resolve) => {
    const input = h('input', { class: 'input', 'data-f': '', type, value, placeholder, autocomplete: 'off', spellcheck: 'false' });
    const submit = (d) => { resolve(input.value); d.close(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(d); } });
    const d = dialog({
      title, content: [input],
      actions: [
        { label: 'Cancelar', cls: 'ghost', onclick: (x) => { resolve(null); x.close(); } },
        { label: okLabel, cls: 'primary', onclick: submit },
      ],
      onClose: () => resolve(null),
    });
  });

/** Campo rotulado para formulários. Retorna { wrap, input }. */
export function field(label, { value = '', placeholder = '', type = 'text', hint = '' } = {}) {
  const input = h('input', { class: 'input', 'data-f': '', type, value, placeholder, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
  const wrap = h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('span', { class: 'field-hint' }, hint) : null);
  return { wrap, input };
}

// ---------- PIN pad (4 dígitos) ----------
/**
 * Pede/cria PIN. verify(pin) => boolean: se informado, só resolve com true quando correto.
 * Aceita teclado numérico do controle e o keypad na tela. Resolve com o PIN digitado ou null.
 */
export const pinDialog = (title, { verify, subtitle = '' } = {}) =>
  new Promise((resolve) => {
    let pin = '';
    const dots = h('div', { class: 'pin-dots' }, [0, 1, 2, 3].map(() => h('span', { class: 'pin-dot' })));
    const msg = h('p', { class: 'pin-msg' }, subtitle);
    const paint = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < pin.length));
    const press = async (digit) => {
      if (pin.length >= 4) return;
      pin += digit; paint();
      if (pin.length === 4) {
        if (!verify || verify(pin)) { const p = pin; resolve(p); d.close(); }
        else { msg.textContent = 'PIN incorreto'; dots.classList.add('shake'); setTimeout(() => dots.classList.remove('shake'), 400); pin = ''; setTimeout(paint, 250); }
      }
    };
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
    const pad = h('div', { class: 'pin-pad' }, keys.map((k) =>
      h('button', {
        class: 'pin-key', 'data-f': '', type: 'button',
        onclick: () => {
          if (k === '⌫') { pin = pin.slice(0, -1); paint(); }
          else if (k === 'OK') { /* confirmação é automática ao completar 4 dígitos */ }
          else press(k);
        },
      }, k)));
    const off = Nav.onKey((action, e) => {
      if (action === 'digit') { press(e.key); return true; }
      if (e.key === 'Backspace' && pin.length) { pin = pin.slice(0, -1); paint(); return true; } // apaga dígito; PIN vazio => Voltar fecha
      return false;
    });
    const d = dialog({ title, content: [dots, msg, pad], onClose: () => { off(); resolve(null); }, focusSelector: '.pin-key' });
  });

/** Spinner de carregamento em tela cheia (retorna função para remover). */
export function busy(text = 'Carregando…') {
  const root = document.getElementById('modal-root');
  const el = h('div', { class: 'overlay busy' }, h('div', { class: 'spinner' }), h('p', { class: 'busy-text' }, text));
  root.appendChild(el);
  return { set(t) { el.querySelector('.busy-text').textContent = t; }, done() { el.remove(); } };
}

export const fmtTime = (s) => {
  if (!isFinite(s)) return '--:--';
  s = Math.max(0, Math.floor(s));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
};
export const fmtClock = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
