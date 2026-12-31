import { updateBadge, initUpdate } from './update.js';
import { viewTrash } from './trash.js';
import { showRecoveryCodes } from './recovery.js';
import { qrSvg } from './qr.js';
import {
  h, clear, icon, TYPE_ICON, logo, api, session, toast, modal, confirmDialog, promptDialog,
  fmtSize, fmtDate, fmtRel, parseUA, avatar, copyText, starfield, section, fmtLeft,
} from './core.js';
import { renderAdmin, endSessionDialog } from './admin.js';

starfield(document.getElementById('stars'));
const app = document.getElementById('app');

const state = {
  me: null, instance: null, cwd: '/', items: [], sel: new Set(), anchor: null,
  view: localStorage.getItem('sn.view') || 'grid',
  sort: JSON.parse(localStorage.getItem('sn.sort') || '{"k":"name","d":1}'),
  search: null, searchQ: '',
};
const els = {};

session.onAuthLost = (why) => { if (state.me && !why) toast('A tua sessão terminou', 'warn'); state.me = null; renderLogin(why); };
session.onPending = () => boot();

const enc = encodeURIComponent;
const joinPath = (dir, name) => (dir === '/' ? '' : dir) + '/' + name;
const baseName = (p) => p.split('/').filter(Boolean).pop() || '';
const parentOf = (p) => '/' + p.split('/').filter(Boolean).slice(0, -1).join('/');
const can = (perm) => !!state.me?.perms?.[perm];

/* ================================================================== BOOT */
async function boot() {
  try {
    const me = await api('GET', '/api/me', undefined, { quiet: true });
    state.me = me.user; state.instance = me.instance; session.csrf = me.csrf;
    document.title = me.instance.name;
    if (me.pending.passwordChange || me.pending.totpSetup) return renderPending(me.pending);
    renderShell();
    router();
  } catch (e) {
    if (e.code !== 'IP_BANNED' && (e.status === 401 || e.status === 403)) renderLogin();
    else renderLogin(e.message);
  }
}
addEventListener('hashchange', () => { if (state.me && els.content) router(); });

/* ================================================================= LOGIN */
function cosmicStage(card) {
  return h('div', { class: 'login-wrap' },
    h('div', { class: 'nova-burst' }, h('div', { class: 'core' }), h('div', { class: 'ring' }), h('div', { class: 'ring' }), h('div', { class: 'ring' })),
    card);
}

function renderLogin(message) {
  document.title = 'Entrar · ShareNOUVA';
  clear(app); els.content = null;
  const err = h('div', { class: 'login-err hidden' });
  const showErr = (m) => { clear(err).append(icon('alert', 18), h('span', null, m)); err.classList.remove('hidden'); err.style.animation = 'none'; void err.offsetWidth; err.style.animation = ''; };
  if (message) showErr(message);
  const user = h('input', { class: 'input', name: 'username', autocomplete: 'username', placeholder: 'o teu utilizador', autofocus: true, spellcheck: 'false', autocapitalize: 'off' });
  const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'current-password', placeholder: '••••••••••' });
  const otp = h('input', { class: 'input otp-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '······' });
  const creds = h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Utilizador'), h('div', { class: 'input-icon' }, icon('user', 17), user)),
    h('label', { class: 'field' }, h('span', null, 'Palavra-passe'), h('div', { class: 'input-icon' }, icon('lock', 17), pass)));
  let recovery = false;
  const otpStep = h('div', { class: 'hidden' },
    h('div', { class: 'note' }, icon('shieldCheck', 18), h('span', null, 'Verificação em dois passos. Abre a tua app autenticadora e escreve o código de 6 dígitos.')),
    h('label', { class: 'field' }, otp),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: (e) => {
      recovery = !recovery;
      otp.value = ''; otp.maxLength = recovery ? 11 : 6; otp.placeholder = recovery ? 'XXXXX-XXXXX' : '······';
      otp.inputMode = recovery ? 'text' : 'numeric'; otp.classList.toggle('is-recovery', recovery);
      e.currentTarget.textContent = recovery ? 'Usar a app autenticadora' : 'Não tens o telemóvel? Usa um código de recuperação';
      otp.focus();
    } }, 'Não tens o telemóvel? Usa um código de recuperação'));
  const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Entrar na órbita');
  let needOtp = false;
  const form = h('form', { class: 'login-card', autocomplete: 'on' },
    logo({ size: 46 }),
    h('p', { class: 'login-sub' }, 'Os teus ficheiros, a brilhar em rede.'),
    err, creds, otpStep, btn,
    h('div', { class: 'login-foot' }, icon('shield', 14), 'Ligação protegida · sessões cifradas · 2FA'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!user.value || !pass.value) return showErr('Preenche o utilizador e a palavra-passe.');
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'A verificar…';
    try {
      const r = await api('POST', '/api/auth/login', { username: user.value, password: pass.value, totp: needOtp ? otp.value : undefined }, { quiet: true });
      if (r.totpRequired) {
        needOtp = true;
        creds.classList.add('hidden'); otpStep.classList.remove('hidden'); err.classList.add('hidden');
        btn.textContent = 'Verificar'; otp.focus();
        return;
      }
      btn.textContent = '✦';
      await boot();
    } catch (ex) {
      showErr(ex.message);
      if (needOtp) { otp.value = ''; otp.focus(); }
      if (ex.code === 'LOCKED' || ex.code === 'BLOCKED') { needOtp = false; creds.classList.remove('hidden'); otpStep.classList.add('hidden'); }
      btn.textContent = needOtp ? 'Verificar' : label;
    } finally { btn.disabled = false; if (btn.textContent === 'A verificar…') btn.textContent = label; }
  });
  otp.addEventListener('input', () => { if (recovery) { otp.value = otp.value.toUpperCase(); return; } otp.value = otp.value.replace(/\D/g, ''); if (otp.value.length === 6) form.requestSubmit(); });
  app.append(cosmicStage(form));
}

/* ------------------------------------------------- forced first steps */
function renderPending(pending) {
  clear(app); els.content = null;
  const card = h('div', { class: 'login-card', style: { maxWidth: '460px' } }, logo({ size: 40 }));
  if (pending.passwordChange) {
    card.append(h('p', { class: 'login-sub' }, `Olá ${state.me.displayName}! Antes de começares, escolhe uma palavra-passe só tua.`),
      passwordForm(async () => { toast('Palavra-passe atualizada ✦', 'success'); await boot(); }, true));
  } else if (pending.totpSetup) {
    if (state.me.totpManaged) {
      card.append(h('p', { class: 'login-sub' }, 'Esta conta precisa de verificação em dois passos, configurada pelo administrador.'),
        h('div', { class: 'note warn' }, icon('shield', 18), h('span', null, 'Pede ao administrador para configurar a 2FA contigo. Depois volta a entrar.')));
    } else {
      card.append(h('p', { class: 'login-sub' }, 'O administrador exige verificação em dois passos para esta conta.'),
        h('button', { class: 'btn btn-primary btn-block', onclick: () => setup2fa(() => boot()) }, icon('shieldCheck'), 'Configurar 2FA agora'));
    }
  }
  card.append(h('div', { class: 'login-foot' }, h('button', { class: 'btn btn-ghost btn-sm', onclick: logout }, icon('logout', 15), 'Sair')));
  app.append(cosmicStage(card));
}

function strength(pw) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (pw.length >= 16) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, Math.floor(s * 4 / 6));
}
const STRENGTH = [['Muito fraca', '#ff4d6d'], ['Fraca', '#ff8a3d'], ['Razoável', '#ffc04d'], ['Forte', '#7ee87a'], ['Supernova ✦', '#3ee8a5']];

