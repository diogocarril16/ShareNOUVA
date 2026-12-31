/* ShareNOUVA — núcleo de UI partilhado (app + página de partilha). Sem dependências. */

/* ------------------------------------------------------------ DOM builder */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) { if (sv == null) continue; if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
      }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (['value', 'checked', 'disabled', 'selected', 'indeterminate'].includes(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }
export const $ = (sel, root = document) => root.querySelector(sel);

/* ------------------------------------------------------------------ icons */
const I = {
  folder: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z',
  folderPlus: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z M12 10.5v5 M9.5 13h5',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5',
  image: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M4 16l5-5 4 4 3-3 4 4 M15.5 8.5h.01',
  video: 'M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z M16 10l5-3v10l-5-3',
  audio: 'M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  text: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M9 13h6 M9 17h4',
  code: 'M8 8l-4 4 4 4 M16 8l4 4-4 4 M14 5l-4 14',
  archive: 'M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z M3 4h18v4H3z M10 12h4',
  pdf: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M8.5 15.5h7',
  sheet: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M8 12h8v6H8z M12 12v6 M8 15h8',
  slides: 'M3 4h18v12H3z M12 16v4 M8 20h8',
  doc: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M8.5 12h7 M8.5 15h7 M8.5 18h4',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12 M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
  link: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
  move: 'M3 12h14 M13 6l6 6-6 6',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1 M16 3.13a4 4 0 0 1 0 7.75 M22 21v-1a6 6 0 0 0-4-5.65',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  userPlus: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M3 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1 M19 8v6 M16 11h6',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  shieldCheck: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M8.5 12l2.5 2.5 4.5-5',
  lock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 7.5-2',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M5.6 5.6l12.8 12.8',
  logout: 'M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3 M16 16l4-4-4-4 M20 12H9',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  sliders: 'M4 6h9 M17 6h3 M4 12h3 M11 12h9 M4 18h11 M19 18h1 M15 4v4 M9 10v4 M17 16v4',
  gauge: 'M4.5 16a8 8 0 1 1 15 0 M12 13l3.5-3.5 M12 13h.01',
  monitor: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  x: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  orbit: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M20.5 7.5C22 9.8 21 13 17.5 15.5S8 19.8 5.3 18.6 2.5 14 6.5 11',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  key: 'M8 15a4 4 0 1 1 3.46-6H21v3h-2v3h-3v-3h-4.54A4 4 0 0 1 8 15z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  refresh: 'M20 12a8 8 0 1 1-2.34-5.66 M20 4v4h-4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18',
  sparkle: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  alert: 'M12 3l10 18H2z M12 10v4 M12 17.5h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v6 M12 7.5h.01',
  plus: 'M12 5v14 M5 12h14',
  home: 'M3 11l9-7 9 7 M5 10v10h14V10',
  share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M8.6 13.5l6.8 4 M15.4 6.5l-6.8 4',
  save: 'M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z M8 3v5h7V3 M8 21v-7h8v7',
  fullscreen: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
};
const SVGNS = 'http://www.w3.org/2000/svg';
export function icon(name, size = 18, cls = '') {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', name === 'more' ? '3' : '1.8');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'ic ' + cls);
  const p = document.createElementNS(SVGNS, 'path');
  p.setAttribute('d', I[name] || I.file);
  s.append(p);
  return s;
}

export const TYPE_ICON = { folder: 'folder', image: 'image', video: 'video', audio: 'audio', pdf: 'pdf', text: 'code', archive: 'archive', doc: 'doc', sheet: 'sheet', slides: 'slides', file: 'file' };

/* ------------------------------------------------------------------- logo */
export function logo({ size = 34, word = true } = {}) {
  const wrap = h('div', { class: 'logo' });
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  // Constant, trusted markup only.
  wrap.innerHTML = `
  <svg class="logo-mark" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <radialGradient id="${id}c" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="#fff"/><stop offset=".28" stop-color="#ffe7a8"/>
        <stop offset=".55" stop-color="#ff8a3d"/><stop offset="1" stop-color="#ff3d8b" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#38e1ff"/><stop offset=".5" stop-color="#8b5cff"/><stop offset="1" stop-color="#ff3d8b"/>
      </linearGradient>
    </defs>
    <ellipse cx="32" cy="32" rx="29" ry="11" fill="none" stroke="url(#${id}r)" stroke-width="2.2" transform="rotate(-28 32 32)" opacity=".9"/>
    <g class="logo-rays" fill="#ffd9a0">
      <path d="M32 4 L34.2 27 L32 30 L29.8 27Z"/><path d="M32 60 L34.2 37 L32 34 L29.8 37Z"/>
      <path d="M4 32 L27 29.8 L30 32 L27 34.2Z"/><path d="M60 32 L37 29.8 L34 32 L37 34.2Z"/>
      <path d="M13 13 L28.5 27 L28 28.5 L27 28.5Z" opacity=".7"/><path d="M51 51 L35.5 37 L36 35.5 L37 35.5Z" opacity=".7"/>
      <path d="M51 13 L37 28.5 L35.5 28 L35.5 27Z" opacity=".7"/><path d="M13 51 L27 35.5 L28.5 36 L28.5 37Z" opacity=".7"/>
    </g>
    <circle cx="32" cy="32" r="14" fill="url(#${id}c)"/>
    <circle cx="32" cy="32" r="4.2" fill="#fff"/>
  </svg>`;
  if (word) wrap.append(h('span', { class: 'logo-word' }, 'Share', h('b', null, 'NOUVA')));
  return wrap;
}

/* -------------------------------------------------------------------- api */
export const session = { csrf: null, onAuthLost: null, onPending: null };

export async function api(method, url, body, opts = {}) {
  const headers = {};
  if (session.csrf) headers['X-CSRF-Token'] = session.csrf;
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let r;
  try {
    r = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw Object.assign(new Error('Sem ligação ao servidor'), { status: 0 });
  }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => null) : null;
  if (!r.ok) {
    const err = Object.assign(new Error(data?.error || `Erro ${r.status}`), { status: r.status, code: data?.code });
    if (r.status === 401 && err.code === 'AUTH' && !opts.quiet && session.onAuthLost) session.onAuthLost();
    if (err.code === 'IP_BANNED' && !opts.quiet && session.onAuthLost) session.onAuthLost(err.message);
    if (r.status === 403 && ['PASSWORD_CHANGE_REQUIRED', 'TOTP_REQUIRED'].includes(err.code) && session.onPending) session.onPending();
    throw err;
  }
  return data;
}

