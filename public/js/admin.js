import { h, clear, icon, api, toast, modal, confirmDialog, fmtSize, fmtDate, fmtRel, parseUA, avatar, copyText } from './core.js';
import { sharesTable } from './app.js';
import { qrSvg } from './qr.js';
import { updatePanel } from './update.js';
import { showRecoveryCodes } from './recovery.js';

let ctx;
const ACTIONS = {
  login: ['Entrou', 'b-ok', 'logout'], logout: ['Saiu', 'b-dim', 'logout'], login_fail: ['Login falhado', 'b-bad', 'alert'],
  login_locked: ['Tentativa enquanto trancado', 'b-bad', 'lock'], login_blocked: ['Tentativa em conta bloqueada', 'b-bad', 'ban'],
  lockout: ['IP trancado nesta conta', 'b-bad', 'lock'], rate_limited: ['Limite de pedidos', 'b-warn', 'alert'],
  password_change: ['Mudou palavra-passe', 'b-info', 'key'], '2fa_enable': ['Ativou 2FA', 'b-ok', 'shieldCheck'],
  '2fa_disable': ['Desativou 2FA', 'b-warn', 'shield'], '2fa_reset': ['2FA reposta', 'b-warn', 'shield'],
  '2fa_admin_setup': ['2FA configurada pelo admin', 'b-ok', 'shieldCheck'],
  upload: ['Carregou', 'b-nova', 'upload'], download: ['Transferiu', 'b-dim', 'download'], download_zip: ['Transferiu ZIP', 'b-dim', 'archive'],
  delete: ['Eliminou', 'b-bad', 'trash'], rename: ['Mudou nome', 'b-dim', 'edit'], move: ['Moveu', 'b-dim', 'move'], copy: ['Copiou', 'b-dim', 'copy'],
  mkdir: ['Criou pasta', 'b-dim', 'folderPlus'], edit: ['Editou', 'b-dim', 'edit'],
  share_create: ['Criou link', 'b-info', 'link'], share_delete: ['Revogou link', 'b-dim', 'link'], share_download: ['Download público', 'b-info', 'globe'],
  share_unlock_fail: ['Senha de link errada', 'b-warn', 'lock'],
  user_create: ['Criou utilizador', 'b-ok', 'userPlus'], user_update: ['Editou utilizador', 'b-info', 'user'], user_delete: ['Eliminou utilizador', 'b-bad', 'trash'],
  user_block: ['Bloqueou utilizador', 'b-bad', 'ban'], user_unblock: ['Desbloqueou', 'b-ok', 'unlock'], user_unlock: ['Destrancou', 'b-ok', 'unlock'],
  user_logout: ['Terminou sessões', 'b-warn', 'logout'], session_revoke: ['Revogou sessão', 'b-warn', 'monitor'],
  trash_restore: ['Restaurou', 'b-ok', 'refresh'], trash_purge: ['Eliminou de vez', 'b-bad', 'trash'],
  recovery_code_used: ['Usou código de recuperação', 'b-warn', 'key'], recovery_codes_new: ['Criou códigos de recuperação', 'b-info', 'key'],
  password_reset_cli: ['Palavra-passe reposta na consola', 'b-warn', 'key'], backup: ['Fez cópia de segurança', 'b-ok', 'save'],
  app_update: ['Instalou atualização', 'b-ok', 'refresh'],
  settings_update: ['Alterou definições', 'b-info', 'sliders'], ip_ban: ['Baniu IP', 'b-bad', 'ban'], ip_unban: ['Removeu ban', 'b-ok', 'unlock'],
};
const actInfo = (a) => ACTIONS[a] || [a, 'b-dim', 'activity'];

export function renderAdmin(view, c) {
  ctx = c;
  const fn = { dash, users, sessions, audit, shares, settings }[view] || dash;
  return fn();
}
const content = () => clear(ctx.els.content);
function loading() { content().append(h('div', { class: 'stats' }, Array.from({ length: 4 }, () => h('div', { class: 'skeleton', style: { height: '110px' } })))); }