function passwordForm(onDone, compact = false) {
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const nw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const cf = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const barFill = h('i', { style: { width: '0%' } });
  const lbl = h('small', null, `Mínimo ${state.instance?.minPasswordLength || 10} caracteres`);
  nw.addEventListener('input', () => {
    const s = nw.value ? strength(nw.value) : -1;
    barFill.style.width = s < 0 ? '0%' : `${(s + 1) * 20}%`;
    barFill.style.background = s < 0 ? '' : STRENGTH[s][1];
    lbl.textContent = s < 0 ? `Mínimo ${state.instance?.minPasswordLength || 10} caracteres` : STRENGTH[s][0];
  });
  const btn = h('button', { class: `btn btn-primary ${compact ? 'btn-block' : ''}`, type: 'submit' }, icon('key', 16), 'Guardar palavra-passe');
  const form = h('form', null,
    h('label', { class: 'field' }, h('span', null, 'Palavra-passe atual'), cur),
    h('label', { class: 'field' }, h('span', null, 'Nova palavra-passe'), nw, h('div', { class: 'bar' }, barFill), lbl),
    h('label', { class: 'field' }, h('span', null, 'Confirmar nova palavra-passe'), cf),
    btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (nw.value !== cf.value) return toast('As palavras-passe não coincidem', 'error');
    btn.disabled = true;
    try {
      await api('POST', '/api/me/password', { current: cur.value, next: nw.value });
      form.reset(); barFill.style.width = '0%';
      onDone?.();
    } catch (ex) { toast(ex.message, 'error'); } finally { btn.disabled = false; }
  });
  return form;
}

async function logout() {
  try { await api('POST', '/api/auth/logout', {}, { quiet: true }); } catch { /* */ }
  state.me = null; session.csrf = null;
  location.hash = '';
  renderLogin();
}

/* ================================================================= SHELL */
const NAV = [
  { id: 'files', label: 'Ficheiros', icon: 'folder', href: '#/files/' },
  { id: 'shares', label: 'Os meus links', icon: 'link', href: '#/shares' },
  { id: 'trash', label: 'Reciclagem', icon: 'trash', href: '#/trash', perm: 'delete' },
  { id: 'account', label: 'Conta & segurança', icon: 'shieldCheck', href: '#/account' },
];
const ADMIN_NAV = [
  { id: 'admin/dash', label: 'Painel de comando', icon: 'gauge' },
  { id: 'admin/users', label: 'Utilizadores', icon: 'users' },
  { id: 'admin/sessions', label: 'Sessões ativas', icon: 'monitor' },
  { id: 'admin/audit', label: 'Auditoria', icon: 'activity' },
  { id: 'admin/shares', label: 'Links públicos', icon: 'globe' },
  { id: 'admin/settings', label: 'Definições', icon: 'sliders' },
];

function renderShell() {
  clear(app);
  const nav = h('nav', { class: 'nav' });
  const mk = (n) => h('a', { href: n.href || `#/${n.id}`, 'data-id': n.id, onclick: () => shell.classList.remove('menu-open') }, icon(n.icon, 19), n.label);
  nav.append(h('div', { class: 'nav-label' }, 'Espaço'), ...NAV.filter((n) => !n.perm || can(n.perm)).map(mk));
  if (state.me.role === 'admin') nav.append(h('div', { class: 'nav-label' }, 'Comando'), ...ADMIN_NAV.map(mk));
  const u = state.me;
  const sidebar = h('aside', { class: 'sidebar' },
    logo({ size: 34 }), nav,
    h('div', { class: 'side-foot' },
      els.usage = h('div'),
      els.diskWarn = h('div'),
      u.role === 'admin' ? updateBadge() : null,
      h('div', { class: 'me-card' },
        avatar(u.displayName || u.username, 36),
        h('div', { class: 'who' }, h('b', null, u.displayName), h('small', null, u.role === 'admin' ? 'Administrador' : `@${u.username}`)),
        h('button', { class: 'btn-icon', title: 'Sair', 'aria-label': 'Sair', onclick: logout }, icon('logout', 18)))));
  els.top = h('div', { class: 'topbar' });
  els.sub = h('div');
  els.content = h('div', { class: 'content' });
  const shell = h('div', { class: 'shell' }, sidebar, h('main', { class: 'main' }, els.top, els.sub, els.content));
  shell.addEventListener('click', (e) => { if (shell.classList.contains('menu-open') && !sidebar.contains(e.target) && !e.target.closest('.mobile-menu')) shell.classList.remove('menu-open'); });
  els.shell = shell; els.nav = nav;
  app.append(shell);
  if (u.role === 'admin') { initUpdate(); checkDisks(); }
  refreshUsage();
  setupDropzone();
}

/** Barra com o espaço usado, só para contas com limite. */
async function refreshUsage() {
  if (!state.me?.quotaMB || !els.usage) return;
  try {
    const { quota, used } = await api('GET', '/api/me/usage', undefined, { quiet: true });
    const pct = Math.min(100, Math.round(used / quota * 100));
    clear(els.usage).append(h('div', { class: 'storage' }, h('small', null, h('span', null, 'Espaço'), h('span', null, `${fmtSize(used)} de ${fmtSize(quota)}`)),
      h('div', { class: `bar ${pct >= 90 ? 'is-full' : ''}` }, h('i', { style: { width: pct + '%' } }))));
  } catch { /* fica como estava */ }
}
async function checkDisks() {
  try {
    const full = (await api('GET', '/api/admin/disks', undefined, { quiet: true })).disks.filter((d) => d.alert);
    clear(els.diskWarn).append(...full.map((d) => h('a', { class: 'upd-side is-warn', href: '#/admin/dash' }, icon('alert', 15), `Disco ${d.name}: ${d.pct}% cheio`)));
  } catch { /* */ }
}
setInterval(() => { if (state.me?.role === 'admin' && !document.hidden && els.diskWarn?.isConnected) checkDisks(); }, 30 * 60_000);

function setNav(id) {
  for (const a of els.nav.querySelectorAll('a')) a.classList.toggle('on', a.dataset.id === id);
}
function setTop(...nodes) {
  clear(els.top).append(
    h('button', { class: 'btn-icon mobile-menu', 'aria-label': 'Menu', onclick: () => els.shell.classList.toggle('menu-open') }, icon('menu')),
    ...nodes.filter(Boolean));
  clear(els.sub);
}

function router() {
  closeMenus();
  const hash = location.hash.replace(/^#/, '') || '/files/';
  const [, section, ...rest] = hash.split('/');
  if (section === 'files') {
    const p = '/' + rest.filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } }).join('/');
    return viewFiles(p);
  }
  if (section === 'shares') return viewShares();
  if (section === 'trash') { setNav('trash'); return viewTrash({ els, setTop, state, emptyState }); }
  if (section === 'account') return viewAccount();
  if (section === 'admin' && state.me.role === 'admin') {
    const id = 'admin/' + (rest[0] || 'dash');
    setNav(id);
    return renderAdmin(rest[0] || 'dash', { setTop, els, state, sub: rest[1] });
  }
  location.hash = '#/files/';
}
const filesHash = (p) => '#/files' + (p === '/' ? '/' : p.split('/').map(enc).join('/'));