/* ------------------------------------------------------------------ toast */
let toastHost;
export function toast(msg, type = 'info', ms = 3800) {
  if (!toastHost) { toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toastHost); }
  const ic = { info: 'info', success: 'check', error: 'alert', warn: 'alert' }[type] || 'info';
  const t = h('div', { class: `toast toast-${type}` }, icon(ic, 18), h('span', null, msg));
  toastHost.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 350); }, ms);
}

/* ------------------------------------------------------------------ modal */
export function modal({ title, body, actions = [], wide = false, className = '', onClose, icon: ic } = {}) {
  const prevFocus = document.activeElement;
  const footer = h('div', { class: 'modal-actions' });
  const box = h('div', { class: `modal ${wide ? 'modal-wide' : ''} ${className}`, role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-head' },
      ic ? h('div', { class: 'modal-ic' }, icon(ic, 20)) : null,
      h('h2', null, title || ''),
      h('button', { class: 'btn-icon', 'aria-label': 'Fechar', onclick: () => close() }, icon('x'))),
    h('div', { class: 'modal-body' }, body),
    actions.length ? footer : null);
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) close(); } }, box);
  let closed = false;
  function close(result) {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    overlay.classList.remove('in');
    setTimeout(() => overlay.remove(), 200);
    onClose?.(result);
    prevFocus?.focus?.();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  }
  for (const a of actions) {
    const b = h('button', { class: `btn ${a.kind ? 'btn-' + a.kind : ''}`, type: a.submit ? 'submit' : 'button' }, a.icon ? icon(a.icon, 16) : null, a.label);
    b.addEventListener('click', async () => {
      if (!a.onClick) return close();
      b.disabled = true;
      try {
        const r = await a.onClick(b);
        if (r !== false) close(r);
      } catch (err) {
        toast(err.message, 'error');
      } finally { b.disabled = false; }
    });
    footer.append(b);
  }
  // Enter inside an input triggers the primary action
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
      const primary = footer.querySelector('.btn-primary, .btn-danger');
      if (primary) { e.preventDefault(); primary.click(); }
    }
  });
  document.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  requestAnimationFrame(() => {
    overlay.classList.add('in');
    (box.querySelector('[autofocus]') || box.querySelector('input, select, textarea') || footer.querySelector('.btn-primary'))?.focus();
  });
  return { close, el: box };
}