/* ============================================================== DASHBOARD */
async function dash() {
  document.title = 'Painel · ShareNOUVA';
  ctx.setTop(h('h1', null, 'Painel de comando'), h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: dash }, icon('refresh', 16), 'Recarregar'));
  loading();
  let s;
  try { s = await api('GET', '/api/admin/stats'); } catch (e) { return toast(e.message, 'error'); }
  const stat = (label, ic, val, hint, c1, c2, onclick) => h('div', { class: 'stat', style: { '--c': c1, '--c2': c2, cursor: onclick ? 'pointer' : '' }, onclick },
    h('div', { class: 'lbl' }, icon(ic, 16), label), h('div', { class: 'val' }, val), h('div', { class: 'hint' }, hint));
  const usedPct = s.disk ? Math.round(((s.disk.total - s.disk.free) / s.disk.total) * 100) : 0;
  const go = (h2) => () => { location.hash = h2; };
  const cards = h('div', { class: 'stats' },
    stat('Utilizadores', 'users', s.users, `${s.admins} admin · ${s.totp} com 2FA`, 'rgba(139,92,255,.4)', '#b48cff', go('#/admin/users')),
    stat('Sessões ativas', 'monitor', s.sessions, 'dispositivos ligados agora', 'rgba(56,225,255,.3)', 'var(--ion)', go('#/admin/sessions')),
    stat('Entradas 24h', 'logout', s.logins24h, `${s.uploads24h} carregamentos`, 'rgba(62,232,165,.3)', 'var(--ok)', go('#/admin/audit')),
    stat('Falhas 24h', 'alert', s.failed24h, s.failed24h ? 'tentativas falhadas' : 'tudo calmo no espaço', 'rgba(255,77,109,.35)', 'var(--bad)', go('#/admin/audit')),
    stat('Contas retidas', 'ban', s.blocked + s.locked, `${s.blocked} bloqueadas · ${s.locked} trancadas`, 'rgba(255,138,61,.35)', 'var(--nova)', go('#/admin/users')),
    stat('Links ativos', 'globe', s.shares, `${s.bans} IPs banidos`, 'rgba(255,61,139,.35)', 'var(--plasma)', go('#/admin/shares')),
    h('div', { class: 'stat', style: { '--c': 'rgba(255,210,122,.35)' } },
      h('div', { class: 'lbl' }, icon('archive', 16), 'Armazenamento'),
      h('div', { class: 'val' }, fmtSize(s.storageUsed).split(' ')[0], h('small', null, fmtSize(s.storageUsed).split(' ')[1])),
      s.disk ? h('div', null, h('div', { class: 'bar' }, h('i', { style: { width: usedPct + '%' } })), h('div', { class: 'hint', style: { marginTop: '6px' } }, `Disco ${usedPct}% usado · ${fmtSize(s.disk.free)} livres`)) : null));

  // activity spark (24h, hourly)
  const max = Math.max(1, ...s.hourly.map((x) => x.ok + x.fail));
  const spark = h('div', { class: 'spark', role: 'img', 'aria-label': 'Entradas por hora nas últimas 24 horas' },
    s.hourly.map((x, i) => {
      const hour = new Date(Date.now() - (23 - i) * 3600_000).getHours();
      return h('div', { style: { flex: '1', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%', gap: '1px' }, title: `${hour}h — ${x.ok} entradas, ${x.fail} falhas` },
        x.fail ? h('i', { class: 'f', style: { height: (x.fail / max) * 100 + '%' } }) : null,
        h('i', { style: { height: Math.max(2, (x.ok / max) * 100) + '%', opacity: x.ok ? '.9' : '.2' } }));
    }));
  const activity = h('div', { class: 'panel panel-pad' },
    h('h3', null, icon('activity'), 'Atividade recente'),
    h('p', { class: 'desc' }, 'Entradas por hora nas últimas 24h (vermelho = falhas)'),
    spark, h('div', { class: 'spark-legend' }, h('span', null, 'há 24h'), h('span', null, 'agora')),
    h('ul', { class: 'feed mt' }, s.recent.map(feedItem)),
    h('button', { class: 'btn btn-sm mt', onclick: go('#/admin/audit') }, 'Ver auditoria completa', icon('chevronRight', 14)));

  const attention = h('div', { class: 'panel panel-pad' }, h('h3', null, icon('alert'), 'Precisa de atenção'));
  if (!s.attention.length && !s.topFailIps.length) {
    attention.append(h('p', { class: 'desc' }, 'Nenhuma conta bloqueada, trancada ou com falhas. Céu limpo ✦'));
  } else {
    const ul = h('ul', { class: 'feed' });
    for (const u of s.attention) {
      ul.append(h('li', null, avatar(u.displayName, 30),
        h('div', { class: 'txt' }, h('b', null, u.displayName), h('div', { class: 'badges', style: { marginTop: '4px' } }, statusBadges(u))),
        u.blocked ? h('button', { class: 'btn btn-sm', onclick: () => quick(`/api/admin/users/${u.id}/unblock`, 'Desbloqueado', dash) }, icon('unlock', 14), 'Desbloquear')
          : u.locked ? h('button', { class: 'btn btn-sm', onclick: () => quick(`/api/admin/users/${u.id}/unlock`, 'Destrancado', dash) }, icon('unlock', 14), 'Destrancar') : null));
    }
    attention.append(ul);
    if (s.topFailIps.length) {
      attention.append(h('div', { class: 'section-title' }, 'IPs com mais falhas (24h)'));
      const ul2 = h('ul', { class: 'feed' });
      for (const r of s.topFailIps) {
        ul2.append(h('li', null, h('div', { class: 'dot b-bad' }, icon('globe', 15)), h('div', { class: 'txt' }, h('span', { class: 'code' }, r.ip), h('small', null, `${r.n} falhas`)),
          h('button', { class: 'btn btn-sm btn-danger', onclick: () => banDialog(r.ip, dash) }, icon('ban', 14), 'Banir')));
      }
      attention.append(ul2);
    }
  }
  content().append(cards, h('div', { class: 'dash' }, activity, attention));
}

function feedItem(a) {
  const [label, cls, ic] = actInfo(a.action);
  return h('li', null, h('div', { class: `dot badge ${cls}`, style: { height: '30px', padding: 0, justifyContent: 'center' } }, icon(ic, 15)),
    h('div', { class: 'txt' }, h('span', null, h('b', null, a.username || 'sistema'), ' · ', label, a.target ? ' ' : '', a.target ? h('span', { class: 'code' }, a.target) : null),
      h('small', null, `${fmtRel(a.ts)} · ${a.ip || ''}`)));
}

async function quick(url, msg, then) {
  try { await api('POST', url, {}); toast(msg, 'success'); then?.(); } catch (e) { toast(e.message, 'error'); }
}

/* ================================================================== USERS */
function statusBadges(u) {
  const b = [];
  if (u.blocked) b.push(h('span', { class: 'badge b-bad', title: u.blockedReason || '' }, icon('ban'), u.blockedUntil ? `Bloqueado até ${fmtDate(u.blockedUntil)}` : 'Bloqueado'));
  if (u.locked) b.push(h('span', { class: 'badge b-warn' }, icon('lock'), `Trancado · ${fmtRel(u.lockedUntil)}`));
  if (!u.blocked && !u.locked) b.push(h('span', { class: 'badge b-ok' }, 'Ativo'));
  if (u.failedAttempts && !u.locked) b.push(h('span', { class: 'badge b-warn' }, `${u.failedAttempts} falha${u.failedAttempts > 1 ? 's' : ''}`));
  if (u.totpEnabled) b.push(h('span', { class: 'badge b-info', title: u.totpManaged ? 'Gerida pelo administrador' : '' }, icon(u.totpManaged ? 'lock' : 'shieldCheck'), '2FA'));
  else if (u.needs2fa) b.push(h('span', { class: 'badge b-warn', title: 'Sem acesso aos ficheiros até a 2FA ser configurada' }, icon('shield'), '2FA por configurar'));
  if (u.mustChangePassword) b.push(h('span', { class: 'badge b-dim' }, icon('key'), 'Troca pendente'));
  if (u.passwordManaged) b.push(h('span', { class: 'badge b-dim', title: 'Palavra-passe gerida pelo administrador' }, icon('lock'), 'Pass gerida'));
  return b;
}

let userFilter = 'all';
let userQuery = '';
async function users() {
  document.title = 'Utilizadores · ShareNOUVA';
  ctx.setTop(h('h1', null, 'Utilizadores'), h('div', { class: 'spacer' }),
    h('button', { class: 'btn btn-primary', onclick: () => userEditor(null) }, icon('userPlus', 17), 'Novo utilizador'));
  loading();
  let list;
  try { list = (await api('GET', '/api/admin/users')).users; } catch (e) { return toast(e.message, 'error'); }
  const FILTERS = [
    ['all', 'Todos', () => true], ['admin', 'Admins', (u) => u.role === 'admin'], ['blocked', 'Bloqueados', (u) => u.blocked],
    ['locked', 'Trancados', (u) => u.locked], ['no2fa', 'Sem 2FA', (u) => !u.totpEnabled], ['online', 'Online', (u) => u.sessions > 0],
  ];
  const tableHost = h('div');
  const chips = h('div', { class: 'chips' });
  const search = h('input', { class: 'input', placeholder: 'Procurar utilizador…', value: userQuery, type: 'search' });
  search.addEventListener('input', () => { userQuery = search.value; draw(); });
  function draw() {
    clear(chips);
    for (const [id, label, fn] of FILTERS) {
      chips.append(h('button', { class: `chip ${userFilter === id ? 'on' : ''}`, onclick: () => { userFilter = id; draw(); } }, label, h('span', { class: 'n' }, list.filter(fn).length)));
    }
    const fn = FILTERS.find((f) => f[0] === userFilter)[2];
    const q = userQuery.trim().toLowerCase();
    const rows = list.filter(fn).filter((u) => !q || u.username.toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q));
    const tbody = h('tbody');
    for (const u of rows) {
      const isMe = u.id === ctx.state.me.id;
      tbody.append(h('tr', null,
        h('td', null, h('div', { class: 'user-cell' }, avatar(u.displayName, 38),
          h('div', null, h('b', null, u.displayName, isMe ? h('span', { class: 'badge b-dim', style: { marginLeft: '8px' } }, 'tu') : null), h('small', null, `@${u.username}`)))),
        h('td', null, u.role === 'admin' ? h('span', { class: 'badge b-nova' }, icon('sparkle'), 'Admin') : h('span', { class: 'badge b-dim' }, 'Utilizador')),
        h('td', null, h('div', { class: 'badges' }, statusBadges(u))),
        h('td', { class: 'hide-md' }, h('span', { class: 'code' }, u.scope)),
        h('td', { class: 'dim hide-sm' }, u.lastLogin ? fmtRel(u.lastLogin) : 'nunca', u.sessions ? h('div', { style: { color: 'var(--ok)', fontSize: '12px' } }, `● ${u.sessions} online`) : null),
        h('td', { class: 'actions' },
          u.blocked
            ? h('button', { class: 'btn btn-sm', onclick: () => quick(`/api/admin/users/${u.id}/unblock`, `${u.username} desbloqueado`, users) }, icon('unlock', 14), 'Desbloquear')
            : !isMe ? h('button', { class: 'btn btn-sm btn-danger', onclick: () => blockDialog(u) }, icon('ban', 14), h('span', { class: 'hide-sm' }, 'Bloquear')) : null,
          h('button', { class: 'btn-icon', title: 'Editar', onclick: () => userEditor(u) }, icon('edit', 17)),
          h('button', { class: 'btn-icon', title: 'Mais', onclick: (e) => { e.stopPropagation(); userMenu(u, e.currentTarget); } }, icon('more', 18)))));
    }
    clear(tableHost).append(rows.length ? h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, 'Utilizador'), h('th', null, 'Papel'), h('th', null, 'Estado'), h('th', { class: 'hide-md' }, 'Espaço'), h('th', { class: 'hide-sm' }, 'Último acesso'), h('th'))),
      tbody))) : h('div', { class: 'empty' }, h('p', null, 'Nenhum utilizador corresponde ao filtro.')));
  }
  draw();
  content().append(h('div', { class: 'filters' }, chips, h('div', { class: 'spacer' }), h('div', { class: 'input-icon', style: { width: '240px' } }, icon('search', 16), search)), tableHost);
}

