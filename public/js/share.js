import { h, clear, icon, TYPE_ICON, logo, api, toast, fmtSize, fmtDate, fmtRel, starfield } from './core.js';

starfield(document.getElementById('stars'));
const app = document.getElementById('app');
const token = location.pathname.split('/').filter(Boolean)[1];
const base = `/api/public/shares/${encodeURIComponent(token)}`;
const enc = encodeURIComponent;
let info;
let cwd = '/';

function page(...kids) {
  clear(app).append(h('div', { class: 'share-page' },
    h('div', { class: 'share-top' }, logo({ size: 30 }), h('small', null, 'Partilha segura')),
    ...kids));
}

function errorPage(msg) {
  page(h('div', { class: 'share-hero share-err', style: { marginTop: '60px' } },
    h('div', { class: 'orb' }, icon('alert', 46)),
    h('h1', null, 'Link indisponível'),
    h('p', { class: 'meta' }, msg)));
}

async function load() {
  try { info = await api('GET', base); } catch (e) { return errorPage(e.message); }
  document.title = `${info.name} · ${info.instance}`;
  if (info.locked) return lockPage();
  render();
}

function lockPage() {
  const pw = h('input', { class: 'input', type: 'password', placeholder: 'palavra-passe do link', autofocus: true, autocomplete: 'off' });
  const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, icon('unlock', 17), 'Desbloquear');
  const form = h('form', { class: 'share-hero', style: { marginTop: '60px' } },
    h('div', { class: 'orb' }, icon('lock', 46)),
    h('h1', null, info.name),
    h('p', { class: 'meta' }, `${info.owner} partilhou isto contigo, protegido por palavra-passe.`),
    h('label', { class: 'field' }, pw), btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try { await api('POST', `${base}/unlock`, { password: pw.value }); info.locked = false; render(); }
    catch (ex) { toast(ex.message, 'error'); pw.select(); } finally { btn.disabled = false; }
  });
  page(form);
  pw.focus();
}

function render() {
  const ic = icon(TYPE_ICON[info.type] || 'file', 46);
  const hero = h('div', { class: 'share-hero', style: { marginTop: '60px' } },
    h('div', { class: `orb t-${info.type}` }, ic),
    h('h1', null, info.name),
    h('p', { class: 'meta' }, info.isDir ? `Pasta partilhada por ${info.owner}` : `${fmtSize(info.size)} · partilhado por ${info.owner}`,
      info.expiresAt ? h('span', null, ` · expira ${fmtRel(info.expiresAt)}`) : null));
  if (!info.isDir) {
    const src = `${base}/download?inline=1`;
    if (info.type === 'image') hero.append(h('div', { class: 'preview' }, h('img', { src, alt: info.name })));
    if (info.type === 'video') hero.append(h('div', { class: 'preview' }, h('video', { src, controls: true, playsinline: true })));
    if (info.type === 'audio') hero.append(h('div', { class: 'preview' }, h('audio', { src, controls: true, style: { width: '100%' } })));
    hero.append(h('a', { class: 'btn btn-primary btn-block', href: `${base}/download`, style: { textDecoration: 'none' } }, icon('download', 18), 'Transferir'));
    return page(hero);
  }
  hero.append(h('a', { class: 'btn btn-primary btn-block', href: `${base}/zip`, style: { textDecoration: 'none' } }, icon('archive', 18), 'Transferir tudo (ZIP)'));
  const listHost = h('div', { class: 'share-list' });
  page(hero, listHost);
  loadDir('/', listHost);
}

async function loadDir(p, host) {
  cwd = p;
  let r;
  try { r = await api('GET', `${base}/list?path=${enc(p)}`); } catch (e) { return toast(e.message, 'error'); }
  const items = r.items.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, 'pt', { numeric: true })));
  const join = (n) => (cwd === '/' ? '' : cwd) + '/' + n;
  const tbody = h('tbody');
  if (cwd !== '/') {
    tbody.append(h('tr', { class: 'row-file', onclick: () => loadDir('/' + cwd.split('/').filter(Boolean).slice(0, -1).join('/'), host) },
      h('td', { colspan: '4' }, h('div', { class: 'fname' }, h('div', { class: 'ficon t-folder' }, icon('chevronLeft', 18)), h('span', null, 'Voltar')))));
  }
  for (const it of items) {
    const path = join(it.name);
    tbody.append(h('tr', { class: 'row-file', onclick: () => { if (it.isDir) loadDir(path, host); } },
      h('td', null, h('div', { class: 'fname' }, h('div', { class: `ficon t-${it.type}` }, icon(TYPE_ICON[it.type] || 'file', 18)), h('span', { title: it.name }, it.name))),
      h('td', { class: 'dim' }, it.isDir ? '—' : fmtSize(it.size)),
      h('td', { class: 'dim hide-sm' }, fmtDate(it.mtime)),
      h('td', { class: 'actions' },
        h('a', { class: 'btn btn-sm', href: it.isDir ? `${base}/zip?path=${enc(path)}` : `${base}/download?path=${enc(path)}`, onclick: (e) => e.stopPropagation(), title: `Transferir ${it.name}`, 'aria-label': `Transferir ${it.name}`, style: { textDecoration: 'none' } },
          icon('download', 14), it.isDir ? 'ZIP' : h('span', { class: 'hide-sm' }, 'Transferir')))));
  }
  if (!items.length) tbody.append(h('tr', null, h('td', { colspan: '4', class: 'dim', style: { textAlign: 'center', padding: '30px' } }, 'Pasta vazia')));
  clear(host).append(
    h('p', { class: 'muted-p' }, cwd !== '/' ? h('span', { class: 'code' }, cwd) : null),
    h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table names' },
      h('thead', null, h('tr', null, h('th', null, 'Nome'), h('th', null, 'Tamanho'), h('th', { class: 'hide-sm' }, 'Modificado'), h('th'))), tbody))));
}

load();