/* ================================================================= FILES */
async function viewFiles(path) {
  setNav('files');
  const changedDir = path !== state.cwd || !state.listEl;
  state.cwd = path; state.search = null; state.searchQ = '';
  if (changedDir) { state.sel.clear(); state.anchor = null; }
  document.title = `${path === '/' ? 'Ficheiros' : baseName(path)} · ${state.instance.name}`;

  const crumbs = h('div', { class: 'crumbs' });
  const parts = path.split('/').filter(Boolean);
  const mkCrumb = (label, p, ic) => {
    const b = h('button', { onclick: () => { location.hash = filesHash(p); } }, ic ? icon(ic, 20) : null, label ? h('span', null, label) : null);
    dropTarget(b, p);
    return b;
  };
  crumbs.append(mkCrumb(parts.length ? '' : 'Os meus ficheiros', '/', 'orbit'));
  parts.forEach((s, i) => crumbs.append(h('span', { class: 'sep' }, icon('chevronRight', 16)), mkCrumb(s, '/' + parts.slice(0, i + 1).join('/'))));

  const searchInput = h('input', { class: 'input', placeholder: 'Procurar nesta galáxia…', type: 'search' });
  let st;
  searchInput.addEventListener('input', () => {
    clearTimeout(st);
    st = setTimeout(async () => {
      const q = searchInput.value.trim();
      state.searchQ = q;
      if (q.length < 2) { state.search = null; return renderItems(); }
      try {
        const r = await api('GET', `/api/search?path=${enc(state.cwd)}&q=${enc(q)}`);
        if (state.searchQ === q) { state.search = r.results.map((x) => ({ ...x })); state.sel.clear(); renderItems(); }
      } catch (e) { toast(e.message, 'error'); }
    }, 250);
  });
  const vGrid = h('button', { class: `btn-icon ${state.view === 'grid' ? 'active' : ''}`, title: 'Grelha', onclick: () => setView('grid') }, icon('grid', 17));
  const vList = h('button', { class: `btn-icon ${state.view === 'list' ? 'active' : ''}`, title: 'Lista', onclick: () => setView('list') }, icon('list', 17));
  function setView(v) { state.view = v; localStorage.setItem('sn.view', v); vGrid.classList.toggle('active', v === 'grid'); vList.classList.toggle('active', v === 'list'); renderItems(); }

  setTop(crumbs, h('div', { class: 'spacer' }),
    h('div', { class: 'search input-icon' }, icon('search', 17), searchInput),
    h('div', { class: 'btn-group hide-sm' }, vGrid, vList),
    can('create') ? h('button', { class: 'btn', onclick: newFolder }, icon('folderPlus', 17), h('span', { class: 'hide-sm' }, 'Nova pasta')) : null,
    can('upload') ? uploadButton() : null);

  if (changedDir) {
    clear(els.content).append(h('div', { class: 'grid' }, Array.from({ length: 8 }, () => h('div', { class: 'skeleton' }))));
  }
  state.listEl = null;
  try {
    const r = await api('GET', `/api/files?path=${enc(path)}`);
    if (state.cwd !== path) return;
    state.items = r.items.map((it) => ({ ...it, path: joinPath(path, it.name) }));
    renderItems();
  } catch (e) {
    clear(els.content).append(emptyState('Algo correu mal', e.message, h('button', { class: 'btn', onclick: () => { location.hash = '#/files/'; } }, icon('orbit'), 'Voltar ao início')));
  }
}
async function refresh() { if (location.hash.startsWith('#/files') || location.hash === '') await viewFiles(state.cwd); }

function uploadButton() {
  const fileIn = h('input', { type: 'file', multiple: true, class: 'hidden' });
  const dirIn = h('input', { type: 'file', multiple: true, webkitdirectory: true, class: 'hidden' });
  fileIn.addEventListener('change', () => { enqueue([...fileIn.files].map((f) => ({ file: f, rel: f.name })), state.cwd); fileIn.value = ''; });
  dirIn.addEventListener('change', () => { enqueue([...dirIn.files].map((f) => ({ file: f, rel: f.webkitRelativePath || f.name })), state.cwd); dirIn.value = ''; });
  const btn = h('button', { class: 'btn btn-primary' }, icon('upload', 17), h('span', { class: 'hide-sm' }, 'Carregar'), icon('chevronDown', 15));
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = btn.getBoundingClientRect();
    openMenu(r.right - 220, r.bottom + 6, [
      { label: 'Ficheiros…', icon: 'file', run: () => fileIn.click() },
      { label: 'Pasta inteira…', icon: 'folder', run: () => dirIn.click() },
    ]);
  });
  return h('span', null, btn, fileIn, dirIn);
}

function emptyState(title, text, action) {
  return h('div', { class: 'empty' }, h('div', null, h('div', { class: 'planet', style: { margin: '0 auto 18px' } }), h('h3', null, title), h('p', null, text), action || null));
}

function sortItems(list) {
  const { k, d } = state.sort;
  return [...list].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    let r = 0;
    if (k === 'size') r = (a.size || 0) - (b.size || 0);
    else if (k === 'mtime') r = a.mtime - b.mtime;
    else r = a.name.localeCompare(b.name, 'pt', { numeric: true, sensitivity: 'base' });
    return r * d;
  });
}
function currentList() { return sortItems(state.search || state.items); }

function renderItems() {
  const list = currentList();
  state.visible = list;
  const wrap = h('div', { class: state.sel.size ? 'selecting' : '' });
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.classList.contains('grid')) { state.sel.clear(); updateSelection(); } });
  wrap.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.card, tr.row-file')) return;
    e.preventDefault();
    openMenu(e.clientX, e.clientY, [
      { label: 'Nova pasta', icon: 'folderPlus', run: newFolder, disabled: !can('create') },
      { label: 'Atualizar', icon: 'refresh', run: refresh },
    ]);
  });
  els.selbar = h('div');
  wrap.append(els.selbar);
  if (state.search) {
    wrap.append(h('p', { class: 'muted-p', style: { margin: '0 0 14px' } }, `${list.length} resultado${list.length === 1 ? '' : 's'} para “${state.searchQ}”`));
  }
  if (!list.length) {
    wrap.append(state.search
      ? emptyState('Nada encontrado', 'Nenhuma estrela com esse nome nesta galáxia. Tenta outra pesquisa.')
      : emptyState('Este espaço está vazio', can('upload') ? 'Arrasta ficheiros para aqui ou usa o botão Carregar para lançar algo para a órbita.' : 'Ainda não há nada aqui.'));
  } else if (state.view === 'grid') {
    wrap.append(h('div', { class: 'grid' }, list.map((it, i) => cardFor(it, i))));
  } else {
    wrap.append(listTable(list));
  }
  state.listEl = wrap;
  clear(els.content).append(wrap);
  updateSelection();
}

function typeIcon(it, size = 22) { return icon(TYPE_ICON[it.type] || 'file', size); }

/** Pastas de jogos/programas e ficheiros .exe: mostra o ícone verdadeiro por cima do normal, se existir. */
function appIcon(host, it) {
  if (!it.isDir && !/\.exe$/i.test(it.name)) return;
  const img = h('img', { class: 'app-ic', alt: '', loading: 'lazy', decoding: 'async', src: `/api/icon?path=${enc(it.path)}&v=${Math.round(it.mtime)}` });
  img.addEventListener('load', () => host.classList.add('has-app-ic'));
  img.addEventListener('error', () => img.remove());
  host.append(img);
}

function cardFor(it, i) {
  const thumb = h('div', { class: `thumb t-${it.type}` }, typeIcon(it, 54));
  thumb.firstChild.classList.add('big');
  appIcon(thumb, it);
  if (it.type === 'image' && it.size < 25 * 1024 * 1024) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', src: `/api/download?inline=1&path=${enc(it.path)}` });
    img.addEventListener('load', () => { img.classList.add('ok'); thumb.firstChild.remove?.(); thumb.querySelector('svg')?.remove(); });
    img.addEventListener('error', () => img.remove());
    thumb.append(img);
    img.style.position = 'absolute'; img.style.inset = '0';
  }
  const card = h('div', { class: 'card', tabindex: '0', 'data-path': it.path, style: { animationDelay: Math.min(i, 24) * 18 + 'ms' } },
    h('div', { class: 'tick' }, icon('check', 14)),
    thumb,
    h('div', { class: 'meta' },
      h('div', { class: 'name', title: it.name }, it.name),
      h('div', { class: 'sub' }, state.search ? parentOf(it.path) : (it.isDir ? fmtRel(it.mtime) : `${fmtSize(it.size)} · ${fmtRel(it.mtime)}`))));
  bindItem(card, it);
  return card;
}

function listTable(list) {
  const th = (label, k, cls) => {
    const arrow = state.sort.k === k ? (state.sort.d > 0 ? ' ↑' : ' ↓') : '';
    return h('th', { class: `sortable ${cls || ''}`, onclick: () => { state.sort = { k, d: state.sort.k === k ? -state.sort.d : 1 }; localStorage.setItem('sn.sort', JSON.stringify(state.sort)); renderItems(); } }, label + arrow);
  };
  const tbody = h('tbody');
  for (const it of list) {
    const ficon = h('div', { class: `ficon t-${it.type}` }, typeIcon(it, 19));
    appIcon(ficon, it);
    const tr = h('tr', { class: 'row-file', tabindex: '0', 'data-path': it.path },
      h('td', null, h('div', { class: 'fname' }, ficon, h('span', { title: it.name }, it.name))),
      h('td', { class: 'dim hide-sm' }, state.search ? parentOf(it.path) : (it.isDir ? 'Pasta' : (it.type === 'file' ? 'Ficheiro' : it.type))),
      h('td', { class: 'dim' }, it.isDir ? '—' : fmtSize(it.size)),
      h('td', { class: 'dim hide-sm' }, fmtDate(it.mtime)),
      h('td', { class: 'actions' }, h('button', { class: 'btn-icon', 'aria-label': 'Mais ações', onclick: (e) => { e.stopPropagation(); if (!state.sel.has(it.path)) { state.sel = new Set([it.path]); updateSelection(); } const r = e.currentTarget.getBoundingClientRect(); itemMenu(r.right - 220, r.bottom + 4); } }, icon('more', 18))));
    bindItem(tr, it);
    tbody.append(tr);
  }
  return h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table names' },
    h('thead', null, h('tr', null, th('Nome', 'name'), h('th', { class: 'hide-sm' }, state.search ? 'Local' : 'Tipo'), th('Tamanho', 'size'), th('Modificado', 'mtime', 'hide-sm'), h('th'))),
    tbody)));
}