function userMenu(u, anchor) {
  document.querySelector('.ctxmenu')?.remove();
  const isMe = u.id === ctx.state.me.id;
  const items = [
    { label: 'Editar perfil e permissões', icon: 'edit', run: () => userEditor(u) },
    { label: 'Redefinir palavra-passe', icon: 'key', run: () => resetPassword(u) },
    u.locked || u.failedAttempts ? { label: 'Destrancar / limpar falhas', icon: 'unlock', run: () => quick(`/api/admin/users/${u.id}/unlock`, 'Conta destrancada', users) } : null,
    !u.totpEnabled ? { label: 'Configurar 2FA…', icon: 'shieldCheck', run: () => adminSetup2fa(u) } : null,
    u.totpEnabled ? { label: 'Repor 2FA', icon: 'shield', run: async () => {
      if (await confirmDialog({ title: `Repor 2FA de ${u.username}?`, message: u.needs2fa ? 'A 2FA atual deixa de funcionar. Como a 2FA é obrigatória, a conta fica sem acesso até ser configurada de novo. Usa isto se perdeu o telemóvel.' : 'O utilizador vai poder entrar só com a palavra-passe até voltar a ativar a 2FA. Usa isto se perdeu o telemóvel.', confirmLabel: 'Repor 2FA', danger: true })) quick(`/api/admin/users/${u.id}/reset-2fa`, '2FA reposta', users);
    } } : null,
    { label: isMe ? 'Terminar as minhas outras sessões' : 'Terminar todas as sessões', icon: 'logout', run: async () => {
      try { const r = await api('POST', `/api/admin/users/${u.id}/logout`, {}); toast(`${r.count} sess${r.count === 1 ? 'ão terminada' : 'ões terminadas'}`, 'success'); users(); } catch (e) { toast(e.message, 'error'); }
    } },
    u.lastIp ? { label: `Banir último IP (${u.lastIp})`, icon: 'globe', run: () => banDialog(u.lastIp, users) } : null,
    '-',
    !isMe ? (u.blocked ? { label: 'Desbloquear', icon: 'unlock', run: () => quick(`/api/admin/users/${u.id}/unblock`, 'Desbloqueado', users) } : { label: 'Bloquear…', icon: 'ban', danger: true, run: () => blockDialog(u) }) : null,
    !isMe ? { label: 'Eliminar utilizador', icon: 'trash', danger: true, run: () => deleteUser(u) } : null,
  ].filter(Boolean);
  const menu = h('div', { class: 'ctxmenu', role: 'menu' });
  for (const it of items) {
    if (it === '-') { menu.append(h('hr')); continue; }
    menu.append(h('button', { class: it.danger ? 'danger' : '', onclick: (e) => { e.stopPropagation(); menu.remove(); it.run(); } }, icon(it.icon, 17), it.label));
  }
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const mr = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, r.right - mr.width) + 'px';
  menu.style.top = (r.bottom + mr.height + 8 > innerHeight ? r.top - mr.height - 4 : r.bottom + 4) + 'px';
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }));
}

