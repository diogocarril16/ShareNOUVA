/* Página da reciclagem: restaurar ou eliminar de vez. */
import { h, clear, icon, api, toast, confirmDialog, fmtSize, fmtRel } from './core.js';

export async function viewTrash({ els, setTop, state, emptyState }) {
  document.title = `Reciclagem · ${state.instance.name}`;
  const again = () => viewTrash({ els, setTop, state, emptyState });
  let data;
  try { data = await api('GET', '/api/trash'); } catch (e) { setTop(h('h1', null, 'Reciclagem')); return toast(e.message, 'error'); }
  const { items, days } = data;
  const act = async (url, body, msg) => {
    try { await api('POST', url, body); toast(msg, 'success'); } catch (e) { toast(e.message, 'error'); }
    again();
  };
  const purge = async (body, title, message) => {
    if (await confirmDialog({ title, message, confirmLabel: 'Eliminar de vez', danger: true, icon: 'trash' })) act('/api/trash/purge', body, 'Eliminado de vez');
  };
  setTop(h('h1', null, 'Reciclagem'), h('div', { class: 'spacer' }),
    items.length ? h('button', { class: 'btn btn-danger', onclick: () => purge({ all: true }, 'Esvaziar a reciclagem?', `${items.length === 1 ? 'O item é eliminado' : `Os ${items.length} itens são eliminados`} de vez. Não dá para recuperar.`) }, icon('trash', 16), 'Esvaziar') : null);
  clear(els.content);
  if (!items.length) return els.content.append(emptyState('Reciclagem vazia', days ? `O que eliminares fica aqui ${days} dias, para o caso de mudares de ideias.` : 'A reciclagem está desligada: o que eliminares desaparece logo.'));
  const admin = state.me.role === 'admin';
  const tbody = h('tbody');
  for (const it of items) {
    tbody.append(h('tr', null,
      h('td', null, h('div', { class: 'fname' }, h('div', { class: `ficon t-${it.isDir ? 'folder' : 'file'}` }, icon(it.isDir ? 'folder' : 'file', 18)),
        h('div', { style: { minWidth: 0 } }, h('span', null, it.name), h('small', { style: { display: 'block', color: 'var(--faint)', fontWeight: 400 } }, it.path)))),
      admin ? h('td', { class: 'dim hide-sm' }, it.by || '—') : null,
      h('td', { class: 'dim hide-sm' }, it.size == null ? '—' : fmtSize(it.size)),
      h('td', { class: 'dim', 'data-l': 'Apaga-se' }, fmtRel(it.expiresAt)),
      h('td', { class: 'actions' },
        h('button', { class: 'btn btn-sm', onclick: () => act('/api/trash/restore', { ids: [it.id] }, `“${it.name}” restaurado ✦`) }, icon('refresh', 14), 'Restaurar'),
        h('button', { class: 'btn-icon', title: 'Eliminar de vez', 'aria-label': `Eliminar ${it.name} de vez`, onclick: () => purge({ ids: [it.id] }, `Eliminar “${it.name}” de vez?`, 'Não dá para recuperar.') }, icon('trash', 17)))));
  }
  els.content.append(h('p', { class: 'muted-p' }, `Os itens ocupam espaço no disco até serem eliminados de vez, ao fim de ${days} dias.`),
    h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table stack' },
      h('thead', null, h('tr', null, h('th', null, 'Item'), admin ? h('th', { class: 'hide-sm' }, 'Eliminado por') : null, h('th', { class: 'hide-sm' }, 'Tamanho'), h('th', null, 'Apaga-se'), h('th'))),
      tbody))));
}