function bindItem(el, it) {
  el.addEventListener('click', (e) => {
    if (e.target.closest('.actions')) return;
    const list = state.visible;
    const idx = list.findIndex((x) => x.path === it.path);
    if (e.shiftKey && state.anchor != null) {
      const a = list.findIndex((x) => x.path === state.anchor);
      const [s, t] = a < idx ? [a, idx] : [idx, a];
      if (!(e.ctrlKey || e.metaKey)) state.sel.clear();
      for (let i = s; i <= t; i++) state.sel.add(list[i].path);
    } else if (e.ctrlKey || e.metaKey || e.target.closest('.tick') || (state.sel.size && el.closest('.selecting') && matchMedia('(pointer: coarse)').matches)) {
      state.sel.has(it.path) ? state.sel.delete(it.path) : state.sel.add(it.path);
      state.anchor = it.path;
    } else if (matchMedia('(pointer: coarse)').matches) {
      return openItem(it);
    } else {
      state.sel = new Set([it.path]);
      state.anchor = it.path;
    }
    updateSelection();
  });
  el.addEventListener('dblclick', () => openItem(it));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openItem(it); if (e.key === ' ') { e.preventDefault(); el.click(); } });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!state.sel.has(it.path)) { state.sel = new Set([it.path]); state.anchor = it.path; updateSelection(); }
    itemMenu(e.clientX, e.clientY);
  });
  // drag to move
  if (can('rename')) {
    el.setAttribute('draggable', 'true');
    el.addEventListener('dragstart', (e) => {
      if (!state.sel.has(it.path)) { state.sel = new Set([it.path]); updateSelection(); }
      e.dataTransfer.setData('application/x-sharenouva', JSON.stringify([...state.sel]));
      e.dataTransfer.effectAllowed = 'move';
    });
  }
  if (it.isDir) dropTarget(el, it.path);
}

function dropTarget(el, destPath) {
  if (!can('rename')) return;
  el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('application/x-sharenouva')) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('drop-hover');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-hover'));
  el.addEventListener('drop', async (e) => {
    el.classList.remove('drop-hover');
    const raw = e.dataTransfer.getData('application/x-sharenouva');
    if (!raw) return;
    e.preventDefault(); e.stopPropagation();
    const paths = JSON.parse(raw).filter((p) => p !== destPath && parentOf(p) !== destPath);
    if (!paths.length) return;
    try {
      await api('POST', '/api/move', { paths, dest: destPath });
      toast(`${paths.length} ${paths.length === 1 ? 'item movido' : 'itens movidos'} para ${baseName(destPath) || 'início'}`, 'success');
      state.sel.clear(); refresh();
    } catch (ex) { toast(ex.message, 'error'); }
  });
}

function selectedItems() { return state.visible.filter((x) => state.sel.has(x.path)); }

function updateSelection() {
  if (!state.listEl) return;
  state.listEl.classList.toggle('selecting', state.sel.size > 0);
  for (const el of state.listEl.querySelectorAll('[data-path]')) el.classList.toggle('sel', state.sel.has(el.dataset.path));
  const bar = els.selbar;
  if (!bar) return;
  clear(bar);
  const items = selectedItems();
  if (!items.length) { bar.className = ''; return; }
  bar.className = 'selbar';
  const one = items.length === 1 ? items[0] : null;
  bar.append(...[
    h('b', null, `${items.length} selecionado${items.length > 1 ? 's' : ''}`),
    can('download') ? h('button', { class: 'btn btn-sm', onclick: () => download(items) }, icon('download', 15), one && !one.isDir ? 'Transferir' : 'Transferir ZIP') : null,
    one && can('share') && state.instance.allowPublicShares ? h('button', { class: 'btn btn-sm', onclick: () => shareDialog(one) }, icon('link', 15), 'Partilhar') : null,
    one && can('rename') ? h('button', { class: 'btn btn-sm hide-sm', onclick: () => rename(one) }, icon('edit', 15), 'Mudar nome') : null,
    can('rename') ? h('button', { class: 'btn btn-sm hide-sm', onclick: () => moveCopy(items, 'move') }, icon('move', 15), 'Mover') : null,
    can('create') ? h('button', { class: 'btn btn-sm hide-sm', onclick: () => moveCopy(items, 'copy') }, icon('copy', 15), 'Copiar') : null,
    can('delete') ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => remove(items) }, icon('trash', 15), 'Eliminar') : null,
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn-icon', title: 'Limpar seleção', onclick: () => { state.sel.clear(); updateSelection(); } }, icon('x', 18)),
  ].filter(Boolean));
}