const PERMS = [
  ['download', 'Transferir', 'Descarregar ficheiros e ZIPs'],
  ['upload', 'Carregar', 'Enviar ficheiros e pastas'],
  ['create', 'Criar e copiar', 'Novas pastas, copiar itens'],
  ['rename', 'Mover e renomear', 'Organizar ficheiros'],
  ['delete', 'Eliminar', 'Apagar e substituir ficheiros'],
  ['share', 'Partilhar', 'Criar links públicos'],
  ['edit', 'Editar texto', 'Editor de ficheiros de texto'],
];
const PRESETS = {
  'Só leitura': { download: true },
  'Colaborador': { download: true, upload: true, create: true, rename: true, share: true, edit: true },
  'Total': { download: true, upload: true, create: true, rename: true, delete: true, share: true, edit: true },
};

function switchEl(label, small, checked) {
  const input = h('input', { type: 'checkbox', checked });
  return { el: h('label', { class: 'switch' }, h('span', { class: 'switch-text' }, h('b', null, label), small ? h('small', null, small) : null), input, h('span', { class: 'track' })), input };
}

function userEditor(u) {
  const isNew = !u;
  const username = h('input', { class: 'input', value: u?.username || '', disabled: !isNew, placeholder: 'ex.: ana.silva', autocomplete: 'off', spellcheck: 'false' });
  const display = h('input', { class: 'input', value: u?.displayName && u.displayName !== u.username ? u.displayName : '', placeholder: 'ex.: Ana Silva' });
  const role = h('select', { class: 'input' }, h('option', { value: 'user', selected: u?.role !== 'admin' }, 'Utilizador'), h('option', { value: 'admin', selected: u?.role === 'admin' }, 'Administrador'));
  const scopePick = folderPicker(u?.scope || '', isNew ? '/users/<utilizador> (automático)' : '/');
  const scope = scopePick.input;
  const pw = h('input', { class: 'input', type: 'text', placeholder: isNew ? 'vazio = gerar automaticamente' : 'vazio = manter', autocomplete: 'new-password' });
  const mustChange = switchEl('Obrigar a mudar no primeiro login', 'Recomendado', isNew ? true : !!u?.mustChangePassword);
  const managedPw = switchEl('Palavra-passe gerida pelo administrador', 'O utilizador não pode mudar a palavra-passe', !!u?.passwordManaged);
  const syncPw = () => { mustChange.input.disabled = managedPw.input.checked; if (managedPw.input.checked) mustChange.input.checked = false; mustChange.el.classList.toggle('is-disabled', managedPw.input.checked); };
  managedPw.input.addEventListener('change', syncPw);
  const req2fa = switchEl('Exigir 2FA', 'Sem 2FA ativa, a conta não acede aos ficheiros', !!u?.require2fa);
  const managed2fa = switchEl('2FA gerida pelo administrador', 'O utilizador não pode ativar, mudar nem desligar a 2FA', !!u?.totpManaged);
  const permSwitches = {};
  const permGrid = h('div', { class: 'perm-grid' });
  for (const [k, label, desc] of PERMS) {
    const s = switchEl(label, desc, isNew ? !!PRESETS['Colaborador'][k] : !!u.perms[k]);
    permSwitches[k] = s.input; permGrid.append(s.el);
  }
  const presetBar = h('div', { class: 'presets' }, Object.entries(PRESETS).map(([name, p]) => h('button', { class: 'chip', type: 'button', onclick: () => { for (const [k] of PERMS) permSwitches[k].checked = !!p[k]; } }, name)));
  const adminNote = h('div', { class: 'note warn' }, icon('sparkle', 18), h('span', null, 'Administradores têm todas as permissões e acesso ao painel de comando.'));
  const permSection = h('div', null, h('div', { class: 'section-title' }, 'Permissões'), presetBar, permGrid);
  const syncRole = () => { const a = role.value === 'admin'; permSection.classList.toggle('hidden', a); adminNote.classList.toggle('hidden', !a); };
  role.addEventListener('change', syncRole);
  const body = h('div', null,
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', null, 'Nome de utilizador'), username),
      h('label', { class: 'field' }, h('span', null, 'Nome a mostrar'), display),
      h('label', { class: 'field' }, h('span', null, 'Papel'), role),
      h('div', { class: 'field', style: { gridColumn: '1 / -1' } }, h('span', null, 'Pasta raiz (espaço)'), scopePick.el,
        h('small', null, 'O utilizador só vê o que está dentro desta pasta. Escolhe da lista ou escreve um caminho novo (é criado).'))),
    h('label', { class: 'field' }, h('span', null, isNew ? 'Palavra-passe inicial' : 'Nova palavra-passe'), pw),
    h('div', { class: 'perm-grid' }, mustChange.el, managedPw.el),
    h('div', { class: 'section-title' }, 'Verificação em dois passos'),
    h('div', { class: 'perm-grid' }, req2fa.el, managed2fa.el),
    adminNote, permSection);
  syncRole(); syncPw();
  modal({
    title: isNew ? 'Novo utilizador' : `Editar ${u.username}`, icon: isNew ? 'userPlus' : 'user', wide: true, body,
    actions: [
      { label: 'Cancelar' },
      {
        label: isNew ? 'Criar utilizador' : 'Guardar', kind: 'primary', onClick: async () => {
          const perms = Object.fromEntries(PERMS.map(([k]) => [k, permSwitches[k].checked]));
          const payload = { displayName: display.value, role: role.value, scope: scope.value, perms, mustChangePassword: mustChange.input.checked, require2fa: req2fa.input.checked, totpManaged: managed2fa.input.checked, passwordManaged: managedPw.input.checked };
          if (isNew) payload.username = username.value.trim();
          if (pw.value) payload.password = pw.value;
          const r = isNew ? await api('POST', '/api/admin/users', payload) : await api('PATCH', `/api/admin/users/${u.id}`, payload);
          toast(isNew ? `Utilizador ${r.user.username} criado ✦` : 'Alterações guardadas', 'success');
          const next2fa = isNew && payload.totpManaged && payload.require2fa ? () => setTimeout(() => adminSetup2fa(r.user), 220) : null;
          users();
          if (r.generatedPassword) showGenerated(r.user.username, r.generatedPassword, { managed: !!r.user.passwordManaged, then: next2fa });
          else next2fa?.();
        },
      },
    ],
  });
}

