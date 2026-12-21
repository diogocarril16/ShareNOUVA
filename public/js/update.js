/* Atualização com um clique (só administradores). O trabalho é todo feito no servidor. */
import { h, clear, icon, api, toast, fmtRel } from './core.js';

const hosts = new Set();      // sítios onde o estado é mostrado (barra lateral e Definições)
let st = null, timer = null, from = null, target = null, lostAt = 0;

const running = () => from !== null;

function label() {
  if (!running()) return null;
  if (!st || lostAt || st.phase === 'restarting') return 'A reiniciar…';
  if (st.phase === 'downloading') return `A descarregar… ${st.progress}%`;
  if (st.phase === 'waiting') return st.transfers ? `À espera de ${st.transfers} transferência${st.transfers > 1 ? 's' : ''}…` : 'A preparar…';
  return 'A procurar…';
}

function draw() {
  for (const x of hosts) { if (x.el.isConnected) x.render(x.el); else if (x.seen) hosts.delete(x); }
}
function mount(render) {
  const el = h('div');
  const x = { el, render, seen: false };
  hosts.add(x);
  render(el);
  requestAnimationFrame(() => { x.seen = true; });
  return el;
}

async function poll() {
  clearTimeout(timer);
  try {
    st = await api('GET', '/api/admin/update', undefined, { quiet: true });
    lostAt = 0;
    if (st.target) target = st.target;
    if (running() && st.current !== from) {
      toast(`Atualizado para a versão ${st.current} ✦`, 'success');
      setTimeout(() => location.reload(), 1200);
      return;
    }
    if (running() && st.phase === 'idle') {
      from = null;
      if (st.error) toast(st.error, 'error', 7000);
      else if (target && st.failed.includes(target)) toast(`A versão ${target} não arrancou. Continuas na ${st.current}.`, 'error', 7000);
      else toast('Já tens a versão mais recente ✦', 'success');
    }
  } catch (e) {
    if (e.status === 401 || e.status === 403) { from = null; return; }
    // Durante o reinício é normal não haver resposta (ou o proxy dar 502).
    lostAt ||= Date.now();
    if (running() && Date.now() - lostAt > 180_000) { from = null; lostAt = 0; toast('O servidor não voltou a responder. Vê os registos do container.', 'error', 9000); }
  }
  draw();
  if (running() || (st && st.phase !== 'idle')) timer = setTimeout(poll, 1000);
}

async function update() {
  if (running()) return;
  from = st?.current || '?'; target = null;
  draw();
  try { st = await api('POST', '/api/admin/update/install', {}); from = st.current; } catch (e) { from = null; toast(e.message, 'error', 7000); draw(); return; }
  draw();
  timer = setTimeout(poll, 700);
}

export async function initUpdate() {
  try { st = await api('GET', '/api/admin/update', undefined, { quiet: true }); } catch { return; }
  if (st.phase !== 'idle') { from = st.current; timer = setTimeout(poll, 1000); }
  draw();
}

/** Barra lateral: a versão, ou o botão quando há uma nova. */
export function updateBadge() {
  return mount((el) => {
    clear(el);
    if (!st) return;
    if (running()) el.append(h('div', { class: 'upd-side is-busy', role: 'status' }, icon('refresh', 15), label()));
    else if (st.available && st.supported) el.append(h('button', { class: 'upd-side is-new', type: 'button', onclick: update }, icon('sparkle', 15), `Atualizar para a ${st.latest}`));
    else el.append(h('a', { class: 'upd-side', href: '#/admin/settings' }, `Versão ${st.current}`));
  });
}

/** Painel em Definições. */
export function updatePanel(autoSwitch) {
  const body = mount((el) => {
    clear(el);
    if (!st) return;
    const now = !running() ? null : label();
    const line = now ? 'Não precisas de fazer nada: a página volta a abrir sozinha.'
      : st.available ? `Há uma versão nova: ${st.latest}`
      : st.error ? st.error
      : st.checkedAt ? `Tens a versão mais recente · verificado ${fmtRel(st.checkedAt)}` : 'Ainda não foi verificado.';
    el.append(h('p', { class: 'upd-line', role: 'status' }, h('b', null, `Versão instalada: ${st.current}`), h('br'), line));
    if (st.available && st.notes) el.append(h('pre', { class: 'upd-notes' }, st.notes));
    if (st.failedBefore && !now) el.append(h('div', { class: 'note warn' }, icon('alert', 18), h('span', null, `A versão ${st.latest} não arrancou da última vez e o ShareNOUVA voltou a esta. Podes tentar outra vez.`)));
    if (!st.supported) el.append(h('div', { class: 'note warn' }, icon('info', 18), h('span', null, 'Esta instalação ainda não suporta atualizar pelo painel. Atualiza a imagem uma vez à mão.')));
    el.append(h('div', { class: 'upd-actions' },
      h('button', { class: 'btn btn-primary', type: 'button', disabled: !!now || !st.supported, onclick: update }, icon('refresh', 16), now || 'Atualizar'),
      now && st.phase === 'waiting' && st.transfers
        ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => api('POST', '/api/admin/update/install', { now: true }).catch((e) => toast(e.message, 'error')) }, 'Não esperar') : null));
  });
  return h('div', { class: 'panel panel-pad' }, h('h3', null, icon('refresh'), 'Atualizações'),
    h('p', { class: 'desc' }, 'Um clique e fica feito. Espera que as transferências acabem antes de reiniciar.'), body, autoSwitch);
}