/* ------------------------------------------------------------- menus */
let menuEl = null;
function closeMenus() { menuEl?.remove(); menuEl = null; }
document.addEventListener('click', closeMenus);
document.addEventListener('scroll', closeMenus, true);
addEventListener('blur', closeMenus);
function openMenu(x, y, items) {
  closeMenus();
  menuEl = h('div', { class: 'ctxmenu', role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { menuEl.append(h('hr')); continue; }
    menuEl.append(h('button', { role: 'menuitem', class: it.danger ? 'danger' : '', disabled: !!it.disabled, onclick: (e) => { e.stopPropagation(); closeMenus(); it.run(); } },
      icon(it.icon, 17), it.label, it.kbd ? h('span', { class: 'kbd' }, it.kbd) : null));
  }
  document.body.append(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menuEl.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  menuEl.querySelector('button:not(:disabled)')?.focus();
}
function itemMenu(x, y) {
  const items = selectedItems();
  if (!items.length) return;
  const one = items.length === 1 ? items[0] : null;
  openMenu(x, y, [
    one ? { label: one.isDir ? 'Abrir pasta' : 'Abrir / pré-visualizar', icon: one.isDir ? 'folder' : 'eye', run: () => openItem(one), kbd: 'Enter' } : null,
    state.search && one ? { label: 'Mostrar na pasta', icon: 'orbit', run: () => { location.hash = filesHash(parentOf(one.path)); } } : null,
    { label: one && !one.isDir ? 'Transferir' : 'Transferir como ZIP', icon: 'download', run: () => download(items), disabled: !can('download') },
    one ? { label: 'Partilhar link…', icon: 'link', run: () => shareDialog(one), disabled: !can('share') || !state.instance.allowPublicShares } : null,
    '-',
    one ? { label: 'Mudar nome', icon: 'edit', run: () => rename(one), disabled: !can('rename'), kbd: 'F2' } : null,
    { label: 'Mover para…', icon: 'move', run: () => moveCopy(items, 'move'), disabled: !can('rename') },
    { label: 'Copiar para…', icon: 'copy', run: () => moveCopy(items, 'copy'), disabled: !can('create') },
    '-',
    { label: 'Eliminar', icon: 'trash', danger: true, run: () => remove(items), disabled: !can('delete'), kbd: 'Del' },
  ]);
}

/* ------------------------------------------------------------ actions */
function download(items) {
  const a = h('a', { class: 'hidden' });
  if (items.length === 1 && !items[0].isDir) a.href = `/api/download?path=${enc(items[0].path)}`;
  else a.href = '/api/zip?' + items.map((i) => 'p=' + enc(i.path)).join('&');
  document.body.append(a); a.click(); a.remove();
  toast(items.length === 1 && !items[0].isDir ? 'Transferência iniciada' : 'A preparar o ZIP…', 'info', 2400);
}

async function newFolder() {
  const name = await promptDialog({ title: 'Nova pasta', label: 'Nome da pasta', placeholder: 'ex.: Nebulosa de Orion', confirmLabel: 'Criar', icon: 'folderPlus' });
  if (!name) return;
  try { await api('POST', '/api/mkdir', { dir: state.cwd, name }); toast(`Pasta “${name}” criada`, 'success'); refresh(); }
  catch (e) { toast(e.message, 'error'); }
}

async function rename(it) {
  const name = await promptDialog({ title: 'Mudar nome', label: 'Novo nome', value: it.name, confirmLabel: 'Guardar', selectBase: !it.isDir, icon: 'edit' });
  if (!name || name === it.name) return;
  try { await api('POST', '/api/rename', { path: it.path, name }); toast('Nome alterado', 'success'); state.sel.clear(); refresh(); }
  catch (e) { toast(e.message, 'error'); }
}

async function remove(items) {
  const days = state.instance.trashDays;
  const ok = await confirmDialog({
    title: items.length === 1 ? `Eliminar “${items[0].name}”?` : `Eliminar ${items.length} itens?`,
    message: !days ? 'A reciclagem está desligada: não dá para recuperar.' : `Vai para a reciclagem e podes restaurar durante ${days} dias.`,
    confirmLabel: 'Eliminar', danger: true, icon: 'trash',
  });
  if (!ok) return;
  try { await api('POST', '/api/delete', { paths: items.map((i) => i.path) }); toast(days ? 'Foi para a reciclagem' : 'Eliminado — perdido no vazio ✦', 'success'); state.sel.clear(); refresh(); }
  catch (e) { toast(e.message, 'error'); }
}

function moveCopy(items, mode) {
  let dest = state.cwd;
  const head = h('div', { class: 'picker-head' });
  const listEl = h('div');
  const picker = h('div', { class: 'picker' }, head, listEl);
  async function go(p) {
    dest = p;
    clear(head).append(
      p !== '/' ? h('button', { class: 'btn-icon', style: { width: '28px', height: '28px' }, onclick: () => go(parentOf(p)) }, icon('chevronLeft', 16)) : icon('orbit', 18),
      h('span', null, p === '/' ? 'Os meus ficheiros' : p));
    clear(listEl).append(h('div', { class: 'picker-item', style: { color: 'var(--faint)' } }, 'A carregar…'));
    try {
      const r = await api('GET', `/api/files?path=${enc(p)}`);
      const dirs = r.items.filter((x) => x.isDir).sort((a, b) => a.name.localeCompare(b.name, 'pt', { numeric: true }));
      clear(listEl);
      if (!dirs.length) listEl.append(h('div', { class: 'picker-item', style: { color: 'var(--faint)', cursor: 'default' } }, 'Sem subpastas'));
      for (const d of dirs) {
        const full = joinPath(p, d.name);
        const blocked = items.some((i) => i.isDir && (full === i.path || full.startsWith(i.path + '/')));
        listEl.append(h('div', { class: 'picker-item', style: blocked ? { opacity: '.35', cursor: 'not-allowed' } : null, onclick: () => !blocked && go(full) }, icon('folder', 18), d.name));
      }
    } catch (e) { clear(listEl).append(h('div', { class: 'picker-item' }, e.message)); }
  }
  go(dest);
  modal({
    title: mode === 'move' ? `Mover ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : `Copiar ${items.length} ${items.length === 1 ? 'item' : 'itens'}`,
    icon: mode === 'move' ? 'move' : 'copy',
    body: h('div', null, h('p', { class: 'muted-p' }, 'Escolhe a pasta de destino:'), picker),
    actions: [
      { label: 'Cancelar' },
      {
        label: mode === 'move' ? 'Mover para aqui' : 'Copiar para aqui', kind: 'primary', onClick: async () => {
          await api('POST', `/api/${mode}`, { paths: items.map((i) => i.path), dest });
          toast(mode === 'move' ? 'Movido com sucesso' : 'Copiado com sucesso', 'success');
          state.sel.clear(); refresh();
        },
      },
    ],
  });
}

/* ------------------------------------------------------------ preview */
function openItem(it) {
  if (it.isDir) { location.hash = filesHash(it.path); return; }
  const files = state.visible.filter((x) => !x.isDir);
  let idx = files.findIndex((x) => x.path === it.path);
  const body = h('div', { class: 'viewer-body' });
  const title = h('div', { class: 'title' });
  const dlBtn = h('button', { class: 'btn btn-sm', disabled: !can('download') }, icon('download', 15), h('span', { class: 'hide-sm' }, 'Transferir'));
  const shareBtn = can('share') && state.instance.allowPublicShares ? h('button', { class: 'btn btn-sm' }, icon('link', 15), h('span', { class: 'hide-sm' }, 'Partilhar')) : null;
  const viewer = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'viewer-head' }, h('div', { class: 'ficon' }), title, shareBtn, dlBtn,
      h('button', { class: 'btn-icon', 'aria-label': 'Fechar', onclick: () => close() }, icon('x', 20))),
    body);
  const prevB = h('button', { class: 'nav-arrow l', 'aria-label': 'Anterior', onclick: () => step(-1) }, icon('chevronLeft', 22));
  const nextB = h('button', { class: 'nav-arrow r', 'aria-label': 'Seguinte', onclick: () => step(1) }, icon('chevronRight', 22));
  let dirty = false;
  async function show() {
    const f = files[idx];
    dirty = false;
    clear(title).append(h('b', null, f.name), h('small', null, `${fmtSize(f.size)} · ${fmtDate(f.mtime)}`));
    dlBtn.onclick = () => download([f]);
    if (shareBtn) shareBtn.onclick = () => shareDialog(f);
    clear(body);
    const src = `/api/download?inline=1&path=${enc(f.path)}`;
    if (f.type === 'image') body.append(h('img', { src, alt: f.name }));
    else if (f.type === 'video') body.append(h('video', { src, controls: true, autoplay: true, playsinline: true }));
    else if (f.type === 'audio') body.append(h('div', { class: 'audio-card' }, h('div', { class: 'audio-disc' }), h('b', null, f.name), h('audio', { src, controls: true, autoplay: true })));
    else if (f.type === 'pdf') body.append(h('iframe', { src, title: f.name }));
    else if (f.type === 'text' || f.size < 512 * 1024 && /\.(txt|md|log|conf|cfg|ini|env)$/i.test(f.name)) {
      body.append(h('div', { class: 'no-preview' }, 'A carregar…'));
      try {
        const r = await api('GET', `/api/text?path=${enc(f.path)}`);
        let mtime = r.mtime;
        const ta = h('textarea', { value: r.content, spellcheck: 'false', readonly: !can('edit') });
        const save = h('button', { class: 'btn btn-primary btn-sm', disabled: true }, icon('save', 15), 'Guardar');
        ta.addEventListener('input', () => { dirty = true; save.disabled = false; });
        ta.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save.click(); }
          if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
        });
        save.addEventListener('click', async () => {
          if (save.disabled) return;
          save.disabled = true;
          try { const res = await api('PUT', '/api/text', { path: f.path, content: ta.value, mtime }); mtime = res.mtime; dirty = false; toast('Guardado ✦', 'success'); }
          catch (e) { save.disabled = false; toast(e.message, 'error'); }
        });
        clear(body).append(h('div', { class: 'code-view' }, ta, can('edit') ? h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('small', { style: { color: 'var(--faint)' } }, 'Ctrl+S para guardar'), save) : null));
        ta.focus();
      } catch (e) { clear(body).append(h('div', { class: 'no-preview' }, e.message)); }
    } else {
      const ic = typeIcon(f, 80); ic.classList.add('big');
      body.append(h('div', { class: 'no-preview' }, h('div', { class: `t-${f.type}`, style: { background: 'none' } }, ic), h('h3', null, 'Sem pré-visualização'),
        h('p', null, 'Este tipo de ficheiro não pode ser mostrado no navegador.'),
        can('download') ? h('button', { class: 'btn btn-primary', onclick: () => download([f]) }, icon('download', 16), 'Transferir') : null));
    }
    if (files.length > 1) body.append(prevB, nextB);
  }
  function step(d) {
    if (dirty && !confirm('Tens alterações por guardar. Sair mesmo assim?')) return;
    idx = (idx + d + files.length) % files.length; show();
  }
  function close() {
    if (dirty && !confirm('Tens alterações por guardar. Sair mesmo assim?')) return;
    document.removeEventListener('keydown', onKey, true);
    viewer.remove();
  }
  function onKey(e) {
    if (document.querySelector('.overlay')) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft' && files.length > 1) step(-1);
    if (e.key === 'ArrowRight' && files.length > 1) step(1);
  }
  document.addEventListener('keydown', onKey, true);
  document.body.append(viewer);
  show();
}

/* ------------------------------------------------------------ uploads */
const up = { list: [], active: 0, tray: null, listEl: null, title: null, refreshT: null };

function enqueue(files, dir) {
  if (!files.length) return;
  if (!can('upload')) return toast('Não tens permissão para carregar ficheiros', 'error');
  const max = (state.instance.maxUploadMB || 4096) * 1024 * 1024;
  for (const f of files) {
    const it = { file: f.file, name: f.rel || f.file.name, dir, status: 'queued', loaded: 0 };
    if (f.file.size > max) { it.status = 'err'; it.msg = `Maior que ${state.instance.maxUploadMB} MB`; }
    up.list.push(it);
  }
  renderTray();
  pump();
}
function pump() {
  while (up.active < 3) {
    const next = up.list.find((x) => x.status === 'queued');
    if (!next) break;
    startUpload(next);
  }
  renderTrayTitle();
}
const CHUNK = 64 * 1024 * 1024;        // cada pedido leva um bocado: se falhar, só esse se repete
const RETRY = [1, 2, 4, 8, 15, 30];     // segundos entre tentativas
const GIVE_UP_MS = 30 * 60_000;

const uploadUrl = (it, extra = '') => `/api/upload?dir=${enc(it.dir)}&name=${enc(it.name)}&size=${it.file.size}&mtime=${it.file.lastModified || 0}${extra}`;

function putChunk(it, offset) {
  return new Promise((resolve) => {
    const xhr = it.xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl(it, `&offset=${offset}&overwrite=${it.overwrite ? 1 : 0}`));
    xhr.setRequestHeader('X-CSRF-Token', session.csrf);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { it.loaded = offset + e.loaded; if (it.waiting && e.loaded) it.waiting = false; paintUpload(it); };
    xhr.onloadend = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* */ }
      resolve({ status: xhr.status, ...data });
    };
    xhr.send(it.file.slice(offset, offset + CHUNK));
  });
}

async function startUpload(it, overwrite = it.overwrite) {
  Object.assign(it, { status: 'up', msg: '', overwrite: !!overwrite, cancelled: false, waiting: false, speed: 0, seen: null });
  up.active++;
  paintUpload(it);
  const fail = (msg, status = 'err', again = true) => { it.status = status; it.msg = msg; it.again = again; };
  let offset = 0, ask = it.file.size > 8 * 1024 * 1024, tries = 0, brokenAt = 0;
  while (it.status === 'up' && !it.cancelled) {
    let r;
    if (ask) {   // quanto já lá está? (primeira vez, ou depois de uma falha)
      r = await api('GET', uploadUrl(it), undefined, { quiet: true }).then((d) => ({ status: 200, ...d }), (e) => ({ status: e.status, code: e.code, error: e.message }));
      if (r.status === 200) {
        ask = false;
        if (r.offset && !offset) it.resumed = true;
        offset = it.loaded = r.offset;
        if (r.done) { it.status = 'done'; break; }
        continue;
      }
    } else {
      r = await putChunk(it, offset);
      if (r.status === 200) {
        if (r.complete) { it.status = 'done'; break; }
        offset = it.loaded = r.offset; tries = 0; brokenAt = 0; it.waiting = false;
        continue;
      }
      if (r.code === 'OFFSET') { offset = it.loaded = r.offset; if (++tries > 20) fail('O envio não avançou'); continue; }
    }
    if (it.cancelled) break;
    if (r.status === 409 && r.code === 'EXISTS' && !it.name.includes('/') && can('delete')) fail('Já existe', 'exists');
    else if (r.status === 401) fail('Sessão expirada');
    else if ([0, 408, 429, 502, 503, 504].includes(r.status)) {   // rede em baixo ou servidor a reiniciar: tenta de novo e continua daí
      brokenAt ||= Date.now();
      if (Date.now() - brokenAt > GIVE_UP_MS) { fail('Falha de rede'); break; }
      it.waiting = true; ask = true; paintUpload(it);
      await new Promise((ok) => {
        const go = () => { clearTimeout(it.timer); removeEventListener('online', go); it.wake = null; ok(); };
        it.timer = setTimeout(go, RETRY[Math.min(tries++, RETRY.length - 1)] * 1000);
        it.wake = go;
        addEventListener('online', go);
      });
    } else fail(r.error || `Erro ${r.status}`, 'err', r.status !== 413);
  }
  if (it.cancelled) { fail('Cancelado', 'err', false); api('DELETE', uploadUrl(it), undefined, { quiet: true }).catch(() => {}); }
  if (it.status === 'done') it.loaded = it.file.size;
  up.active--;
  paintUpload(it); pump(); scheduleRefresh(it.dir); refreshUsage();
}
function cancelUpload(it) { it.cancelled = true; it.xhr?.abort(); it.wake?.(); }
addEventListener('beforeunload', (e) => { if (up.list.some((x) => x.status === 'up' || x.status === 'queued')) e.preventDefault(); });

/** Velocidade suavizada, medida uma vez por segundo. */
function speedOf(it) {
  const now = performance.now();
  if (!it.seen) it.seen = { at: now, loaded: it.loaded };
  else if (now - it.seen.at >= 1000) {
    const v = Math.max(0, it.loaded - it.seen.loaded) / ((now - it.seen.at) / 1000);
    it.speed = it.speed ? it.speed * 0.6 + v * 0.4 : v;
    it.seen = { at: now, loaded: it.loaded };
  }
  return it.speed;
}
function scheduleRefresh(dir) {
  clearTimeout(up.refreshT);
  up.refreshT = setTimeout(() => {
    if (location.hash.startsWith('#/files') && (dir === state.cwd || dir.startsWith(state.cwd))) viewFiles(state.cwd);
  }, 400);
}
function renderTray() {
  if (!up.tray) {
    up.title = h('b');
    up.listEl = h('div', { class: 'tray-list' });
    const minBtn = h('button', { class: 'btn-icon', title: 'Minimizar', onclick: () => up.tray.classList.toggle('min') }, icon('chevronDown', 18));
    up.tray = h('div', { class: 'tray' },
      h('div', { class: 'tray-head' }, icon('upload', 18), up.title, minBtn,
        h('button', { class: 'btn-icon', title: 'Fechar', onclick: () => {
          if (up.list.some((x) => x.status === 'up' || x.status === 'queued') && !confirm('Cancelar os envios em curso?')) return;
          up.list.forEach((x) => { if (x.status === 'up') cancelUpload(x); else if (x.status === 'queued') x.status = 'err'; }); up.list = []; up.tray.remove(); up.tray = null;
        } }, icon('x', 18))),
      up.listEl);
    document.body.append(up.tray);
  }
  for (const it of up.list) {
    if (!it.el) {
      it.bar = h('i', { style: { width: '0%' } });
      it.st = h('span', { class: 'st' });
      it.act = h('span');
      it.el = h('div', { class: 'up' }, h('div', { class: 'up-top' }, h('span', { class: 'nm', title: it.name }, it.name), it.st, it.act), h('div', { class: 'bar' }, it.bar));
      up.listEl.prepend(it.el);
    }
    paintUpload(it);
  }
  renderTrayTitle();
}
function paintUpload(it) {
  if (!it.el) return;
  const pct = it.file.size ? Math.round((it.loaded / it.file.size) * 100) : 100;
  it.el.className = `up ${it.status === 'done' ? 'done' : ''} ${it.status === 'err' || it.status === 'exists' ? 'err' : ''}`;
  it.bar.style.width = (it.status === 'done' ? 100 : it.status === 'queued' ? 0 : pct) + '%';
  it.st.textContent = it.status === 'queued' ? 'Em fila' : it.status === 'up' ? uploadLine(it, pct) : it.status === 'done' ? `✓ ${fmtSize(it.file.size)}` : it.msg;
  clear(it.act);
  if (it.status === 'exists') it.act.append(h('button', { class: 'btn btn-sm', onclick: () => { it.msg = ''; startUpload(it, true); } }, 'Substituir'));
  if (it.status === 'err' && it.again) it.act.append(h('button', { class: 'btn btn-sm', onclick: () => { it.status = 'queued'; pump(); } }, 'Retomar'));
  if (it.status === 'up') it.act.append(h('button', { class: 'btn-icon', style: { width: '24px', height: '24px' }, title: 'Cancelar', onclick: () => cancelUpload(it) }, icon('x', 14)));
  renderTrayTitle();
}
function uploadLine(it, pct) {
  if (it.waiting) return `${pct}% · sem ligação, a tentar…`;
  const v = speedOf(it);
  return `${pct}%${v > 0 ? ` · ${fmtSize(v)}/s · ${fmtLeft((it.file.size - it.loaded) / v)}` : it.resumed ? ' · retomado' : ` · ${fmtSize(it.file.size)}`}`;
}
function renderTrayTitle() {
  if (!up.title) return;
  const total = up.list.length;
  const done = up.list.filter((x) => x.status === 'done').length;
  const busy = up.list.filter((x) => x.status === 'up' || x.status === 'queued').length;
  up.title.textContent = busy ? `A lançar ${busy} ficheiro${busy > 1 ? 's' : ''}…` : `${done}/${total} em órbita ✦`;
}

function setupDropzone() {
  const dz = h('div', { class: 'dropzone' }, h('div', { class: 'dz-card' }, icon('upload', 54), h('h2', null, 'Solta para lançar'), h('p', null, 'Os ficheiros entram em órbita na pasta atual')));
  els.shell.append(dz);
  let depth = 0;
  const isFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const active = () => location.hash.startsWith('#/files') && can('upload');
  addEventListener('dragenter', (e) => { if (!isFiles(e) || !active()) return; depth++; dz.classList.add('on'); });
  addEventListener('dragleave', (e) => { if (!isFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) dz.classList.remove('on'); });
  addEventListener('dragover', (e) => { if (isFiles(e) && active()) e.preventDefault(); });
  addEventListener('drop', async (e) => {
    if (!isFiles(e)) return;
    e.preventDefault(); depth = 0; dz.classList.remove('on');
    if (!active()) return;
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const plain = [...e.dataTransfer.files];
    const dir = state.cwd;
    const out = [];
    if (!entries.length) { enqueue(plain.map((f) => ({ file: f, rel: f.name })), dir); return; }
    async function walk(entry, prefix) {
      if (entry.isFile) {
        const f = await new Promise((res, rej) => entry.file(res, rej));
        out.push({ file: f, rel: prefix + f.name });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do {
          batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          for (const b of batch) await walk(b, prefix + entry.name + '/');
        } while (batch.length);
      }
    }
    try { for (const en of entries) await walk(en, ''); } catch { toast('Não foi possível ler parte do que largaste', 'warn'); }
    enqueue(out, dir);
  });
}

/* keyboard shortcuts for file view */
document.addEventListener('keydown', (e) => {
  if (!state.me || !location.hash.startsWith('#/files') && location.hash !== '') return;
  if (document.querySelector('.overlay, .viewer')) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  const items = state.visible ? selectedItems() : [];
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); state.sel = new Set(state.visible.map((x) => x.path)); updateSelection(); }
  else if (e.key === 'Escape') { state.sel.clear(); updateSelection(); closeMenus(); }
  else if (e.key === 'Delete' && items.length && can('delete')) remove(items);
  else if (e.key === 'F2' && items.length === 1 && can('rename')) { e.preventDefault(); rename(items[0]); }
  else if (e.key === 'Backspace' && state.cwd !== '/') { location.hash = filesHash(parentOf(state.cwd)); }
});

/* ================================================================ SHARES */
function shareDialog(it) {
  const pw = h('input', { class: 'input', type: 'text', placeholder: 'opcional', autocomplete: 'off' });
  const exp = h('select', { class: 'input' },
    h('option', { value: '0' }, 'Nunca expira'), h('option', { value: '1' }, '1 hora'), h('option', { value: '24' }, '24 horas'),
    h('option', { value: '168', selected: true }, '7 dias'), h('option', { value: '720' }, '30 dias'));
  const maxDl = h('input', { class: 'input', type: 'number', min: '0', placeholder: 'ilimitado' });
  const m = modal({
    title: `Partilhar “${it.name}”`, icon: 'link',
    body: h('div', null,
      h('p', { class: 'muted-p' }, it.isDir ? 'Quem tiver o link pode ver e transferir esta pasta, sem conta.' : 'Quem tiver o link pode transferir este ficheiro, sem conta.'),
      h('label', { class: 'field' }, h('span', null, 'Proteger com palavra-passe'), pw),
      h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', null, 'Expira'), exp),
        h('label', { class: 'field' }, h('span', null, 'Máx. transferências'), maxDl))),
    actions: [
      { label: 'Cancelar' },
      {
        label: 'Criar link', kind: 'primary', icon: 'sparkle', onClick: async () => {
          const r = await api('POST', '/api/shares', { path: it.path, password: pw.value || undefined, expiresHours: +exp.value, maxDownloads: +maxDl.value || 0 });
          showShareLink(r.share);
        },
      },
    ],
  });
  return m;
}
function showShareLink(s) {
  modal({
    title: 'Link pronto a brilhar ✦', icon: 'sparkle',
    body: h('div', null,
      h('div', { class: 'secret-box' }, h('span', { style: { fontSize: '13px', letterSpacing: '0' } }, s.url), h('button', { class: 'btn btn-sm', onclick: () => copyText(s.url) }, icon('copy', 14), 'Copiar')),
      h('div', { class: 'badges' },
        s.hasPassword ? h('span', { class: 'badge b-nova' }, icon('lock'), 'Com palavra-passe') : h('span', { class: 'badge b-dim' }, icon('globe'), 'Aberto'),
        h('span', { class: 'badge b-info' }, icon('clock'), s.expiresAt ? `Expira ${fmtRel(s.expiresAt)}` : 'Sem expiração'),
        s.maxDownloads ? h('span', { class: 'badge b-dim' }, icon('download'), `Máx. ${s.maxDownloads}`) : null)),
    actions: [{ label: 'Feito', kind: 'primary' }],
  });
  copyText(s.url);
}

async function viewShares() {
  setNav('shares');
  document.title = `Links · ${state.instance.name}`;
  setTop(h('h1', null, 'Os meus links'));
  clear(els.content).append(h('div', { class: 'skeleton' }));
  try {
    const { shares } = await api('GET', '/api/shares');
    clear(els.content).append(sharesTable(shares, { onChange: viewShares }));
  } catch (e) { toast(e.message, 'error'); }
}

export function sharesTable(shares, { onChange, showOwner = false }) {
  if (!shares.length) return emptyState('Ainda sem links', 'Seleciona um ficheiro ou pasta e carrega em “Partilhar” para criar um link público.');
  const tbody = h('tbody');
  for (const s of shares) {
    tbody.append(h('tr', null,
      h('td', null, h('div', { class: 'fname' }, h('div', { class: `ficon t-${s.isDir ? 'folder' : 'file'}` }, icon(s.isDir ? 'folder' : 'file', 18)),
        h('div', { style: { minWidth: 0 } }, h('span', null, s.name), h('small', { style: { display: 'block', color: 'var(--faint)', fontWeight: 400 } }, s.path)))),
      showOwner ? h('td', null, h('div', { class: 'user-cell' }, avatar(s.owner, 26), s.owner)) : null,
      h('td', null, h('div', { class: 'badges' },
        s.expired ? h('span', { class: 'badge b-bad' }, 'Expirado') : h('span', { class: 'badge b-ok' }, 'Ativo'),
        s.hasPassword ? h('span', { class: 'badge b-nova' }, icon('lock'), 'Senha') : null)),
      h('td', { class: 'dim hide-sm' }, s.expiresAt ? fmtRel(s.expiresAt) : 'Nunca'),
      h('td', { class: 'dim', 'data-l': 'Transferências:' }, `${s.downloads}${s.maxDownloads ? ' / ' + s.maxDownloads : ''}`),
      h('td', { class: 'dim hide-sm' }, fmtDate(s.createdAt)),
      h('td', { class: 'actions' },
        h('button', { class: 'btn-icon', title: 'Copiar link', onclick: () => copyText(s.url) }, icon('copy', 17)),
        h('button', { class: 'btn-icon', title: 'Abrir', onclick: () => window.open(s.url, '_blank', 'noopener') }, icon('globe', 17)),
        h('button', { class: 'btn-icon', title: 'Revogar', onclick: async () => {
          if (!await confirmDialog({ title: 'Revogar link?', message: `O link para “${s.name}” deixa de funcionar imediatamente.`, confirmLabel: 'Revogar', danger: true })) return;
          try { await api('DELETE', `/api/shares/${s.id}`); toast('Link revogado', 'success'); onChange(); } catch (e) { toast(e.message, 'error'); }
        } }, icon('trash', 17)))));
  }
  return h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table stack' },
    h('thead', null, h('tr', null, h('th', null, 'Item'), showOwner ? h('th', null, 'Dono') : null, h('th', null, 'Estado'), h('th', { class: 'hide-sm' }, 'Expira'), h('th', null, 'Transf.'), h('th', { class: 'hide-sm' }, 'Criado'), h('th'))),
    tbody)));
}

/* =============================================================== ACCOUNT */
async function viewAccount() {
  setNav('account');
  document.title = `Conta · ${state.instance.name}`;
  setTop(h('h1', null, 'Conta & segurança'));
  const me = (await api('GET', '/api/me')).user;
  state.me = me;
  const PERM_LABEL = { download: 'Transferir', upload: 'Carregar', create: 'Criar', rename: 'Mover/renomear', delete: 'Eliminar', share: 'Partilhar', edit: 'Editar texto' };
  const fact = (label, value) => h('div', null, h('dt', null, label), h('dd', null, value));
  const profile = h('div', { class: 'panel profile' },
    h('div', { class: 'profile-id' }, avatar(me.displayName, 56),
      h('div', null, h('b', null, me.displayName), h('small', null, `@${me.username} · ${me.role === 'admin' ? 'Administrador' : 'Utilizador'}`))),
    h('dl', { class: 'facts' },
      fact('Espaço', h('span', { class: 'code' }, me.scope)), fact('Último acesso', fmtDate(me.lastLogin)), fact('Conta criada', fmtDate(me.createdAt))),
    h('div', { class: 'badges profile-perms' }, Object.entries(me.perms).map(([k, v]) => h('span', { class: `badge ${v ? 'b-ok' : 'b-dim'}` }, v ? icon('check') : icon('x'), PERM_LABEL[k]))));
  const note = (kind, ic, text) => h('div', { class: `note ${kind}` }, icon(ic, 18), h('span', null, text));
  const pwPanel = me.passwordManaged
    ? section('key', 'Palavra-passe', 'Gerida pelo administrador.', h('div', { class: 'sec-pad' }, note('', 'lock', 'Para mudares a palavra-passe desta conta, fala com o administrador.')))
    : section('key', 'Palavra-passe', 'Ao mudar, todas as outras sessões são terminadas.', h('div', { class: 'sec-pad narrow' }, passwordForm(() => { toast('Palavra-passe atualizada ✦', 'success'); })));
  const tfa = section('shieldCheck', 'Verificação em dois passos', 'Um código do telemóvel (Google Authenticator, Aegis, 1Password, Bitwarden…) a cada entrada.', h('div', { class: 'sec-pad' },
    me.totpManaged ? note('', me.totpEnabled ? 'check' : 'shield', me.totpEnabled ? 'A 2FA está ativa e é gerida pelo administrador.' : 'A 2FA desta conta é gerida pelo administrador.')
      : me.totpEnabled ? [
        note('', 'check', `A 2FA está ativa. ${me.recoveryLeft ? `Tens ${me.recoveryLeft} códigos de recuperação por usar.` : 'Não tens códigos de recuperação: cria-os já.'}${me.needs2fa ? ' É obrigatória para esta conta.' : ''}`),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: renewRecovery }, icon('key', 16), 'Novos códigos de recuperação'),
          me.needs2fa ? null : h('button', { class: 'btn btn-danger', onclick: disable2fa }, icon('unlock', 16), 'Desativar 2FA'))]
      : [note('warn', 'alert', 'A 2FA está desligada. Recomendamos muito ativá-la.'),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-primary', onclick: () => setup2fa(viewAccount) }, icon('shieldCheck', 16), 'Ativar 2FA'))]));
  const list = h('ul', { class: 'devices' });
  clear(els.content).append(h('div', { class: 'page' }, profile, tfa, pwPanel,
    section('monitor', 'Sessões ativas', me.role === 'admin' ? 'Dispositivos com sessão iniciada na tua conta.' : 'Dispositivos com sessão iniciada na tua conta. Não reconheces algum? Muda a palavra-passe e fala com o administrador.', list)));
  try {
    const { sessions } = await api('GET', '/api/me/sessions');
    for (const s of sessions) {
      list.append(h('li', null, h('div', { class: 'dev-ic' }, icon('monitor', 18)),
        h('div', { class: 'dev-txt' }, h('b', null, parseUA(s.ua)), h('small', null, `${s.ip} · ${fmtRel(s.lastSeen)}`)),
        s.current ? h('span', { class: 'badge b-ok' }, 'Esta sessão')
          : me.role === 'admin' ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => endSessionDialog({ ...s, username: me.username }, sessions, viewAccount) }, icon('logout', 14), 'Terminar') : null));
    }
  } catch (e) { toast(e.message, 'error'); }
}

async function setup2fa(after) {
  let data;
  try { data = await api('POST', '/api/me/2fa/setup', {}); } catch (e) { return toast(e.message, 'error'); }
  const code = h('input', { class: 'input otp-input', inputmode: 'numeric', maxlength: '6', placeholder: '······', autocomplete: 'one-time-code' });
  code.addEventListener('input', () => { code.value = code.value.replace(/\D/g, ''); });
  const grouped = data.secret.match(/.{1,4}/g).join(' ');
  modal({
    title: 'Ativar verificação em dois passos', icon: 'shieldCheck',
    body: h('div', null,
      h('p', { class: 'muted-p' }, '1. Na tua app autenticadora, lê este código QR (ou escreve a chave, ou toca em “Abrir na app” no telemóvel):'),
      h('div', { class: 'qr-box' }, qrSvg(data.uri, 200)),
      h('div', { class: 'secret-box' }, h('span', null, grouped), h('button', { class: 'btn btn-sm', onclick: () => copyText(data.secret) }, icon('copy', 14), 'Copiar')),
      h('p', null, h('a', { href: data.uri }, 'Abrir na app autenticadora →')),
      h('p', { class: 'muted-p' }, '2. Escreve o código de 6 dígitos que aparece:'),
      code),
    actions: [
      { label: 'Cancelar' },
      { label: 'Ativar', kind: 'primary', onClick: async () => { const r = await api('POST', '/api/me/2fa/enable', { code: code.value }); toast('2FA ativada — escudos no máximo ✦', 'success'); showRecoveryCodes(r.recoveryCodes, { onClose: after }); } },
    ],
  });
}

function renewRecovery() {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  let codes = null;
  modal({
    title: 'Novos códigos de recuperação', icon: 'key',
    body: h('div', null, h('p', { class: 'muted-p' }, 'Os códigos antigos deixam de funcionar. Confirma com a tua palavra-passe.'), h('label', { class: 'field' }, h('span', null, 'Palavra-passe'), pw)),
    actions: [{ label: 'Cancelar' }, { label: 'Criar códigos', kind: 'primary', onClick: async () => { codes = (await api('POST', '/api/me/2fa/recovery', { password: pw.value })).recoveryCodes; } }],
    onClose: () => { if (codes) showRecoveryCodes(codes, { onClose: viewAccount }); },
  });
}

function disable2fa() {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  modal({
    title: 'Desativar 2FA', icon: 'alert', className: 'modal-danger',
    body: h('div', null, h('p', { class: 'muted-p' }, 'Confirma com a tua palavra-passe.'), h('label', { class: 'field' }, h('span', null, 'Palavra-passe'), pw)),
    actions: [{ label: 'Cancelar' }, { label: 'Desativar', kind: 'danger', onClick: async () => { await api('POST', '/api/me/2fa/disable', { password: pw.value }); toast('2FA desativada', 'warn'); viewAccount(); } }],
  });
}

boot();