/* O admin configura a 2FA de uma conta: mostra a chave, valida um código da app e ativa. */
async function adminSetup2fa(u) {
  let data;
  try { data = await api('POST', `/api/admin/users/${u.id}/2fa/setup`, {}); } catch (e) { return toast(e.message, 'error'); }
  const code = h('input', { class: 'input otp-input', inputmode: 'numeric', maxlength: '6', placeholder: '······', autocomplete: 'one-time-code' });
  code.addEventListener('input', () => { code.value = code.value.replace(/\D/g, ''); });
  modal({
    title: `Configurar 2FA de ${u.username}`, icon: 'shieldCheck',
    body: h('div', null,
      h('p', { class: 'muted-p' }, '1. Na app autenticadora do utilizador (Google Authenticator, Aegis, Bitwarden…), lê este código QR, ou escreve a chave:'),
      h('div', { class: 'qr-box' }, qrSvg(data.uri, 200)),
      h('div', { class: 'secret-box' }, h('span', null, data.secret.match(/.{1,4}/g).join(' ')), h('button', { class: 'btn btn-sm', type: 'button', onclick: () => copyText(data.secret) }, icon('copy', 14), 'Copiar')),
      h('p', null, h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => copyText(data.uri) }, icon('link', 14), 'Copiar link otpauth://')),
      h('p', { class: 'muted-p' }, '2. Escreve o código de 6 dígitos que a app mostra:'),
      code,
      h('p', { class: 'muted-p', style: { marginTop: '12px' } }, 'Não guardes esta chave noutro lado: depois de ativada, não volta a ser mostrada.')),
    actions: [
      { label: 'Cancelar' },
      { label: 'Ativar 2FA', kind: 'primary', onClick: async () => { const r = await api('POST', `/api/admin/users/${u.id}/2fa/enable`, { code: code.value }); toast(`2FA ativada para ${u.username} ✦`, 'success'); showRecoveryCodes(r.recoveryCodes, { who: u.username, onClose: users }); } },
    ],
  });
}

/* Combobox: text input + expandable tree of the server's real folders. */
function folderPicker(value, placeholder) {
  const input = h('input', { class: 'input', value, placeholder, spellcheck: 'false', autocomplete: 'off' });
  const toggle = h('button', { class: 'btn', type: 'button', 'aria-expanded': 'false', title: 'Escolher pasta' }, icon('folder', 16), h('span', { class: 'hide-sm' }, 'Escolher'), icon('chevronDown', 14));
  const tree = h('div', { class: 'ftree', role: 'tree' });
  const panel = h('div', { class: 'ftree-panel hidden' },
    h('div', { class: 'ftree-auto', role: 'treeitem', tabindex: '0', onclick: () => pick('') }, icon('sparkle', 15), h('span', null, 'Automático — pasta pessoal nova em /users/<utilizador>')),
    tree);
  let loaded = false;

  function mark() {
    const v = normalize(input.value);
    for (const r of panel.querySelectorAll('[data-path]')) r.classList.toggle('on', r.dataset.path === v);
    panel.querySelector('.ftree-auto').classList.toggle('on', v === '');
  }
  function normalize(p) { p = p.trim(); if (!p) return ''; return '/' + p.split('/').filter(Boolean).join('/'); }
  function pick(p) {
    input.value = p;
    mark();
    close();
    input.dispatchEvent(new Event('input'));
  }
  function close() { panel.classList.add('hidden'); toggle.setAttribute('aria-expanded', 'false'); }

  async function loadInto(container, p, depth) {
    container.replaceChildren(h('div', { class: 'ftree-msg', style: { paddingLeft: depth * 18 + 12 + 'px' } }, 'A carregar…'));
    let r;
    try { r = await api('GET', `/api/admin/dirs?path=${encodeURIComponent(p)}`); }
    catch (e) { container.replaceChildren(h('div', { class: 'ftree-msg' }, e.message)); return; }
    container.replaceChildren();
    if (!r.dirs.length) container.append(h('div', { class: 'ftree-msg', style: { paddingLeft: depth * 18 + 12 + 'px' } }, 'Sem subpastas'));
    for (const d of r.dirs) container.append(node(d, depth));
    if (r.truncated) container.append(h('div', { class: 'ftree-msg' }, 'Mostradas as primeiras 500 pastas — escreve o caminho para outras.'));
    mark();
    // auto-expand towards the current value
    const v = normalize(input.value);
    for (const el of container.querySelectorAll(':scope > .ftree-node')) {
      const np = el.dataset.node;
      if (v.startsWith(np + '/')) el.querySelector('.ftree-caret')?.click();
    }
  }

  function node(d, depth) {
    const kids = h('div', { class: 'ftree-kids hidden', role: 'group' });
    let open = false, fetched = false;
    const caret = d.hasChildren
      ? h('button', { class: 'ftree-caret', type: 'button', 'aria-label': `Abrir ${d.name}`, onclick: async (e) => {
          e.stopPropagation();
          open = !open;
          caret.classList.toggle('open', open);
          kids.classList.toggle('hidden', !open);
          if (open && !fetched) { fetched = true; await loadInto(kids, d.path, depth + 1); }
        } }, icon('chevronRight', 14))
      : h('span', { class: 'ftree-caret ftree-leaf' });
    const row = h('div', { class: 'ftree-row', role: 'treeitem', tabindex: '0', 'data-path': d.path, style: { paddingLeft: depth * 18 + 6 + 'px' }, title: d.path,
      onclick: () => pick(d.path),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); pick(d.path); } if (e.key === 'ArrowRight' && !open) caret.click?.(); if (e.key === 'ArrowLeft' && open) caret.click?.(); } },
      caret, icon('folder', 16), h('span', { class: 'ftree-name' }, d.name), h('span', { class: 'ftree-path' }, d.path));
    return h('div', { class: 'ftree-node', 'data-node': d.path }, row, kids);
  }

  toggle.addEventListener('click', async () => {
    const opening = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !opening);
    toggle.setAttribute('aria-expanded', String(opening));
    if (opening && !loaded) {
      loaded = true;
      tree.replaceChildren();
      const rootNode = node({ name: 'Todos os ficheiros', path: '/', hasChildren: true }, 0);
      rootNode.querySelector('.ftree-path').textContent = '/';
      tree.append(rootNode);
      rootNode.querySelector('.ftree-caret').click();
    }
    if (opening) mark();
  });
  input.addEventListener('input', mark);
  input.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); if (panel.classList.contains('hidden')) toggle.click(); } });
  const el = h('div', { class: 'ftree-wrap' }, h('div', { class: 'ftree-input' }, input, toggle), panel);
  return { el, input };
}

