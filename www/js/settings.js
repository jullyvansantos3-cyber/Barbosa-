// settings.js — Configurações: listas, atualização/EPG, controle parental, reprodução, avançado e sistema.

import { h, btn, icon, toast, busy, dialog, confirmDialog, infoDialog, chooseDialog, promptDialog, pinDialog } from './ui.js';
import { store, cache, clearAllCache, DEFAULT_SETTINGS } from './store.js';
import { router } from './router.js';
import { catalog, loadCatalog, refreshList, parental } from './catalog.js';
import { loadEpg, epgReady } from './epg.js';
import { EXTERNAL_PLAYERS } from './player.js';
import { focus } from './nav.js';

export const APP_VERSION = '1.0.0';
let settingsUnlocked = false; // com controle parental ativo, o PIN é pedido uma vez por visita às Configurações

const onOff = (b) => (b ? 'Ligado' : 'Desligado');
const ago = (t) => {
  if (!t) return 'nunca atualizada';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'agora há pouco';
  if (m < 60) return `há ${m} min`;
  if (m < 1440) return `há ${Math.round(m / 60)} h`;
  return `há ${Math.round(m / 1440)} d`;
};

async function askNewPin() {
  const a = await pinDialog('Criar PIN', { subtitle: 'Escolha 4 dígitos' });
  if (!a) return null;
  const b = await pinDialog('Confirmar PIN', { subtitle: 'Digite o mesmo PIN novamente' });
  if (!b) return null;
  if (a !== b) { await infoDialog('PINs diferentes', 'Os PINs não conferem. Tente novamente.'); return null; }
  return a;
}

// ---------- Ações sobre listas ----------
async function listActions(list) {
  const act = await chooseDialog(list.name, [
    { label: 'Usar esta lista', value: 'use', hint: store.activeList?.id === list.id ? 'ativa' : '' },
    { label: 'Atualizar agora', value: 'update' },
    { label: 'Editar', value: 'edit' },
    { label: 'Excluir', value: 'delete' },
  ]);
  if (!act) return;
  if (act === 'edit') return router.go('listform', { list });
  if (act === 'use') {
    const b = busy('Carregando lista…');
    try { store.setActive(list.id); await loadCatalog(list); toast('Lista ativa: ' + list.name); }
    catch (e) { await infoDialog('Erro', e.message); }
    b.done(); return router.refresh();
  }
  if (act === 'update') {
    const b = busy('Atualizando…');
    try {
      await refreshList(list, (p) => b.set(`Processando… ${Math.round((p || 0) * 100)}%`));
      if (store.activeList?.id === list.id) await loadCatalog(store.activeList);
      toast('Lista atualizada!');
    } catch (e) { await infoDialog('Falha ao atualizar', e.message); }
    b.done(); return router.refresh();
  }
  if (act === 'delete') {
    if (!(await confirmDialog('Excluir lista', `Excluir "${list.name}"? Essa ação não pode ser desfeita.`, 'Excluir', true))) return;
    const wasActive = store.activeList?.id === list.id;
    store.removeList(list.id);
    if (!store.lists.length) return router.go('welcome', {}, { reset: true });
    if (wasActive) { const b = busy('Carregando…'); try { await loadCatalog(store.activeList); } catch {} b.done(); }
    router.refresh();
  }
}

// ---------- Controle parental ----------
async function parentalGuard() {
  if (!parental.enabled || settingsUnlocked) return true;
  const ok = await pinDialog('Controle parental', { verify: (p) => parental.check(p), subtitle: 'Digite o PIN' });
  if (ok) settingsUnlocked = true;
  return !!ok;
}

async function lockedCategoriesDialog() {
  const cat = catalog();
  if (!cat) return toast('Carregue uma lista primeiro.');
  const names = new Map(); // nome -> tipos
  const LABEL = { live: 'Ao vivo', movie: 'Filmes', series: 'Séries' };
  for (const t of ['live', 'movie', 'series']) cat.groups[t].forEach((_, g) => names.set(g, [...(names.get(g) || []), LABEL[t]]));
  const list = h('div', { class: 'choice-list' });
  const paint = () => {
    list.innerHTML = '';
    [...names].forEach(([g, types]) => {
      const on = store.parental.locked.includes(g);
      list.appendChild(h('button', {
        class: 'choice' + (on ? ' active' : ''), 'data-f': '', type: 'button',
        onclick: (e) => { store.toggleLockedCategory(g); e.currentTarget.classList.toggle('active'); e.currentTarget.querySelector('.choice-hint').textContent = (store.parental.locked.includes(g) ? '🔒 ' : '') + types.join(', '); },
      }, h('span', { class: 'choice-label' }, g), h('span', { class: 'choice-hint' }, (on ? '🔒 ' : '') + types.join(', '))));
    });
  };
  paint();
  dialog({ title: 'Categorias bloqueadas', wide: true, content: [h('p', { class: 'dialog-text' }, 'OK alterna o bloqueio. Categorias bloqueadas exigem o PIN para abrir.'), list], actions: [{ label: 'Concluir', cls: 'primary', onclick: (d) => { d.close(); router.refresh(); } }] });
}