export function confirmDialog({ title, message, confirmLabel = 'Confirmar', danger = false, icon: ic }) {
  return new Promise((resolve) => {
    let ok = false;
    modal({
      title, icon: ic || (danger ? 'alert' : 'info'), className: danger ? 'modal-danger' : '',
      body: h('p', { class: 'muted-p' }, message),
      actions: [
        { label: 'Cancelar' },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => { ok = true; } },
      ],
      onClose: () => resolve(ok),
    });
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', confirmLabel = 'OK', selectBase = false, icon: ic }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { class: 'input', value, placeholder, autofocus: true, spellcheck: 'false' });
    modal({
      title, icon: ic,
      body: h('label', { class: 'field' }, h('span', null, label), input),
      actions: [
        { label: 'Cancelar' },
        { label: confirmLabel, kind: 'primary', onClick: () => { result = input.value.trim(); if (!result) return false; } },
      ],
      onClose: () => resolve(result),
    });
    if (selectBase) setTimeout(() => { const i = value.lastIndexOf('.'); input.setSelectionRange(0, i > 0 ? i : value.length); }, 60);
  });
}

/* --------------------------------------------------------------- formatters */
export function fmtSize(b) {
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b < 10 && i ? b.toFixed(1) : Math.round(b)} ${u[i]}`;
}
const dtf = new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export function fmtDate(ts) { return ts ? dtf.format(new Date(ts)) : '—'; }
const rtf = new Intl.RelativeTimeFormat('pt-PT', { numeric: 'auto' });
export function fmtRel(ts) {
  if (!ts) return 'nunca';
  const d = (ts - Date.now()) / 1000;
  const a = Math.abs(d);
  if (a < 45) return d < 0 ? 'agora mesmo' : 'daqui a instantes';
  if (a < 3600) return rtf.format(Math.round(d / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(d / 3600), 'hour');
  if (a < 86400 * 30) return rtf.format(Math.round(d / 86400), 'day');
  return fmtDate(ts);
}
export function parseUA(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl/i.test(ua) ? 'curl' : 'Navegador';
  const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} · ${o}` : b;
}
export function hue(str) {
  let x = 0;
  for (const c of String(str)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x % 360;
}
export function avatar(name, size = 34) {
  const hh = hue(name);
  const initials = String(name).replace(/[._-]+/g, ' ').trim().split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase() || '?';
  return h('div', { class: 'avatar', style: { width: size + 'px', height: size + 'px', fontSize: size * 0.38 + 'px', background: `linear-gradient(135deg, hsl(${hh} 90% 62%), hsl(${(hh + 70) % 360} 85% 50%))` } }, initials);
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = h('textarea', { value: text }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Copiado para a área de transferência', 'success', 2200);
}

/* -------------------------------------------------------------- starfield */
export function starfield(canvas) {
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w, h2, dpr, stars = [], shooting = null, mx = 0, my = 0, tx = 0, ty = 0, raf;
  const COLORS = ['#ffffff', '#ffe9c4', '#cfe8ff', '#ffd1e8', '#d9ccff'];
  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    w = canvas.width = innerWidth * dpr; h2 = canvas.height = innerHeight * dpr;
    canvas.style.width = innerWidth + 'px'; canvas.style.height = innerHeight + 'px';
    const n = Math.min(420, Math.floor((innerWidth * innerHeight) / 4200));
    stars = Array.from({ length: n }, () => {
      const z = Math.random();
      return { x: Math.random() * w, y: Math.random() * h2, z, r: (0.25 + z * 1.25) * dpr, c: COLORS[(Math.random() * COLORS.length) | 0], tw: Math.random() * Math.PI * 2, sp: 0.4 + Math.random() * 1.6 };
    });
  }
  function frame(t) {
    ctx.clearRect(0, 0, w, h2);
    mx += (tx - mx) * 0.04; my += (ty - my) * 0.04;
    for (const s of stars) {
      if (!reduce) { s.y += (0.02 + s.z * 0.09) * dpr; if (s.y > h2 + 4) { s.y = -4; s.x = Math.random() * w; } }
      const px = s.x + mx * s.z * 18 * dpr, py = s.y + my * s.z * 18 * dpr;
      const a = reduce ? 0.8 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.001 * s.sp + s.tw));
      ctx.globalAlpha = a * (0.35 + s.z * 0.65);
      ctx.fillStyle = s.c;
      ctx.beginPath(); ctx.arc(px, py, s.r, 0, Math.PI * 2); ctx.fill();
      if (s.z > 0.93) {
        ctx.globalAlpha = a * 0.25;
        ctx.fillRect(px - s.r * 4, py - 0.35 * dpr, s.r * 8, 0.7 * dpr);
        ctx.fillRect(px - 0.35 * dpr, py - s.r * 4, 0.7 * dpr, s.r * 8);
      }
    }
    if (!reduce) {
      if (!shooting && Math.random() < 0.0025) {
        shooting = { x: Math.random() * w * 0.8 + w * 0.2, y: Math.random() * h2 * 0.4, vx: -(6 + Math.random() * 6) * dpr, vy: (2.5 + Math.random() * 2) * dpr, life: 1 };
      }
      if (shooting) {
        const s = shooting;
        const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 14, s.y - s.vy * 14);
        g.addColorStop(0, 'rgba(255,240,220,0.95)'); g.addColorStop(1, 'rgba(255,120,80,0)');
        ctx.globalAlpha = s.life; ctx.strokeStyle = g; ctx.lineWidth = 1.6 * dpr;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 14, s.y - s.vy * 14); ctx.stroke();
        s.x += s.vx; s.y += s.vy; s.life -= 0.012;
        if (s.life <= 0 || s.x < -200 || s.y > h2 + 200) shooting = null;
      }
    }
    ctx.globalAlpha = 1;
    if (!reduce) raf = requestAnimationFrame(frame);
  }
  addEventListener('resize', () => { resize(); if (reduce) frame(0); });
  addEventListener('pointermove', (e) => { tx = e.clientX / innerWidth - 0.5; ty = e.clientY / innerHeight - 0.5; }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (reduce) return;
    if (document.hidden) cancelAnimationFrame(raf); else raf = requestAnimationFrame(frame);
  });
  resize();
  raf = requestAnimationFrame(frame);
}

/** Tempo que falta, curto: "2 min", "1 h 10 min". */
export function fmtLeft(secs) {
  if (!Number.isFinite(secs)) return '';
  if (secs < 60) return `${Math.max(1, Math.round(secs))} s`;
  const m = Math.round(secs / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Secção de página: título e explicação à esquerda, painel com o conteúdo à direita (empilha em ecrãs estreitos). */
export function section(ic, title, desc, ...body) {
  return h('section', { class: 'sec' },
    h('div', { class: 'sec-head' }, h('h3', null, icon(ic, 18), title), desc ? h('p', null, desc) : null),
    h('div', { class: 'panel sec-body' }, ...body));
}
/** Linha de definição: texto à esquerda, controlo à direita. */
export function setRow(label, hint, control, tag = 'label') {
  return h(tag, { class: 'set-row' }, h('span', { class: 'set-txt' }, h('b', null, label), hint ? h('small', null, hint) : null), h('span', { class: 'set-ctl' }, control));
}