function showGenerated(username, password, { managed = false, then } = {}) {
  modal({
    title: 'Credenciais geradas', icon: 'key',
    body: h('div', null,
      h('p', { class: 'muted-p' }, `Entrega estas credenciais a ${username} por um canal seguro. Não voltam a ser mostradas.`),
      h('div', { class: 'secret-box' }, h('span', null, password), h('button', { class: 'btn btn-sm', onclick: () => copyText(password) }, icon('copy', 14), 'Copiar')),
      h('div', { class: 'note' }, icon('info', 18), h('span', null, managed ? 'A palavra-passe é gerida por ti: o utilizador não a pode mudar.' : 'Vai ter de escolher uma nova palavra-passe no primeiro login.'))),
    actions: [{ label: 'Já guardei', kind: 'primary' }],
    onClose: then,
  });
}

function resetPassword(u) {
  const pw = h('input', { class: 'input', type: 'text', placeholder: 'vazio = gerar uma segura', autocomplete: 'new-password' });
  modal({
    title: `Redefinir palavra-passe de ${u.username}`, icon: 'key',
    body: h('div', null, h('p', { class: 'muted-p' }, 'As sessões ativas dessa pessoa serão terminadas e terá de escolher uma nova palavra-passe ao entrar.'), h('label', { class: 'field' }, h('span', null, 'Nova palavra-passe'), pw)),
    actions: [{ label: 'Cancelar' }, {
      label: 'Redefinir', kind: 'primary', onClick: async () => {
        const r = await api('PATCH', `/api/admin/users/${u.id}`, pw.value ? { password: pw.value } : { resetPassword: true });
        toast('Palavra-passe redefinida', 'success');
        if (r.generatedPassword) showGenerated(u.username, r.generatedPassword);
        users();
      },
    }],
  });
}

function blockDialog(u) {
  const reason = h('input', { class: 'input', placeholder: 'ex.: saiu da empresa, atividade suspeita…' });
  const dur = h('select', { class: 'input' }, h('option', { value: '0' }, 'Até desbloquear manualmente'), h('option', { value: '1' }, '1 hora'), h('option', { value: '24' }, '24 horas'), h('option', { value: '168' }, '7 dias'), h('option', { value: '720' }, '30 dias'));
  modal({
    title: `Bloquear ${u.displayName}?`, icon: 'ban', className: 'modal-danger',
    body: h('div', null,
      h('p', { class: 'muted-p' }, 'A pessoa é desligada de imediato em todos os dispositivos e não consegue voltar a entrar. Os links públicos dela deixam de funcionar enquanto estiver bloqueada.'),
      h('label', { class: 'field' }, h('span', null, 'Motivo (visível para o utilizador)'), reason),
      h('label', { class: 'field' }, h('span', null, 'Duração'), dur)),
    actions: [{ label: 'Cancelar' }, {
      label: 'Bloquear', kind: 'danger', icon: 'ban', onClick: async () => {
        await api('POST', `/api/admin/users/${u.id}/block`, { reason: reason.value, hours: +dur.value });
        toast(`${u.username} bloqueado`, 'success');
        users();
      },
    }],
  });
}

async function deleteUser(u) {
  const ok = await confirmDialog({ title: `Eliminar ${u.username}?`, message: 'A conta, as sessões e os links públicos desta pessoa são apagados. Os ficheiros no disco ficam intactos. Esta ação não pode ser desfeita.', confirmLabel: 'Eliminar', danger: true, icon: 'trash' });
  if (!ok) return;
  try { await api('DELETE', `/api/admin/users/${u.id}`); toast('Utilizador eliminado', 'success'); users(); } catch (e) { toast(e.message, 'error'); }
}