// ---------- Tela ----------
export async function settingsScreen() {
  const S = store.settings;
  const view = h('div', { class: 'settings' });
  const row = (label, value, onclick, desc) => h('button', { class: 'set-row', 'data-f': '', type: 'button', onclick },
    h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, label), desc ? h('span', { class: 'set-desc' }, desc) : null),
    h('span', { class: 'set-value' }, value));
  const sec = (title, ...rows) => h('section', { class: 'set-sec' }, h('h2', {}, title), ...rows.filter(Boolean));
  const setAndRefresh = (k, v) => { store.set(k, v); router.refresh(); };

  // 1) Listas
  const listRows = store.lists.map((l) => row(
    (store.activeList?.id === l.id ? '● ' : '') + l.name,
    `${l.type === 'xtream' ? 'Xtream' : 'M3U'} · ${l.count ?? '?'} itens · ${ago(l.updatedAt)}`,
    () => listActions(l)));
  view.appendChild(sec('Listas',
    ...listRows,
    row('Adicionar lista (digitar)', '›', () => router.go('listform', {})),
    row('Adicionar via celular (QR Code)', '›', () => router.go('qr'))));

  // 2) Atualização e EPG
  view.appendChild(sec('Atualização e Guia (EPG)',
    row('Atualizar listas automaticamente', onOff(S.autoUpdate), () => setAndRefresh('autoUpdate', !S.autoUpdate)),
    row('Intervalo de atualização', `a cada ${S.autoUpdateHours} h`, async () => {
      const v = await chooseDialog('Intervalo', [6, 12, 24, 48, 168].map((n) => ({ label: n === 168 ? 'Semanal' : `A cada ${n} horas`, value: n })), S.autoUpdateHours);
      if (v) setAndRefresh('autoUpdateHours', v);
    }),
    row('URL do EPG (XMLTV) global', S.epgUrl ? 'definida' : 'automático', async () => {
      const v = await promptDialog('URL do XMLTV', { value: S.epgUrl, placeholder: 'http://servidor.com/epg.xml (vazio = automático)' });
      if (v !== null) setAndRefresh('epgUrl', v.trim());
    }, 'Vazio: usa o EPG do servidor Xtream ou o da própria lista M3U.'),
    row('Atualizar EPG agora', epgReady() ? 'EPG carregado' : 'sem dados', async () => {
      const l = store.activeList, c = catalog();
      const url = l?.epgUrl || S.epgUrl || c?.epgUrl;
      if (!url) return infoDialog('EPG', 'Nenhuma URL de EPG disponível para a lista ativa. Informe uma acima.');
      const b = busy('Baixando guia de programação…');
      const ok = await loadEpg(l.id, url, { force: true });
      b.done(); toast(ok ? 'EPG atualizado!' : 'Não foi possível carregar o EPG.'); router.refresh();
    }),
    row('Atualizar lista ativa agora', '›', async () => {
      const l = store.activeList;
      if (!l) return;
      const b = busy('Atualizando…');
      try {
        await refreshList(l, (p) => b.set(`Processando… ${Math.round((p || 0) * 100)}%`));
        await loadCatalog(store.activeList);
        toast('Lista atualizada!');
      } catch (e) { await infoDialog('Falha ao atualizar', e.message); }
      b.done(); router.refresh();
    })));

  // 3) Controle parental
  view.appendChild(sec('Controle parental',
    row('Controle parental', onOff(parental.enabled), async () => {
      if (!(await parentalGuard())) return;
      if (parental.enabled) { store.setParental({ enabled: false }); toast('Controle parental desativado'); }
      else {
        let pin = store.parental.pin;
        if (!pin) { pin = await askNewPin(); if (!pin) return; store.setParental({ pin }); }
        store.setParental({ enabled: true }); settingsUnlocked = true; toast('Controle parental ativado');
      }
      router.refresh();
    }),
    row('Alterar PIN', store.parental.pin ? '••••' : 'não definido', async () => {
      if (!(await parentalGuard())) return;
      const pin = await askNewPin(); if (pin) { store.setParental({ pin }); toast('PIN alterado'); }
    }),
    row('Categorias bloqueadas', `${store.parental.locked.length} bloqueadas`, async () => { if (await parentalGuard()) lockedCategoriesDialog(); },
      'Bloqueie categorias adultas ou impróprias; elas pedem PIN para abrir.')));

  // 4) Reprodução
  const extName = EXTERNAL_PLAYERS.find((p) => p.value === S.externalPackage)?.label || 'Escolher sempre';
  view.appendChild(sec('Reprodução',
    row('Player', S.player === 'internal' ? 'Interno' : 'Externo', async () => {
      const v = await chooseDialog('Player padrão', [{ label: 'Interno (Jullyn Br)', value: 'internal' }, { label: 'Externo (VLC / MX Player)', value: 'external' }], S.player);
      if (v) setAndRefresh('player', v);
    }),
    row('Player externo preferido', extName, async () => {
      const v = await chooseDialog('Player externo', EXTERNAL_PLAYERS, S.externalPackage);
      if (v !== undefined) setAndRefresh('externalPackage', v);
    }),
    row('Tamanho do buffer', { small: 'Pequeno', normal: 'Normal', large: 'Grande' }[S.buffer], async () => {
      const v = await chooseDialog('Buffer', [
        { label: 'Pequeno', value: 'small', hint: 'menos atraso, mais travadas em redes ruins' },
        { label: 'Normal', value: 'normal', hint: 'equilibrado' },
        { label: 'Grande', value: 'large', hint: 'mais estável em conexões lentas' }], S.buffer);
      if (v) setAndRefresh('buffer', v);
    }),
    row('Formato padrão (canais Xtream)', S.streamFormat === 'm3u8' ? 'HLS (.m3u8)' : 'MPEG-TS (.ts)', async () => {
      const v = await chooseDialog('Formato de stream', [{ label: 'HLS (.m3u8)', value: 'm3u8', hint: 'melhor compatibilidade' }, { label: 'MPEG-TS (.ts)', value: 'ts', hint: 'troca de canal mais rápida' }], S.streamFormat);
      if (v) setAndRefresh('streamFormat', v);
    }),
    row('Proporção de tela padrão', { fit: 'Ajustar', fill: 'Preencher', stretch: 'Esticar' }[S.aspect], async () => {
      const v = await chooseDialog('Proporção', [{ label: 'Ajustar', value: 'fit' }, { label: 'Preencher', value: 'fill' }, { label: 'Esticar', value: 'stretch' }], S.aspect);
      if (v) setAndRefresh('aspect', v);
    })));

  // 5) Avançado
  view.appendChild(sec('Avançado',
    row('Servidor relay (QR Code)', S.relayUrl || 'não configurado', async () => {
      const v = await promptDialog('URL do relay', { value: S.relayUrl, placeholder: 'https://meu-relay.exemplo.com' });
      if (v !== null) setAndRefresh('relayUrl', v.trim());
    }, 'Opcional. No Android TV o QR Code usa a rede local e não precisa de relay.')));

  // 6) Sistema
  const usage = await cache.usage();
  view.appendChild(sec('Sistema',
    row('Limpar cache', `${(usage / 1048576).toFixed(1)} MB`, async () => {
      if (!(await confirmDialog('Limpar cache', 'Apaga catálogos e EPG em cache e o "Continuar assistindo". Suas listas e configurações são mantidas.', 'Limpar', true))) return;
      const b = busy('Limpando…');
      await clearAllCache();
      try { if (store.activeList) await loadCatalog(store.activeList, { force: true }); } catch {}
      b.done(); toast('Cache limpo!'); router.refresh();
    }),
    row('Restaurar configurações padrão', '›', async () => {
      if (!(await confirmDialog('Restaurar', 'Volta as configurações de reprodução e atualização ao padrão. As listas não são apagadas.', 'Restaurar'))) return;
      Object.entries(DEFAULT_SETTINGS).forEach(([k, v]) => store.set(k, v)); toast('Configurações restauradas'); router.refresh();
    }),
    row('Sobre o Jullyn Br', 'v' + APP_VERSION, () => infoDialog('Jullyn Br', [
      `Versão ${APP_VERSION}`,
      `Listas: ${store.lists.length} · Itens na lista ativa: ${catalog()?.items.length ?? 0}`,
      'Player IPTV para Android TV / Google TV. O app não inclui nem fornece conteúdo: use apenas listas e fontes que você tem direito de acessar.',
      navigator.userAgent.slice(0, 140),
    ]))));

  view.querySelector('.set-row')?.setAttribute('data-autofocus', '');
  return h('div', { class: 'settings-wrap' }, h('h1', { class: 'screen-title' }, 'Configurações'), view);
}