/* =============================================================== SESSIONS */
async function sessions() {
  document.title = 'Sessões · ShareNOUVA';
  ctx.setTop(h('h1', null, 'Sessões ativas'), h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: sessions }, icon('refresh', 16), 'Atualizar'));
  loading();
  let list;
  try { list = (await api('GET', '/api/admin/sessions')).sessions; } catch (e) { return toast(e.message, 'error'); }
  const tbody = h('tbody');
  for (const s of list) {
    const online = Date.now() - s.lastSeen < 5 * 60_000;
    tbody.append(h('tr', null,
      h('td', null, h('div', { class: 'user-cell' }, avatar(s.username, 32), h('div', null, h('b', null, s.username), s.current ? h('small', null, 'esta sessão') : null))),
      h('td', null, parseUA(s.ua)),
      h('td', null, h('span', { class: 'code' }, s.ip)),
      h('td', { class: 'dim' }, h('span', { style: { color: online ? 'var(--ok)' : 'var(--faint)' } }, '● '), fmtRel(s.lastSeen)),
      h('td', { class: 'dim hide-sm' }, fmtDate(s.createdAt)),
      h('td', { class: 'dim hide-sm' }, fmtRel(s.expiresAt)),
      h('td', { class: 'actions' }, s.current ? null : h('button', { class: 'btn btn-sm', onclick: async () => {
        try { await api('DELETE', `/api/admin/sessions/${s.id}`); toast('Sessão terminada', 'success'); sessions(); } catch (e) { toast(e.message, 'error'); }
      } }, icon('logout', 14), 'Terminar'))));
  }
  content().append(h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null, h('th', null, 'Utilizador'), h('th', null, 'Dispositivo'), h('th', null, 'IP'), h('th', null, 'Atividade'), h('th', { class: 'hide-sm' }, 'Início'), h('th', { class: 'hide-sm' }, 'Expira'), h('th'))),
    tbody))));
}

/* ================================================================== AUDIT */
let auditFilter = { q: '', action: '' };
async function audit() {
  document.title = 'Auditoria · ShareNOUVA';
  ctx.setTop(h('h1', null, 'Auditoria'));
  const q = h('input', { class: 'input', placeholder: 'Utilizador, ficheiro, IP…', value: auditFilter.q, type: 'search' });
  const groups = [['', 'Tudo'], ['security', 'Segurança'], ['auth', 'Entradas'], ['files', 'Ficheiros'], ['shares', 'Links'], ['admin', 'Administração']];
  const chips = h('div', { class: 'chips' });
  const tbody = h('tbody');
  const more = h('button', { class: 'btn hidden', style: { margin: '16px auto', display: 'flex' } }, 'Carregar mais');
  let last = 0;
  async function load(reset) {
    if (reset) { clear(tbody); last = 0; }
    const params = new URLSearchParams({ q: auditFilter.q, action: auditFilter.action, limit: '80' });
    if (last) params.set('before', last);
    try {
      const r = await api('GET', '/api/admin/audit?' + params);
      for (const a of r.entries) {
        const [label, cls, ic] = actInfo(a.action);
        tbody.append(h('tr', null,
          h('td', { class: 'dim', title: new Date(a.ts).toLocaleString('pt-PT') }, fmtDate(a.ts)),
          h('td', null, a.username ? h('div', { class: 'user-cell' }, avatar(a.username, 24), a.username) : h('span', { class: 'dim' }, '—')),
          h('td', null, h('span', { class: `badge ${cls}` }, icon(ic), label)),
          h('td', { style: { maxWidth: '340px', wordBreak: 'break-word' } }, a.target ? h('span', { class: 'code' }, a.target) : null, a.detail ? h('div', { class: 'dim', style: { whiteSpace: 'normal' } }, a.detail) : null),
          h('td', { class: 'hide-sm' }, h('span', { class: 'code' }, a.ip || '—'))));
        last = a.id;
      }
      if (!tbody.children.length) tbody.append(h('tr', null, h('td', { colspan: '5', class: 'dim', style: { textAlign: 'center', padding: '40px' } }, 'Sem registos.')));
      more.classList.toggle('hidden', !r.more);
    } catch (e) { toast(e.message, 'error'); }
  }
  more.addEventListener('click', () => load(false));
  function drawChips() {
    clear(chips);
    for (const [id, label] of groups) chips.append(h('button', { class: `chip ${auditFilter.action === id ? 'on' : ''}`, onclick: () => { auditFilter.action = id; drawChips(); load(true); } }, label));
  }
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { auditFilter.q = q.value; load(true); }, 300); });
  drawChips();
  content().append(
    h('div', { class: 'filters' }, chips, h('div', { class: 'spacer' }), h('div', { class: 'input-icon', style: { width: '260px' } }, icon('search', 16), q)),
    h('div', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, 'Quando'), h('th', null, 'Quem'), h('th', null, 'Ação'), h('th', null, 'Alvo / detalhe'), h('th', { class: 'hide-sm' }, 'IP'))), tbody))),
    more);
  load(true);
}

/* ================================================================= SHARES */
async function shares() {
  document.title = 'Links públicos · ShareNOUVA';
  ctx.setTop(h('h1', null, 'Links públicos'));
  loading();
  try {
    const r = await api('GET', '/api/admin/shares');
    content().append(sharesTable(r.shares, { onChange: shares, showOwner: true }));
  } catch (e) { toast(e.message, 'error'); }
}

/* =============================================================== SETTINGS */
function banDialog(ip, then) {
  const ipIn = h('input', { class: 'input', value: ip || '', placeholder: 'ex.: 203.0.113.7' });
  const reason = h('input', { class: 'input', placeholder: 'ex.: força bruta' });
  const dur = h('select', { class: 'input' }, h('option', { value: '0' }, 'Permanente'), h('option', { value: '1' }, '1 hora'), h('option', { value: '24' }, '24 horas'), h('option', { value: '168' }, '7 dias'));
  modal({
    title: 'Banir endereço IP', icon: 'ban', className: 'modal-danger',
    body: h('div', null, h('p', { class: 'muted-p' }, 'Todos os pedidos desse IP serão recusados, incluindo links públicos.'),
      h('label', { class: 'field' }, h('span', null, 'IP'), ipIn), h('label', { class: 'field' }, h('span', null, 'Motivo'), reason), h('label', { class: 'field' }, h('span', null, 'Duração'), dur)),
    actions: [{ label: 'Cancelar' }, { label: 'Banir', kind: 'danger', onClick: async () => { await api('POST', '/api/admin/bans', { ip: ipIn.value.trim(), reason: reason.value, hours: +dur.value }); toast('IP banido', 'success'); then?.(); } }],
  });
}

function backupPanel(b) {
  const box = h('div');
  const draw = () => clear(box).append(
    b.error ? h('div', { class: 'note warn' }, icon('alert', 18), h('span', null, `A última cópia falhou: ${b.error}`)) : '',
    h('p', { class: 'upd-line' }, h('b', null, b.last ? `Última cópia: ${fmtRel(b.last)}` : 'Ainda não há cópias'), h('br'), `${b.count} guardadas em ${b.dir}`),
    b.external ? '' : h('p', { class: 'desc' }, 'Estão no mesmo disco dos dados. Para as pôr noutro, define SN_BACKUP_DIR.'),
    h('button', { class: 'btn', type: 'button', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { b = await api('POST', '/api/admin/backup', {}); toast('Cópia guardada ✦', 'success'); } catch (ex) { toast(ex.message, 'error'); }
      draw();
    } }, icon('save', 16), 'Copiar agora'));
  draw();
  return h('div', { class: 'panel panel-pad' }, h('h3', null, icon('archive'), 'Cópias de segurança'),
    h('p', { class: 'desc' }, 'Contas, permissões e definições, uma vez por dia (guarda as últimas 14). Não inclui os teus ficheiros.'), box);
}

async function settings() {
  document.title = 'Definições · ShareNOUVA';
  ctx.setTop(h('h1', null, 'Definições'));
  loading();
  let s, bans, bk;
  try { [s, bans, bk] = await Promise.all([api('GET', '/api/admin/settings'), api('GET', '/api/admin/bans'), api('GET', '/api/admin/backup')]); } catch (e) { return toast(e.message, 'error'); }
  const v = s.settings;
  const f = {};
  const num = (k, label, hint, min, max) => { f[k] = h('input', { class: 'input', type: 'number', min, max, value: v[k] }); return h('label', { class: 'field' }, h('span', null, label), f[k], hint ? h('small', null, hint) : null); };
  const sw = (k, label, hint) => { const x = switchEl(label, hint, v[k]); f[k] = x.input; return x.el; };
  f.instanceName = h('input', { class: 'input', value: v.instanceName, maxlength: '40' });
  const grid = h('div', { class: 'settings-grid' },
    h('div', { class: 'panel panel-pad' }, h('h3', null, icon('lock'), 'Proteção de login'), h('p', { class: 'desc' }, 'Tranca só o IP que falha: ninguém consegue trancar a conta de outra pessoa.'),
      h('div', { class: 'grid2' }, num('lockoutThreshold', 'Falhas até trancar', null, 2, 50), num('lockoutMinutes', 'Minutos trancada', null, 1, 1440)),
      num('ipRateLimitPerMin', 'Tentativas de login por IP / minuto', 'Acima disto o IP recebe “aguarda um minuto”', 3, 1000)),
    h('div', { class: 'panel panel-pad' }, h('h3', null, icon('key'), 'Palavras-passe & 2FA'), h('p', { class: 'desc' }, 'Políticas aplicadas a todas as contas.'),
      num('minPasswordLength', 'Comprimento mínimo', null, 6, 64),
      sw('require2faForAdmins', '2FA obrigatória para administradores', 'Admins sem 2FA são obrigados a configurá-la')),
    h('div', { class: 'panel panel-pad' }, h('h3', null, icon('clock'), 'Sessões'), h('p', { class: 'desc' }, 'Quanto tempo alguém fica com sessão iniciada.'),
      h('div', { class: 'grid2' }, num('sessionHours', 'Duração máx. (horas)', null, 1, 720), num('idleMinutes', 'Inatividade (minutos)', null, 5, 43200))),
    h('div', { class: 'panel panel-pad' }, h('h3', null, icon('sparkle'), 'Geral'), h('p', { class: 'desc' }, 'Partilhas, limites e retenção.'),
      h('label', { class: 'field' }, h('span', null, 'Nome da instância'), f.instanceName),
      h('div', { class: 'grid2' }, num('maxUploadMB', 'Upload máx. (MB)', null, 1, 1048576), num('auditRetentionDays', 'Guardar auditoria (dias)', null, 1, 3650)),
      num('trashDays', 'Guardar na reciclagem (dias)', 'Com 0 fica desligada: elimina logo e esvazia o que lá estiver', 0, 365),
      sw('allowPublicShares', 'Permitir links públicos', 'Desligar suspende todos os links existentes')),
    updatePanel(sw('checkUpdates', 'Procurar versões novas', 'Pergunta ao GitHub de 6 em 6 horas. Mais nada sai do servidor.')),
    backupPanel(bk));
  const save = h('button', { class: 'btn btn-primary' }, icon('save', 16), 'Guardar definições');
  save.addEventListener('click', async () => {
    const payload = {};
    for (const [k, el] of Object.entries(f)) payload[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? parseInt(el.value, 10) : el.value;
    save.disabled = true;
    try { await api('PUT', '/api/admin/settings', payload); toast('Definições guardadas ✦', 'success'); ctx.state.instance.name = payload.instanceName; ctx.state.instance.trashDays = payload.trashDays; }
    catch (e) { toast(e.message, 'error'); } finally { save.disabled = false; }
  });

  const banBody = h('tbody');
  for (const b of bans.bans) {
    banBody.append(h('tr', null, h('td', null, h('span', { class: 'code' }, b.ip)), h('td', { class: 'dim' }, b.reason || '—'), h('td', { class: 'dim' }, b.until ? fmtRel(b.until) : 'Permanente'),
      h('td', { class: 'actions' }, h('button', { class: 'btn btn-sm', onclick: async () => { await api('DELETE', `/api/admin/bans/${encodeURIComponent(b.ip)}`); toast('Ban removido', 'success'); settings(); } }, 'Remover'))));
  }
  const bansPanel = h('div', { class: 'panel mt' },
    h('div', { class: 'panel-pad', style: { display: 'flex', alignItems: 'center', gap: '12px', paddingBottom: '10px' } },
      h('div', { style: { flex: 1 } }, h('h3', null, icon('ban'), 'IPs banidos'), h('p', { class: 'desc', style: { margin: 0 } }, 'Endereços impedidos de aceder ao ShareNOUVA.')),
      h('button', { class: 'btn btn-danger', onclick: () => banDialog('', settings) }, icon('plus', 16), 'Banir IP')),
    bans.bans.length ? h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'IP'), h('th', null, 'Motivo'), h('th', null, 'Expira'), h('th'))), banBody)
      : h('p', { class: 'dim', style: { padding: '0 22px 20px' } }, 'Nenhum IP banido.'));
  content().append(grid, h('div', { class: 'sticky-save' }, save), bansPanel);
}
