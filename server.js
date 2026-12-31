'use strict';
/*
 * ShareNOUVA — partilha de ficheiros em rede, com o brilho de uma supernova.
 * Zero dependências: Node.js >= 22.13 (node:sqlite, zlib.crc32).
 */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

const { open, DEFAULT_SETTINGS } = require('./lib/db');
const sec = require('./lib/security');
const F = require('./lib/files');
const { createUpdater } = require('./lib/updater');
const { createTransfers } = require('./lib/transfers');
const { createTrash } = require('./lib/trash');
const { iconFor } = require('./lib/icons');
const { createBackup } = require('./lib/backup');
const { HttpError, json, readJson, parseCookies, sha256, safeEqual, RateLimiter } = require('./lib/util');

/* ------------------------------------------------------------------ config */
const DATA = path.resolve(process.env.SN_DATA || path.join(__dirname, 'data'));
const ROOT = path.resolve(process.env.SN_ROOT || path.join(DATA, 'files'));
const PORT = +process.env.SN_PORT || 8080;
const HOST = process.env.SN_HOST || '0.0.0.0';
// SN_TRUST_PROXY: "1" = confiar em qualquer proxy; ou lista de IPs de proxies de confiança, ex. "192.168.1.10,127.0.0.1"
const TRUST_PROXY_RAW = (process.env.SN_TRUST_PROXY || '').trim();
const TRUST_PROXY = TRUST_PROXY_RAW !== '' && TRUST_PROXY_RAW !== '0';
const TRUSTED_PROXIES = TRUST_PROXY_RAW === '1' ? null : new Set(TRUST_PROXY_RAW.split(',').map((x) => x.trim()).filter(Boolean));
const TLS_CERT = process.env.SN_TLS_CERT;
const TLS_KEY = process.env.SN_TLS_KEY;
const PUBLIC = path.join(__dirname, 'public');
const INITIAL_PW_FILE = path.join(DATA, 'initial-admin-password.txt');

fs.mkdirSync(ROOT, { recursive: true });
const db = open(DATA);
sec.init(DATA);
const trash = createTrash({ db, root: ROOT });
const backup = createBackup({ db, dataDir: DATA });

const PERMS = ['download', 'upload', 'create', 'rename', 'delete', 'share', 'edit'];
const KEEPALIVE_MS = 30_000;
const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

/* ---------------------------------------------------------------- settings */
let settingsCache = null;
function S() {
  if (settingsCache) return settingsCache;
  const s = { ...DEFAULT_SETTINGS };
  for (const row of db.prepare('SELECT key, value FROM settings').all()) {
    if (row.key in s) { try { s[row.key] = JSON.parse(row.value); } catch { /* ignore */ } }
  }
  return (settingsCache = s);
}

/* --------------------------------------------------------------- bootstrap */
const VERSION = require('./package.json').version;
if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  const fromEnv = process.env.SN_ADMIN_PASSWORD;
  const adminUser = /^[a-zA-Z0-9._-]{2,32}$/.test(process.env.SN_ADMIN_USER || '') ? process.env.SN_ADMIN_USER : 'admin';
  const pw = fromEnv || sec.randomPassword(18);
  sec.hashPassword(pw).then((hash) => {
    db.prepare(`INSERT INTO users (username, display_name, password_hash, role, scope, perms, must_change_pw, created_at)
                VALUES (?, 'Administrador', ?, 'admin', '/', '{}', ?, ?)`).run(adminUser, hash, fromEnv ? 0 : 1, Date.now());
    if (!fromEnv) fs.writeFileSync(INITIAL_PW_FILE, `utilizador: ${adminUser}\npalavra-passe: ${pw}\n`, { mode: 0o600 });
    console.log('\n  ✦ Primeiro arranque — conta de administrador criada');
    console.log(`    utilizador:    ${adminUser}`);
    console.log(`    palavra-passe: ${fromEnv ? '(definida em SN_ADMIN_PASSWORD)' : pw}`);
    if (!fromEnv) console.log(`    (guardada também em ${INITIAL_PW_FILE} — apagada após a primeira troca)\n`);
  });
}

/* ----------------------------------------------------------------- helpers */
const limiter = new RateLimiter();

function peerIp(req) { return (req.socket.remoteAddress || '').replace(/^::ffff:/, ''); }
function fromTrustedProxy(req) {
  return TRUST_PROXY && (TRUSTED_PROXIES === null || TRUSTED_PROXIES.has(peerIp(req)));
}
function clientIp(req) {
  if (fromTrustedProxy(req)) {
    // The trusted proxy appends the address it saw as the LAST entry; earlier entries are client-supplied.
    const xf = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (xf.length) return xf[xf.length - 1].replace(/^::ffff:/, '');
    if (req.headers['x-real-ip']) return String(req.headers['x-real-ip']).trim();
  }
  return peerIp(req);
}
function isSecure(req) {
  return !!req.socket.encrypted || (fromTrustedProxy(req) && req.headers['x-forwarded-proto'] === 'https');
}

function audit(ctx, action, target = '', detail = '') {
  db.prepare('INSERT INTO audit (ts, user_id, username, action, target, ip, detail) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    Date.now(), ctx.user?.id ?? null, ctx.user?.username ?? ctx.username ?? null, action,
    String(target ?? '').slice(0, 500), ctx.ip ?? null,
    typeof detail === 'string' ? detail.slice(0, 1000) : JSON.stringify(detail).slice(0, 1000),
  );
}

function userPerms(u) {
  if (u.role === 'admin') return Object.fromEntries(PERMS.map((p) => [p, true]));
  let p = {};
  try { p = JSON.parse(u.perms || '{}'); } catch { /* */ }
  return Object.fromEntries(PERMS.map((k) => [k, !!p[k]]));
}
function need(u, perm) {
  if (!userPerms(u)[perm]) throw new HttpError(403, 'Não tens permissão para esta ação', 'FORBIDDEN');
}
function userRoot(u) {
  const r = path.resolve(ROOT, '.' + F.normRel(u.scope));
  if (!F.within(ROOT, r)) throw new HttpError(500, 'Âmbito inválido');
  fs.mkdirSync(r, { recursive: true });
  return r;
}

function isBlocked(u) {
  if (!u.blocked) return false;
  if (u.blocked_until && u.blocked_until < Date.now()) {
    db.prepare('UPDATE users SET blocked = 0, blocked_reason = NULL, blocked_until = NULL WHERE id = ?').run(u.id);
    u.blocked = 0;
    return false;
  }
  return true;
}

/** 2FA é exigida a esta conta: por utilizador, ou pela política global para administradores. */
function needs2fa(u) {
  return !!u.require_2fa || (u.role === 'admin' && !!S().require2faForAdmins);
}

function pubUser(u) {
  const now = Date.now();
  const blocked = !!u.blocked && !(u.blocked_until && u.blocked_until < now);
  return {
    id: u.id, username: u.username, displayName: u.display_name || u.username, role: u.role, scope: u.scope,
    perms: userPerms(u), blocked, blockedReason: blocked ? u.blocked_reason : null, blockedUntil: blocked ? u.blocked_until : null,
    locked: !!(u.locked_until && u.locked_until > now), lockedUntil: u.locked_until && u.locked_until > now ? u.locked_until : null,
    failedAttempts: u.failed_attempts, mustChangePassword: !!u.must_change_pw && !u.lock_pw, passwordManaged: !!u.lock_pw, totpEnabled: !!u.totp_enabled,
    require2fa: !!u.require_2fa, needs2fa: needs2fa(u), totpManaged: !!u.lock_2fa, quotaMB: u.quota_mb, recoveryLeft: u.totp_enabled ? recoveryLeft(u.id) : 0,
    createdAt: u.created_at, lastLogin: u.last_login, lastIp: u.last_ip,
  };
}

function cookie(name, value, { maxAge, secure, path: p = '/' } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=${p}; HttpOnly; SameSite=Strict`;
  if (maxAge != null) c += `; Max-Age=${maxAge}`;
  if (secure) c += '; Secure';
  return c;
}

function getUser(id) { return db.prepare('SELECT * FROM users WHERE id = ?').get(id); }
function adminCount() { return db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n; }

function intOr(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; }
function str(v, max = 500) { return typeof v === 'string' ? v.slice(0, max) : ''; }

/* ---------------------------------------------------------------- sessions */
function createSession(ctx, u) {
  const tok = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const now = Date.now();
  const hours = S().sessionHours;
  db.prepare('INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(sha256(tok), u.id, csrf, now, now + hours * 3600_000, now, ctx.ip, str(ctx.req.headers['user-agent'], 300));
  ctx.res.setHeader('Set-Cookie', cookie('sn_sid', tok, { maxAge: hours * 3600, secure: isSecure(ctx.req) }));
}

function loadSession(ctx) {
  const tok = ctx.cookies.sn_sid;
  if (!tok) return;
  const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(tok));
  if (!s) return;
  const now = Date.now();
  if (s.expires_at < now || now - s.last_seen > S().idleMinutes * 60_000) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(s.id);
    return;
  }
  const u = getUser(s.user_id);
  if (!u || isBlocked(u)) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(s.user_id);
    return;
  }
  // A lista de transferências atualiza-se sozinha: não conta como atividade de quem a tem aberta.
  if (now - s.last_seen > 30_000 && ctx.url.pathname !== '/api/admin/transfers') db.prepare('UPDATE sessions SET last_seen = ?, ip = ? WHERE id = ?').run(now, ctx.ip, s.id);
  ctx.session = s;
  ctx.user = u;
}

/* Pedidos a decorrer, para se poder cortar as transferências de quem fica sem acesso. */
const inFlight = new Set();
function trackRequest(ctx) {
  inFlight.add(ctx);
  ctx.res.once('close', () => inFlight.delete(ctx));
}
function cutRequests(match) { for (const c of [...inFlight]) if (match(c)) c.req.socket.destroy(); }
const transfers = createTransfers();
/** Regista um download na lista "a transferir agora", assim que se sabe o tamanho. */
function trackDownload(ctx, name, username) {
  const { res } = ctx, writeHead = res.writeHead;
  res.writeHead = function (status, headers) {
    const total = +headers?.['Content-Length'] || 0;
    if ((status === 200 || status === 206) && total > 0 && ctx.req.method === 'GET') {
      const m = /^bytes (\d+)-\d+\/(\d+)$/.exec(headers['Content-Range'] || '');
      transfers.begin(ctx, { kind: 'download', name, username, offset: m ? +m[1] : 0, total: m ? +m[2] : total });
    }
    return writeHead.apply(res, arguments);
  };
}

/** Apaga as sessões que respeitam a condição e corta logo o que estiverem a transferir. */
function endSessions(where, ...args) {
  const ids = new Set(db.prepare(`SELECT id FROM sessions WHERE ${where}`).all(...args).map((r) => r.id));
  db.prepare(`DELETE FROM sessions WHERE ${where}`).run(...args);
  cutRequests((c) => c.session && ids.has(c.session.id));
  return ids.size;
}

/** Uma transferência em curso conta como atividade: a sessão não expira enquanto houver bytes a passar. */
function keepSessionAlive(ctx) {
  const id = ctx.session.id, s = ctx.req.socket;
  let bytes = s.bytesWritten + s.bytesRead;
  const t = setInterval(() => {
    const now = s.bytesWritten + s.bytesRead;
    if (now !== bytes) db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(Date.now(), id);
    bytes = now;
  }, KEEPALIVE_MS);
  t.unref();
  ctx.res.once('close', () => clearInterval(t));
}

/** Ensure the request is authenticated (and CSRF-safe for writes). */
function auth(ctx, { allowPending = false, admin = false } = {}) {
  if (!ctx.user) throw new HttpError(401, 'Sessão terminada. Entra novamente.', 'AUTH');
  if (!['GET', 'HEAD'].includes(ctx.req.method)) {
    const h = ctx.req.headers['x-csrf-token'];
    if (!h || !safeEqual(h, ctx.session.csrf)) throw new HttpError(403, 'Token CSRF inválido', 'CSRF');
  }
  const u = ctx.user;
  if (!allowPending) {
    if (u.must_change_pw && !u.lock_pw) throw new HttpError(403, 'Tens de mudar a palavra-passe primeiro', 'PASSWORD_CHANGE_REQUIRED');
    if (needs2fa(u) && !u.totp_enabled) throw new HttpError(403, 'Ativa a 2FA para continuar', 'TOTP_REQUIRED');
  }
  if (admin && u.role !== 'admin') throw new HttpError(403, 'Apenas administradores', 'FORBIDDEN');
  return u;
}

/* ------------------------------------------------------------------ router */
const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
}

/* =================================================================== AUTH */
/** IPv6: conta a rede /64 inteira, senão bastava mudar de endereço para continuar a tentar. */
function ipKey(ip) {
  if (!ip || !ip.includes(':')) return ip || '?';
  const [a, b = ''] = ip.split('%')[0].split('::');
  const left = a.split(':').filter(Boolean), right = b.split(':').filter(Boolean);
  const all = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '').toLowerCase()).join(':') + '::/64';
}
function clearFailures(userId) {
  db.prepare('DELETE FROM login_fails WHERE user_id = ?').run(userId);
  db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
}
/**
 * Tranca só o IP que falha, para ninguém conseguir trancar a conta de outra pessoa.
 * Contra ataques de muitos IPs ao mesmo tempo, os que nunca entraram nesta conta ficam à espera.
 */
function lockedUntil(ctx, u) {
  const st = S(), now = Date.now(), ip = ipKey(ctx.ip);
  const row = db.prepare('SELECT locked_until FROM login_fails WHERE user_id = ? AND ip = ?').get(u.id, ip);
  if (row?.locked_until > now) return row.locked_until;
  const windowMs = st.lockoutMinutes * 60_000;
  const total = db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM login_fails WHERE user_id = ? AND ts > ?').get(u.id, now - windowMs).n;
  if (total < st.lockoutThreshold * 5) return null;
  const known = db.prepare("SELECT DISTINCT ip FROM audit WHERE action = 'login' AND user_id = ?").all(u.id).some((r) => ipKey(r.ip) === ip);
  return known ? null : now + windowMs;
}
function registerFailure(ctx, u, why) {
  const st = S(), now = Date.now(), ip = ipKey(ctx.ip);
  // As falhas antigas deixam de contar ao fim de um dia; depois de cumprir o bloqueio, recomeça do zero.
  db.prepare(`INSERT INTO login_fails (user_id, ip, n, ts) VALUES (?, ?, 1, ?) ON CONFLICT(user_id, ip) DO UPDATE SET
    n = CASE WHEN ts < ? OR locked_until IS NOT NULL THEN 1 ELSE n + 1 END, locked_until = NULL, ts = excluded.ts`).run(u.id, ip, now, now - 86400_000);
  const { n } = db.prepare('SELECT n FROM login_fails WHERE user_id = ? AND ip = ?').get(u.id, ip);
  db.prepare('UPDATE users SET failed_attempts = failed_attempts + 1 WHERE id = ?').run(u.id);
  audit({ ...ctx, user: u }, 'login_fail', u.username, why);
  if (n >= st.lockoutThreshold) {
    const until = now + st.lockoutMinutes * 60_000;
    db.prepare('UPDATE login_fails SET locked_until = ? WHERE user_id = ? AND ip = ?').run(until, u.id, ip);
    db.prepare('UPDATE users SET locked_until = ? WHERE id = ?').run(until, u.id);   // só para mostrar no painel
    audit({ ...ctx, user: u }, 'lockout', u.username, `${n} tentativas falhadas — ${ctx.ip} trancado ${st.lockoutMinutes} min`);
  }
}

route('POST', '/api/auth/login', async (ctx) => {
  const st = S();
  if (!limiter.hit('login:' + ctx.ip, st.ipRateLimitPerMin, 60_000)) {
    audit(ctx, 'rate_limited', ctx.ip, 'login');
    throw new HttpError(429, 'Demasiadas tentativas a partir deste IP. Espera um minuto.');
  }
  const body = await readJson(ctx.req, 16 * 1024);
  const username = str(body.username, 64).trim();
  const password = str(body.password, 256);
  if (!username || !password) throw new HttpError(400, 'Indica utilizador e palavra-passe');
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u) {
    await sec.dummyVerify(password);
    audit({ ...ctx, username }, 'login_fail', username, 'utilizador inexistente');
    throw new HttpError(401, 'Credenciais inválidas');
  }
  const now = Date.now();
  const locked = lockedUntil(ctx, u);
  if (locked) {
    audit({ ...ctx, user: u }, 'login_locked', u.username);
    throw new HttpError(423, `Demasiadas tentativas falhadas a partir daqui. Tenta de novo em ${Math.ceil((locked - now) / 60000)} min.`, 'LOCKED');
  }
  if (!(await sec.verifyPassword(password, u.password_hash))) {
    registerFailure(ctx, u, 'palavra-passe errada');
    throw new HttpError(401, 'Credenciais inválidas');
  }
  if (isBlocked(u)) {
    audit({ ...ctx, user: u }, 'login_blocked', u.username);
    throw new HttpError(403, 'Esta conta está bloqueada' + (u.blocked_reason ? `: ${u.blocked_reason}` : '.'), 'BLOCKED');
  }
  if (u.totp_enabled) {
    if (!body.totp) return json(ctx.res, 200, { totpRequired: true });
    const step = sec.verifyTotp(sec.decrypt(u.totp_secret), body.totp, u.totp_last_step);
    if (step != null) db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, u.id);
    else if (useRecoveryCode(u, body.totp)) audit({ ...ctx, user: u }, 'recovery_code_used', u.username, `restam ${recoveryLeft(u.id)}`);
    else {
      registerFailure(ctx, u, 'código 2FA errado');
      throw new HttpError(401, 'Código de verificação inválido', 'TOTP');
    }
  }
  db.prepare('DELETE FROM login_fails WHERE user_id = ? AND ip = ?').run(u.id, ipKey(ctx.ip));
  db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login = ?, last_ip = ? WHERE id = ?').run(now, ctx.ip, u.id);
  createSession(ctx, u);
  audit({ ...ctx, user: u }, 'login', u.username);
  json(ctx.res, 200, { ok: true });
});

route('POST', '/api/auth/logout', async (ctx) => {
  if (ctx.session) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(ctx.session.id);
    audit(ctx, 'logout', ctx.user.username);
  }
  json(ctx.res, 200, { ok: true }, { 'Set-Cookie': cookie('sn_sid', '', { maxAge: 0, secure: isSecure(ctx.req) }) });
});

/* ===================================================================== ME */
route('GET', '/api/me', async (ctx) => {
  const u = auth(ctx, { allowPending: true });
  const st = S();
  json(ctx.res, 200, {
    user: pubUser(u),
    csrf: ctx.session.csrf,
    pending: {
      passwordChange: !!u.must_change_pw && !u.lock_pw,
      totpSetup: needs2fa(u) && !u.totp_enabled,
    },
    instance: { name: st.instanceName, minPasswordLength: st.minPasswordLength, allowPublicShares: st.allowPublicShares, maxUploadMB: st.maxUploadMB, trashDays: st.trashDays },
  });
});

route('POST', '/api/me/password', async (ctx) => {
  const u = auth(ctx, { allowPending: true });
  if (u.lock_pw) throw new HttpError(403, 'A palavra-passe desta conta é gerida pelo administrador');
  const { current, next } = await readJson(ctx.req);
  if (!(await sec.verifyPassword(str(current, 256), u.password_hash))) {
    registerFailure(ctx, u, 'palavra-passe atual errada (troca)');
    throw new HttpError(400, 'A palavra-passe atual está errada');
  }
  const err = sec.checkPasswordPolicy(next, u.username, S().minPasswordLength);
  if (err) throw new HttpError(400, err);
  if (await sec.verifyPassword(next, u.password_hash)) throw new HttpError(400, 'A nova palavra-passe tem de ser diferente');
  db.prepare('UPDATE users SET password_hash = ?, must_change_pw = 0 WHERE id = ?').run(await sec.hashPassword(next), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(u.id, ctx.session.id);
  if (u.role === 'admin') fs.rmSync(INITIAL_PW_FILE, { force: true });
  audit(ctx, 'password_change', u.username);
  json(ctx.res, 200, { ok: true });
});

route('POST', '/api/me/2fa/setup', async (ctx) => {
  const u = auth(ctx, { allowPending: true });
  if (u.lock_2fa) throw new HttpError(403, 'A 2FA desta conta é gerida pelo administrador');
  if (u.totp_enabled) throw new HttpError(400, 'A 2FA já está ativa');
  const secret = pendingTotpSecret(u);
  json(ctx.res, 200, { secret, uri: totpUri(u.username, secret) });
});

route('POST', '/api/me/2fa/enable', async (ctx) => {
  const u = auth(ctx, { allowPending: true });
  const { code } = await readJson(ctx.req);
  if (u.lock_2fa) throw new HttpError(403, 'A 2FA desta conta é gerida pelo administrador');
  if (u.totp_enabled) throw new HttpError(400, 'A 2FA já está ativa');
  if (!u.totp_secret) throw new HttpError(400, 'Inicia a configuração primeiro');
  const step = sec.verifyTotp(sec.decrypt(u.totp_secret), code, null);
  if (step == null) throw totpSetupError(u, code);
  db.prepare('UPDATE users SET totp_enabled = 1, totp_last_step = ? WHERE id = ?').run(step, u.id);
  audit(ctx, '2fa_enable', u.username);
  json(ctx.res, 200, { ok: true, recoveryCodes: newRecoveryCodes(u.id) });
});

route('POST', '/api/me/2fa/recovery', async (ctx) => {
  const u = auth(ctx);
  if (u.lock_2fa) throw new HttpError(403, 'A 2FA desta conta é gerida pelo administrador');
  if (!u.totp_enabled) throw new HttpError(400, 'Ativa primeiro a 2FA');
  const { password } = await readJson(ctx.req);
  if (!(await sec.verifyPassword(str(password, 256), u.password_hash))) {
    registerFailure(ctx, u, 'palavra-passe errada (códigos de recuperação)');
    throw new HttpError(400, 'Palavra-passe errada');
  }
  audit(ctx, 'recovery_codes_new', u.username);
  json(ctx.res, 200, { recoveryCodes: newRecoveryCodes(u.id) });
});

route('POST', '/api/me/2fa/disable', async (ctx) => {
  const u = auth(ctx);
  const { password } = await readJson(ctx.req);
  if (u.lock_2fa) throw new HttpError(403, 'A 2FA desta conta é gerida pelo administrador');
  if (needs2fa(u)) throw new HttpError(400, 'A 2FA é obrigatória para a tua conta');
  if (!(await sec.verifyPassword(str(password, 256), u.password_hash))) throw new HttpError(400, 'Palavra-passe errada');
  clear2fa(u.id);
  audit(ctx, '2fa_disable', u.username);
  json(ctx.res, 200, { ok: true });
});

function sessionRow(s, currentId) {
  return { id: s.id, userId: s.user_id, username: s.username, transfers: transfers.countFor(s.id), ip: s.ip, ua: s.ua, createdAt: s.created_at, lastSeen: s.last_seen, expiresAt: s.expires_at, current: s.id === currentId };
}

route('GET', '/api/me/sessions', async (ctx) => {
  const u = auth(ctx);
  const rows = db.prepare('SELECT * FROM sessions WHERE user_id = ? ORDER BY last_seen DESC').all(u.id);
  json(ctx.res, 200, { sessions: rows.map((s) => sessionRow(s, ctx.session.id)) });
});

/* ================================================================== FILES */
async function dirOf(u, rel) {
  const root = userRoot(u);
  const r = await F.resolveIn(root, rel);
  const st = await fsp.stat(r.full);
  if (!st.isDirectory()) throw new HttpError(400, 'Não é uma pasta');
  return { root, ...r };
}

route('GET', '/api/files', async (ctx) => {
  const u = auth(ctx);
  const { full, rel } = await dirOf(u, ctx.url.searchParams.get('path') || '/');
  json(ctx.res, 200, { path: rel, items: await F.list(full) });
});

route('GET', '/api/download', async (ctx) => {
  const u = auth(ctx);
  const inline = ctx.url.searchParams.get('inline') === '1';
  if (!inline) need(u, 'download');
  const { full, rel } = await F.resolveIn(userRoot(u), ctx.url.searchParams.get('path'));
  if (!inline) trackDownload(ctx, rel);
  const fullDl = await F.sendFile(ctx.req, ctx.res, full, { inline });
  if (!inline && fullDl) audit(ctx, 'download', rel);
});

/** Pedido que continua uma transferência já começada (Range que não começa no byte 0). */
function isResume(req) {
  const m = /^bytes=(\d*)-/.exec(String(req.headers.range || ''));
  return !!m && m[1] !== '0';
}

// Ícone do jogo/programa que está numa pasta (ou de um .exe). 204 = não tem, fica o ícone normal.
route('GET', '/api/icon', async (ctx) => {
  const u = auth(ctx);
  const { full } = await F.resolveIn(userRoot(u), ctx.url.searchParams.get('path'));
  const ico = await iconFor(full);
  ctx.res.writeHead(ico ? 200 : 204, { 'Cache-Control': 'private, max-age=3600', ...(ico && { 'Content-Type': 'image/x-icon', 'Content-Length': ico.length }) });
  ctx.res.end(ico || undefined);
});

route('GET', '/api/zip', async (ctx) => {
  const u = auth(ctx);
  need(u, 'download');
  const root = userRoot(u);
  const paths = ctx.url.searchParams.getAll('p');
  if (!paths.length) throw new HttpError(400, 'Nada selecionado');
  const sources = [];
  for (const p of paths) {
    const r = await F.resolveIn(root, p);
    sources.push({ full: r.full, name: r.rel === '/' ? 'ficheiros' : path.basename(r.full) });
  }
  const entries = await F.collectZipEntries(sources);
  const zipName = (sources.length === 1 ? sources[0].name : 'sharenouva') + '.zip';
  if (!isResume(ctx.req)) audit(ctx, 'download_zip', paths.join(', '));
  trackDownload(ctx, zipName);
  await F.streamZip(ctx.req, ctx.res, entries, zipName);
});

route('GET', '/api/text', async (ctx) => {
  const u = auth(ctx);
  const { full } = await F.resolveIn(userRoot(u), ctx.url.searchParams.get('path'));
  const st = await fsp.stat(full);
  if (!st.isFile()) throw new HttpError(400, 'Não é um ficheiro');
  if (st.size > 2 * 1024 * 1024) throw new HttpError(413, 'Ficheiro demasiado grande para pré-visualizar');
  json(ctx.res, 200, { content: await fsp.readFile(full, 'utf8'), mtime: st.mtimeMs });
});

route('PUT', '/api/text', async (ctx) => {
  const u = auth(ctx);
  need(u, 'edit');
  const body = await readJson(ctx.req, 3 * 1024 * 1024);
  if (typeof body.content !== 'string') throw new HttpError(400, 'Conteúdo inválido');
  const { full, rel } = await F.resolveIn(userRoot(u), body.path);
  const st = await fsp.stat(full);
  if (!st.isFile()) throw new HttpError(400, 'Não é um ficheiro');
  if (body.mtime && Math.abs(st.mtimeMs - body.mtime) > 1) throw new HttpError(409, 'O ficheiro foi alterado por outra pessoa entretanto', 'CONFLICT');
  await fsp.writeFile(full, body.content, 'utf8');
  audit(ctx, 'edit', rel);
  json(ctx.res, 200, { ok: true, mtime: (await fsp.stat(full)).mtimeMs });
});

/* ------------------------------------------------------------ espaço */
const usageByRoot = new Map();
/** Quanto ocupa o espaço de uma conta: a pasta raiz dela mais o que ela tem na reciclagem. */
async function usedBy(u) {
  const root = userRoot(u), key = `${u.id}:${root}`, hit = usageByRoot.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  let value = await dirSize(root, undefined, true);
  for (const r of db.prepare('SELECT * FROM trash WHERE user_id = ?').all(u.id)) {
    if (!F.within(root, path.resolve(ROOT, '.' + r.path))) continue;
    value += r.is_dir ? await dirSize(path.resolve(ROOT, '.' + r.store)) : r.size || 0;
  }
  const fresh = { at: Date.now(), value };
  usageByRoot.set(key, fresh);
  return fresh;
}
const freeOf = async (dir) => { try { const sf = await fsp.statfs(dir); return sf.bavail * sf.bsize; } catch { return Infinity; } };
const DISK_RESERVE = 256 * 1024 * 1024;

/** Recusa antes de começar o que não ia caber. `tmp` é o upload em causa, para não se contar a si próprio. */
async function checkSpace(u, dirFull, need, tmp = '') {
  if (need <= 0) return;
  if (need + DISK_RESERVE > await freeOf(dirFull)) throw new HttpError(507, 'O disco do servidor não tem espaço para isto', 'DISK_FULL');
  if (!u.quota_mb) return;
  const pending = db.prepare('SELECT COALESCE(SUM(size - received), 0) AS n FROM uploads WHERE user_id = ? AND tmp <> ? AND updated_at > ?').get(u.id, tmp, Date.now() - 600_000).n;
  const quota = u.quota_mb * 1024 * 1024;
  if ((await usedBy(u)).value + pending + need > quota) throw new HttpError(413, `Não cabe no teu limite de ${+(u.quota_mb / 1024).toFixed(1)} GB`, 'QUOTA');
}

route('GET', '/api/me/usage', async (ctx) => {
  const u = auth(ctx);
  json(ctx.res, 200, { quota: u.quota_mb * 1024 * 1024, used: u.quota_mb ? (await usedBy(u)).value : null });
});

/* ------------------------------------------------------------ upload */
/*
 * O browser envia o ficheiro aos bocados e o servidor vai juntando num temporário escondido, na pasta de destino.
 * Se a ligação cair, o que já chegou fica guardado e o envio continua daí, mesmo depois de fechar a página:
 * o nome do temporário depende da conta, do destino, do tamanho e da data do ficheiro.
 */
const uploading = new Map();   // temporário → pedido que está a escrever nele
const finished = new Map();    // temporário → quando acabou (a última resposta pode perder-se pelo caminho)
const PARTIAL_DAYS = 7;

async function uploadTarget(ctx, { create = false } = {}) {
  const u = auth(ctx);
  need(u, 'upload');
  const sp = ctx.url.searchParams;
  const size = intOr(sp.get('size'), -1), mtime = intOr(sp.get('mtime'), 0);
  const segs = String(sp.get('name') || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!segs.length || segs.length > 32 || !segs.every(F.validName)) throw new HttpError(400, 'Nome de ficheiro inválido');
  const { root, rel: dirRel } = await dirOf(u, sp.get('dir') || '/');
  let cur = dirRel;
  for (const s of segs.slice(0, -1)) {
    cur = F.joinRel(cur, s);
    if (!create) continue;
    const r = await F.resolveIn(root, cur, { mustExist: false });
    await fsp.mkdir(r.full).catch((e) => { if (e.code !== 'EEXIST') throw e; });
  }
  const target = await F.resolveIn(root, F.joinRel(cur, segs[segs.length - 1]), { mustExist: false });
  const id = size < 0 ? crypto.randomBytes(12).toString('hex') : sha256([u.id, target.full, size, mtime].join('\0')).slice(0, 24);
  return { u, target, size, tmp: path.join(path.dirname(target.full), `.${id}${F.TMP_SUFFIX}`) };
}
const sizeOf = async (full) => (await fsp.stat(full).catch(() => null))?.size ?? 0;

const alreadyIn = async (t) => finished.has(t.tmp) && (await fsp.stat(t.target.full).catch(() => null))?.size === t.size;

/** Um só pedido escreve em cada temporário: o mais recente fica com ele (o anterior é uma ligação que já morreu). */
async function takeUpload(tmp, ctx) {
  for (let prev; (prev = uploading.get(tmp));) { prev.ctx.req.socket.destroy(); await prev.done; }
  let release;
  const done = new Promise((r) => { release = r; });
  uploading.set(tmp, { ctx, done });
  return () => { uploading.delete(tmp); release(); };
}
async function dropPartial(tmp) {
  await fsp.rm(tmp, { force: true }).catch(() => {});
  db.prepare('DELETE FROM uploads WHERE tmp = ?').run(tmp);
}

// Quanto já cá está deste ficheiro.
route('GET', '/api/upload', async (ctx) => {
  let t;
  try { t = await uploadTarget(ctx); } catch (e) { if (e.status === 404) return json(ctx.res, 200, { offset: 0 }); throw e; }
  json(ctx.res, 200, await alreadyIn(t) ? { done: true, offset: t.size } : { offset: t.size < 0 ? 0 : await sizeOf(t.tmp) });
});

// Cancelar: apaga o que já tinha chegado.
route('DELETE', '/api/upload', async (ctx) => {
  const { tmp } = await uploadTarget(ctx);
  const release = await takeUpload(tmp, ctx);
  try { await dropPartial(tmp); } finally { release(); }
  usageByRoot.clear();
  json(ctx.res, 200, { ok: true });
});

route('PUT', '/api/upload', async (ctx) => {
  const { u, target, size, tmp } = await uploadTarget(ctx, { create: true });
  const sp = ctx.url.searchParams, resumable = size >= 0;
  const max = S().maxUploadMB * 1024 * 1024;
  const len = intOr(ctx.req.headers['content-length'], -1);
  const offset = resumable ? intOr(sp.get('offset'), 0) : 0;
  const tooBig = () => new HttpError(413, `Ficheiro maior que o limite de ${S().maxUploadMB} MB`);
  if (size > max || len > max) throw tooBig();
  if (offset < 0 || (resumable && offset + Math.max(0, len) > size)) throw new HttpError(400, 'Envio inválido');
  const release = await takeUpload(tmp, ctx);
  try {
    if (offset > 0 && await alreadyIn({ tmp, target, size })) return json(ctx.res, 200, { ok: true, path: target.rel, complete: true });
    const conflict = async () => {
      const st = await fsp.stat(target.full).catch(() => null);
      if (st?.isDirectory()) throw new HttpError(409, 'Já existe uma pasta com esse nome', 'EXISTS');
      if (st && sp.get('overwrite') !== '1') throw new HttpError(409, 'Já existe um ficheiro com esse nome', 'EXISTS');
      if (st) need(u, 'delete');
      return st;
    };
    await conflict();
    const have = offset > 0 ? await sizeOf(tmp) : 0;
    if (have !== offset) return json(ctx.res, 409, { error: 'O envio continua noutro ponto', code: 'OFFSET', offset: have });
    await checkSpace(u, path.dirname(tmp), (resumable ? size : Math.max(0, len)) - offset, tmp);
    const mark = (received) => db.prepare(`INSERT INTO uploads (tmp, user_id, size, received, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(tmp) DO UPDATE SET received = excluded.received, updated_at = excluded.updated_at`).run(tmp, u.id, Math.max(size, 0), received, Date.now());
    mark(offset);
    finished.delete(tmp);
    const live = transfers.begin(ctx, { kind: 'upload', name: target.rel, total: resumable ? size : Math.max(0, len), offset, key: tmp });
    const usage = usageByRoot.get(`${u.id}:${userRoot(u)}`);
    let bytes = 0;
    try {
      await pipeline(ctx.req, new Transform({
        transform(c, _e, cb) {
          bytes += c.length; live.add(c.length);
          if (usage) usage.value += c.length;
          if (offset + bytes > (resumable ? size : max)) cb(resumable ? new HttpError(400, 'Envio inválido') : tooBig());
          else cb(null, c);
        },
      }), fs.createWriteStream(tmp, { flags: offset ? 'a' : 'w', highWaterMark: F.IO_CHUNK }));
      if (len >= 0 && bytes !== len) throw new HttpError(400, 'Envio incompleto');
    } catch (e) {
      if (!resumable || e instanceof HttpError) await dropPartial(tmp); else mark(await sizeOf(tmp));
      throw e;
    }
    if (resumable && offset + bytes < size) {
      mark(offset + bytes);
      return json(ctx.res, 200, { ok: true, offset: offset + bytes });
    }
    const existing = await conflict();
    if (existing && S().trashDays > 0) await trash.put(target.full, u);   // a versão substituída fica na reciclagem
    await fsp.rename(tmp, target.full);
    db.prepare('DELETE FROM uploads WHERE tmp = ?').run(tmp);
    if (resumable) finished.set(tmp, Date.now());
    audit(ctx, 'upload', target.rel, `${offset + bytes} bytes${existing ? ' (substituído)' : ''}`);
    json(ctx.res, 200, { ok: true, path: target.rel, complete: true });
  } finally { release(); }
});

/** Envios que ninguém retomou. */
async function expirePartials() {
  for (const [k, at] of finished) if (Date.now() - at > 600_000) finished.delete(k);
  for (const r of db.prepare('SELECT tmp FROM uploads WHERE updated_at < ?').all(Date.now() - PARTIAL_DAYS * 86400_000)) {
    if (!uploading.has(r.tmp) && r.tmp.endsWith(F.TMP_SUFFIX) && F.within(ROOT, r.tmp)) await dropPartial(r.tmp);
  }
}

route('POST', '/api/mkdir', async (ctx) => {
  const u = auth(ctx);
  need(u, 'create');
  const { dir, name } = await readJson(ctx.req);
  if (!F.validName(name)) throw new HttpError(400, 'Nome de pasta inválido');
  const { root, rel } = await dirOf(u, dir || '/');
  const t = await F.resolveIn(root, F.joinRel(rel, name), { mustExist: false });
  try { await fsp.mkdir(t.full); } catch (e) {
    if (e.code === 'EEXIST') throw new HttpError(409, 'Já existe algo com esse nome');
    throw e;
  }
  audit(ctx, 'mkdir', t.rel);
  json(ctx.res, 200, { ok: true, path: t.rel });
});

route('POST', '/api/rename', async (ctx) => {
  const u = auth(ctx);
  need(u, 'rename');
  const body = await readJson(ctx.req);
  if (!F.validName(body.name)) throw new HttpError(400, 'Nome inválido');
  const root = userRoot(u);
  const src = await F.resolveIn(root, body.path);
  if (src.rel === '/') throw new HttpError(400, 'Não podes mudar o nome da raiz');
  const dst = await F.resolveIn(root, F.joinRel(path.posix.dirname(src.rel), body.name), { mustExist: false });
  const exists = await fsp.stat(dst.full).catch(() => null);
  if (exists && dst.full.toLowerCase() !== src.full.toLowerCase()) throw new HttpError(409, 'Já existe algo com esse nome');
  await fsp.rename(src.full, dst.full);
  audit(ctx, 'rename', src.rel, `→ ${body.name}`);
  json(ctx.res, 200, { ok: true, path: dst.rel });
});

async function moveOrCopy(ctx, mode) {
  const u = auth(ctx);
  need(u, mode === 'move' ? 'rename' : 'create');
  const { paths, dest } = await readJson(ctx.req);
  if (!Array.isArray(paths) || !paths.length || paths.length > 1000) throw new HttpError(400, 'Seleção inválida');
  const d = await dirOf(u, dest);
  const done = [];
  for (const p of paths) {
    const src = await F.resolveIn(d.root, p);
    if (src.rel === '/') throw new HttpError(400, 'Não podes mover a raiz');
    const target = await F.resolveIn(d.root, F.joinRel(d.rel, path.basename(src.full)), { mustExist: false });
    if (F.within(src.full, target.full)) throw new HttpError(400, `Não podes colocar "${path.basename(src.full)}" dentro de si mesma`);
    if (await fsp.stat(target.full).catch(() => null)) throw new HttpError(409, `"${path.basename(src.full)}" já existe no destino`);
    if (mode === 'move') {
      try { await fsp.rename(src.full, target.full); } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        await fsp.cp(src.full, target.full, { recursive: true, errorOnExist: true, force: false });
        await fsp.rm(src.full, { recursive: true, force: true });
      }
    } else {
      const st = await fsp.stat(src.full);
      await checkSpace(u, d.full, st.isDirectory() ? await dirSize(src.full) : st.size);
      await fsp.cp(src.full, target.full, { recursive: true, errorOnExist: true, force: false });
    }
    done.push(src.rel);
  }
  usageByRoot.clear();
  audit(ctx, mode, done.join(', '), `→ ${d.rel}`);
  json(ctx.res, 200, { ok: true });
}
route('POST', '/api/move', (ctx) => moveOrCopy(ctx, 'move'));
route('POST', '/api/copy', (ctx) => moveOrCopy(ctx, 'copy'));

route('POST', '/api/delete', async (ctx) => {
  const u = auth(ctx);
  need(u, 'delete');
  const { paths } = await readJson(ctx.req);
  if (!Array.isArray(paths) || !paths.length || paths.length > 1000) throw new HttpError(400, 'Seleção inválida');
  const root = userRoot(u);
  for (const p of paths) {
    const r = await F.resolveIn(root, p);
    if (r.rel === '/') throw new HttpError(400, 'Não podes eliminar a raiz');
    if (S().trashDays > 0) await trash.put(r.full, u);
    else { await fsp.rm(r.full, { recursive: true, force: true }); usageByRoot.clear(); }
    audit(ctx, 'delete', r.rel, S().trashDays > 0 ? 'para a reciclagem' : '');
  }
  json(ctx.res, 200, { ok: true });
});

/* ------------------------------------------------------------ reciclagem */
/** Cada pessoa vê o que ela eliminou dentro da sua pasta; os administradores veem tudo. */
function trashRows(u) {
  const rows = db.prepare('SELECT * FROM trash ORDER BY deleted_at DESC, id DESC').all();
  if (u.role === 'admin') return rows;
  const root = userRoot(u);
  return rows.filter((r) => r.user_id === u.id && F.within(root, path.resolve(ROOT, '.' + r.path)));
}
async function trashSelection(ctx, u) {
  need(u, 'delete');
  const { ids, all } = await readJson(ctx.req);
  const rows = trashRows(u);
  if (all === true) return rows;
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000) throw new HttpError(400, 'Seleção inválida');
  const picked = rows.filter((r) => ids.includes(r.id));
  if (!picked.length) throw new HttpError(404, 'Este item já não está na reciclagem');
  return picked;
}
const trashLabel = (u, r) => u.role === 'admin' ? r.path : '/' + path.relative(userRoot(u), path.resolve(ROOT, '.' + r.path)).split(path.sep).join('/');

route('GET', '/api/trash', async (ctx) => {
  const u = auth(ctx);
  need(u, 'delete');
  const days = S().trashDays;
  json(ctx.res, 200, { days, items: trashRows(u).map((r) => {
    const label = trashLabel(u, r);
    return { id: r.id, name: path.posix.basename(r.path), path: label, isDir: !!r.is_dir, size: r.size, by: r.username, deletedAt: r.deleted_at, expiresAt: r.deleted_at + days * 86400_000 };
  }) });
});

route('POST', '/api/trash/restore', async (ctx) => {
  const u = auth(ctx);
  const rows = await trashSelection(ctx, u);
  const base = u.role === 'admin' ? ROOT : userRoot(u);
  for (const r of rows) audit(ctx, 'trash_restore', await trash.restore(r, base));
  json(ctx.res, 200, { ok: true, count: rows.length });
});

route('POST', '/api/trash/purge', async (ctx) => {
  const u = auth(ctx);
  const rows = await trashSelection(ctx, u);
  for (const r of rows) { await trash.purge(r); audit(ctx, 'trash_purge', r.path); }
  usageByRoot.clear();
  json(ctx.res, 200, { ok: true, count: rows.length });
});

route('GET', '/api/search', async (ctx) => {
  const u = auth(ctx);
  const q = str(ctx.url.searchParams.get('q'), 100).trim();
  if (q.length < 2) return json(ctx.res, 200, { results: [] });
  const root = userRoot(u);
  const { full } = await F.resolveIn(root, ctx.url.searchParams.get('path') || '/');
  json(ctx.res, 200, { results: await F.search(root, full, q) });
});

/* ================================================================= SHARES */
function shareUrl(ctx, token) {
  const proto = isSecure(ctx.req) ? 'https' : 'http';
  return `${proto}://${ctx.req.headers.host}/s/${token}`;
}
function shareRow(ctx, s) {
  const now = Date.now();
  const expired = (s.expires_at && s.expires_at < now) || (s.max_downloads && s.downloads >= s.max_downloads);
  return {
    id: s.id, token: s.token, url: shareUrl(ctx, s.token), path: s.path, name: path.posix.basename(s.path) || 'raiz',
    isDir: !!s.is_dir, hasPassword: !!s.password_hash, expiresAt: s.expires_at, maxDownloads: s.max_downloads,
    downloads: s.downloads, createdAt: s.created_at, owner: s.username, expired: !!expired,
  };
}

route('GET', '/api/shares', async (ctx) => {
  const u = auth(ctx);
  const rows = db.prepare('SELECT s.*, u.username FROM shares s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? ORDER BY s.created_at DESC').all(u.id);
  json(ctx.res, 200, { shares: rows.map((s) => shareRow(ctx, s)) });
});

route('POST', '/api/shares', async (ctx) => {
  const u = auth(ctx);
  need(u, 'share');
  if (!S().allowPublicShares) throw new HttpError(403, 'Os links públicos estão desativados pelo administrador');
  const body = await readJson(ctx.req);
  const root = userRoot(u);
  const r = await F.resolveIn(root, body.path);
  const st = await fsp.stat(r.full);
  const absRel = '/' + path.relative(ROOT, r.full).split(path.sep).join('/');
  const pw = str(body.password, 256);
  if (pw && pw.length < 4) throw new HttpError(400, 'A palavra-passe do link precisa de 4+ caracteres');
  const hours = intOr(body.expiresHours, 0);
  const maxDl = intOr(body.maxDownloads, 0);
  const token = crypto.randomBytes(16).toString('base64url');
  db.prepare('INSERT INTO shares (token, user_id, path, is_dir, password_hash, expires_at, max_downloads, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(token, u.id, absRel, st.isDirectory() ? 1 : 0, pw ? await sec.hashPassword(pw) : null,
      hours > 0 ? Date.now() + hours * 3600_000 : null, maxDl > 0 ? maxDl : null, Date.now());
  audit(ctx, 'share_create', r.rel, { password: !!pw, hours, maxDl });
  const row = db.prepare('SELECT s.*, u.username FROM shares s JOIN users u ON u.id = s.user_id WHERE token = ?').get(token);
  json(ctx.res, 200, { share: shareRow(ctx, row) });
});

route('DELETE', '/api/shares/:id', async (ctx) => {
  const u = auth(ctx);
  const s = db.prepare('SELECT * FROM shares WHERE id = ?').get(intOr(ctx.params.id, 0));
  if (!s || (s.user_id !== u.id && u.role !== 'admin')) throw new HttpError(404, 'Link não encontrado');
  db.prepare('DELETE FROM shares WHERE id = ?').run(s.id);
  audit(ctx, 'share_delete', s.path);
  json(ctx.res, 200, { ok: true });
});

/* ---------- public share access ---------- */
async function loadShare(ctx, { unlocked = true } = {}) {
  const s = db.prepare('SELECT s.*, u.blocked, u.blocked_until, u.username, u.role, u.perms FROM shares s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(String(ctx.params.token));
  if (!s || !S().allowPublicShares) throw new HttpError(404, 'Este link não existe ou foi removido');
  if (s.blocked && !(s.blocked_until && s.blocked_until < Date.now())) throw new HttpError(404, 'Este link não existe ou foi removido');
  if (!userPerms(s).share) throw new HttpError(404, 'Este link não existe ou foi removido');
  if (s.expires_at && s.expires_at < Date.now()) throw new HttpError(410, 'Este link expirou');
  if (s.max_downloads && s.downloads >= s.max_downloads) throw new HttpError(410, 'Este link atingiu o limite de transferências');
  const full = path.resolve(ROOT, '.' + F.normRel(s.path));
  const st = await fsp.stat(full).catch(() => null);
  if (!st) throw new HttpError(404, 'O conteúdo partilhado já não existe');
  if (unlocked && s.password_hash) {
    const c = ctx.cookies[`sn_sh_${s.id}`];
    if (!c || !safeEqual(c, sec.hmac(`${s.token}:${s.password_hash}`))) throw new HttpError(401, 'Este link está protegido por palavra-passe', 'SHARE_LOCKED');
  }
  return { s, full, st };
}

route('GET', '/api/public/shares/:token', async (ctx) => {
  const { s, full, st } = await loadShare(ctx, { unlocked: false });
  let locked = false;
  if (s.password_hash) {
    const c = ctx.cookies[`sn_sh_${s.id}`];
    locked = !c || !safeEqual(c, sec.hmac(`${s.token}:${s.password_hash}`));
  }
  json(ctx.res, 200, {
    name: path.basename(full), isDir: st.isDirectory(), size: st.isDirectory() ? null : st.size, mtime: st.mtimeMs,
    type: F.category(path.basename(full), st.isDirectory()), locked, owner: s.username, expiresAt: s.expires_at,
    instance: S().instanceName,
  });
});

route('POST', '/api/public/shares/:token/unlock', async (ctx) => {
  if (!limiter.hit('share:' + ctx.ip, 10, 60_000)) throw new HttpError(429, 'Demasiadas tentativas. Espera um minuto.');
  const { s } = await loadShare(ctx, { unlocked: false });
  const { password } = await readJson(ctx.req, 4096);
  if (!s.password_hash) return json(ctx.res, 200, { ok: true });
  if (!(await sec.verifyPassword(str(password, 256), s.password_hash))) {
    audit(ctx, 'share_unlock_fail', s.path);
    throw new HttpError(401, 'Palavra-passe errada');
  }
  json(ctx.res, 200, { ok: true }, {
    'Set-Cookie': cookie(`sn_sh_${s.id}`, sec.hmac(`${s.token}:${s.password_hash}`), { maxAge: 6 * 3600, secure: isSecure(ctx.req) }),
  });
});

async function inShare(full, st, rel) {
  if (!st.isDirectory()) {
    if (rel && F.normRel(rel) !== '/') throw new HttpError(404, 'Não encontrado');
    return { full, rel: '/' };
  }
  return F.resolveIn(full, rel || '/');
}

route('GET', '/api/public/shares/:token/list', async (ctx) => {
  const { full, st } = await loadShare(ctx);
  if (!st.isDirectory()) throw new HttpError(400, 'Não é uma pasta');
  const r = await inShare(full, st, ctx.url.searchParams.get('path'));
  json(ctx.res, 200, { path: r.rel, items: await F.list(r.full) });
});

route('GET', '/api/public/shares/:token/download', async (ctx) => {
  const { s, full, st } = await loadShare(ctx);
  const r = await inShare(full, st, ctx.url.searchParams.get('path'));
  const inline = ctx.url.searchParams.get('inline') === '1';
  if (!inline) trackDownload(ctx, path.basename(r.full), `link de ${s.username}`);
  const complete = await F.sendFile(ctx.req, ctx.res, r.full, { inline });
  if (complete && !inline) {
    db.prepare('UPDATE shares SET downloads = downloads + 1 WHERE id = ?').run(s.id);
    audit({ ...ctx, username: 'público' }, 'share_download', path.posix.join(s.path, r.rel), `link de ${s.username}`);
  }
});

route('GET', '/api/public/shares/:token/zip', async (ctx) => {
  const { s, full, st } = await loadShare(ctx);
  if (!st.isDirectory()) throw new HttpError(400, 'Não é uma pasta');
  const r = await inShare(full, st, ctx.url.searchParams.get('path'));
  const name = r.rel === '/' ? path.basename(full) : path.basename(r.full);
  const entries = await F.collectZipEntries([{ full: r.full, name }]);
  if (!isResume(ctx.req)) {
    db.prepare('UPDATE shares SET downloads = downloads + 1 WHERE id = ?').run(s.id);
    audit({ ...ctx, username: 'público' }, 'share_download', path.posix.join(s.path, r.rel), `zip, link de ${s.username}`);
  }
  trackDownload(ctx, name + '.zip', `link de ${s.username}`);
  await F.streamZip(ctx.req, ctx.res, entries, name + '.zip');
});

/* ================================================================== ADMIN */
async function dirSize(dir, budget = { n: 200000 }, skipHidden = false) {
  let total = 0;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const d of entries) {
    if (--budget.n < 0) break;
    if (skipHidden && d.name.toLowerCase().startsWith(F.HIDDEN_PREFIX)) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) total += await dirSize(p, budget, skipHidden);
    else if (d.isFile()) { try { total += (await fsp.stat(p)).size; } catch { /* */ } }
  }
  return total;
}
let usageCache = { at: 0, value: 0 };

/** Discos onde estão os ficheiros: o da raiz e os que estiverem montados em pastas dentro dela. */
async function disks() {
  const out = [], seen = new Set(), limit = S().diskAlertPct;
  const add = async (full, name) => {
    try {
      const { dev } = await fsp.stat(full);
      if (seen.has(dev)) return;
      seen.add(dev);
      const sf = await fsp.statfs(full), total = sf.blocks * sf.bsize, free = sf.bavail * sf.bsize;
      if (!total) return;
      const pct = Math.round((1 - free / total) * 100);
      out.push({ name, total, free, pct, alert: pct >= limit });
    } catch { /* sem acesso */ }
  };
  await add(ROOT, 'Principal');
  for (const d of await fsp.readdir(ROOT, { withFileTypes: true }).catch(() => [])) if (d.isDirectory() && !F.isHidden(d.name)) await add(path.join(ROOT, d.name), d.name);
  return out;
}

route('GET', '/api/admin/disks', async (ctx) => {
  auth(ctx, { admin: true });
  json(ctx.res, 200, { disks: await disks() });
});

route('GET', '/api/admin/transfers', async (ctx) => {
  auth(ctx, { admin: true });
  json(ctx.res, 200, { transfers: transfers.list() });
});

route('GET', '/api/admin/stats', async (ctx) => {
  auth(ctx, { admin: true });
  const now = Date.now();
  const day = now - 86400_000;
  const one = (sql, ...a) => db.prepare(sql).get(...a).n;
  if (now - usageCache.at > 60_000) usageCache = { at: now, value: await dirSize(ROOT) };
  const hourly = Array(24).fill(0).map(() => ({ ok: 0, fail: 0 }));
  for (const r of db.prepare("SELECT ts, action FROM audit WHERE ts > ? AND action IN ('login','login_fail')").all(day)) {
    const idx = Math.min(23, Math.floor((r.ts - day) / 3600_000));
    hourly[idx][r.action === 'login' ? 'ok' : 'fail']++;
  }
  json(ctx.res, 200, {
    users: one('SELECT COUNT(*) AS n FROM users'),
    admins: one("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),
    blocked: one('SELECT COUNT(*) AS n FROM users WHERE blocked = 1 AND (blocked_until IS NULL OR blocked_until > ?)', now),
    locked: one('SELECT COUNT(*) AS n FROM users WHERE locked_until > ?', now),
    totp: one('SELECT COUNT(*) AS n FROM users WHERE totp_enabled = 1'),
    sessions: one('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', now),
    shares: one('SELECT COUNT(*) AS n FROM shares WHERE (expires_at IS NULL OR expires_at > ?) AND (max_downloads IS NULL OR downloads < max_downloads)', now),
    logins24h: one("SELECT COUNT(*) AS n FROM audit WHERE action = 'login' AND ts > ?", day),
    failed24h: one("SELECT COUNT(*) AS n FROM audit WHERE action IN ('login_fail','login_locked','login_blocked') AND ts > ?", day),
    uploads24h: one("SELECT COUNT(*) AS n FROM audit WHERE action = 'upload' AND ts > ?", day),
    bans: one('SELECT COUNT(*) AS n FROM ip_bans WHERE until IS NULL OR until > ?', now),
    storageUsed: usageCache.value, disks: await disks(), hourly,
    recent: db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 12').all(),
    attention: db.prepare('SELECT * FROM users WHERE (blocked = 1 AND (blocked_until IS NULL OR blocked_until > ?)) OR locked_until > ? OR failed_attempts > 0 ORDER BY username').all(now, now).map(pubUser),
    topFailIps: db.prepare("SELECT ip, COUNT(*) AS n FROM audit WHERE action = 'login_fail' AND ts > ? GROUP BY ip ORDER BY n DESC LIMIT 5").all(day),
  });
});

route('GET', '/api/admin/users', async (ctx) => {
  auth(ctx, { admin: true });
  const rows = db.prepare('SELECT * FROM users ORDER BY username COLLATE NOCASE').all();
  const counts = Object.fromEntries(db.prepare('SELECT user_id, COUNT(*) AS n FROM sessions WHERE expires_at > ? GROUP BY user_id').all(Date.now()).map((r) => [r.user_id, r.n]));
  json(ctx.res, 200, { users: rows.map((u) => ({ ...pubUser(u), sessions: counts[u.id] || 0 })) });
});

// Folder tree for the "Pasta raiz" picker: always relative to the server root, independent of the admin's own scope.
route('GET', '/api/admin/dirs', async (ctx) => {
  auth(ctx, { admin: true });
  const { full, rel } = await F.resolveIn(ROOT, ctx.url.searchParams.get('path') || '/');
  let entries;
  try { entries = await fsp.readdir(full, { withFileTypes: true }); } catch { return json(ctx.res, 200, { path: rel, dirs: [] }); }
  const names = [];
  for (const d of entries) {
    if (d.name.startsWith('.') || d.name === 'lost+found' || d.name.endsWith(F.TMP_SUFFIX)) continue;
    const p = path.join(full, d.name);
    const st = await fsp.stat(p).catch(() => null);
    if (st?.isDirectory()) names.push(d.name);
  }
  names.sort((a, b) => a.localeCompare(b, 'pt', { numeric: true, sensitivity: 'base' }));
  const dirs = await Promise.all(names.slice(0, 500).map(async (name) => {
    let hasChildren = false;
    try {
      for (const c of await fsp.readdir(path.join(full, name), { withFileTypes: true })) {
        if (!c.name.startsWith('.') && c.name !== 'lost+found' && (c.isDirectory() || c.isSymbolicLink())) { hasChildren = true; break; }
      }
    } catch { /* unreadable */ }
    return { name, path: F.joinRel(rel, name), hasChildren };
  }));
  json(ctx.res, 200, { path: rel, dirs, truncated: names.length > 500 });
});

function cleanPerms(p) {
  const out = {};
  for (const k of PERMS) out[k] = !!(p && p[k]);
  return JSON.stringify(out);
}
function cleanScope(scope, username) {
  const s = scope && String(scope).trim() ? F.normRel(scope) : `/users/${username}`;
  fs.mkdirSync(path.resolve(ROOT, '.' + s), { recursive: true });
  return s;
}

/** Limite de espaço em MB; 0 = sem limite. */
function cleanQuota(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (!Number.isInteger(v) || v < 0 || v > 1e9) throw new HttpError(400, 'Limite de espaço inválido');
  return v;
}

route('POST', '/api/admin/users', async (ctx) => {
  auth(ctx, { admin: true });
  const b = await readJson(ctx.req);
  const username = str(b.username, 64).trim();
  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'Nome de utilizador: 2-32 caracteres (letras, números, . _ -)');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'Esse utilizador já existe');
  const role = b.role === 'admin' ? 'admin' : 'user';
  let password = str(b.password, 256);
  let generated = null;
  if (!password) { password = generated = sec.randomPassword(14); }
  else {
    const err = sec.checkPasswordPolicy(password, username, S().minPasswordLength);
    if (err) throw new HttpError(400, err);
  }
  const scope = cleanScope(b.scope, username);
  const quota = cleanQuota(b.quotaMB);
  const info = db.prepare(`INSERT INTO users (username, display_name, password_hash, role, scope, perms, must_change_pw, require_2fa, lock_2fa, lock_pw, quota_mb, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(username, str(b.displayName, 80).trim() || null, await sec.hashPassword(password), role, scope,
    cleanPerms(b.perms), b.mustChangePassword === false && !generated ? 0 : 1, b.require2fa ? 1 : 0, b.totpManaged ? 1 : 0, b.passwordManaged ? 1 : 0, quota, Date.now());
  audit(ctx, 'user_create', username, { role, scope, require2fa: !!b.require2fa, totpManaged: !!b.totpManaged, passwordManaged: !!b.passwordManaged });
  json(ctx.res, 200, { user: pubUser(getUser(info.lastInsertRowid)), generatedPassword: generated });
});

function targetUser(ctx) {
  const t = getUser(intOr(ctx.params.id, 0));
  if (!t) throw new HttpError(404, 'Utilizador não encontrado');
  return t;
}

route('PATCH', '/api/admin/users/:id', async (ctx) => {
  const me = auth(ctx, { admin: true });
  const t = targetUser(ctx);
  const b = await readJson(ctx.req);
  const changes = [];
  if (b.require2fa && !t.require_2fa && t.id === me.id && !me.totp_enabled) throw new HttpError(400, 'Ativa primeiro a tua própria 2FA antes de a tornares obrigatória');
  if (b.role !== undefined) {
    const role = b.role === 'admin' ? 'admin' : 'user';
    if (role !== t.role) {
      if (t.id === me.id) throw new HttpError(400, 'Não podes alterar o teu próprio papel');
      if (t.role === 'admin' && adminCount() <= 1) throw new HttpError(400, 'Tem de existir pelo menos um administrador');
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, t.id); changes.push(`papel=${role}`);
    }
  }
  if (b.displayName !== undefined) { db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(str(b.displayName, 80).trim() || null, t.id); changes.push('nome'); }
  if (b.scope !== undefined) { const sc = cleanScope(b.scope, t.username); db.prepare('UPDATE users SET scope = ? WHERE id = ?').run(sc, t.id); changes.push(`âmbito=${sc}`); }
  if (b.quotaMB !== undefined && cleanQuota(b.quotaMB) !== t.quota_mb) {
    const q = cleanQuota(b.quotaMB);
    db.prepare('UPDATE users SET quota_mb = ? WHERE id = ?').run(q, t.id); changes.push(q ? `limite de ${+(q / 1024).toFixed(1)} GB` : 'sem limite de espaço');
  }
  if (b.perms !== undefined) { db.prepare('UPDATE users SET perms = ? WHERE id = ?').run(cleanPerms(b.perms), t.id); changes.push('permissões'); }
  if (b.mustChangePassword !== undefined) { db.prepare('UPDATE users SET must_change_pw = ? WHERE id = ?').run(b.mustChangePassword ? 1 : 0, t.id); changes.push('forçar troca'); }
  if (b.require2fa !== undefined && !!b.require2fa !== !!t.require_2fa) {
    db.prepare('UPDATE users SET require_2fa = ? WHERE id = ?').run(b.require2fa ? 1 : 0, t.id);
    changes.push(b.require2fa ? '2FA exigida' : '2FA opcional');
  }
  if (b.totpManaged !== undefined && !!b.totpManaged !== !!t.lock_2fa) {
    db.prepare('UPDATE users SET lock_2fa = ? WHERE id = ?').run(b.totpManaged ? 1 : 0, t.id);
    changes.push(b.totpManaged ? '2FA gerida pelo admin' : '2FA gerida pelo utilizador');
  }
  if (b.passwordManaged !== undefined && !!b.passwordManaged !== !!t.lock_pw) {
    db.prepare('UPDATE users SET lock_pw = ? WHERE id = ?').run(b.passwordManaged ? 1 : 0, t.id);
    changes.push(b.passwordManaged ? 'palavra-passe gerida pelo admin' : 'palavra-passe gerida pelo utilizador');
  }
  let generated = null;
  if (b.password !== undefined || b.resetPassword) {
    let pw = str(b.password, 256);
    if (!pw) pw = generated = sec.randomPassword(14);
    else { const err = sec.checkPasswordPolicy(pw, t.username, S().minPasswordLength); if (err) throw new HttpError(400, err); }
    db.prepare('UPDATE users SET password_hash = ?, must_change_pw = 1 WHERE id = ?').run(await sec.hashPassword(pw), t.id);
    clearFailures(t.id);
    if (t.id !== me.id) endSessions('user_id = ?', t.id);
    changes.push('palavra-passe redefinida');
  }
  audit(ctx, 'user_update', t.username, changes.join(', '));
  json(ctx.res, 200, { user: pubUser(getUser(t.id)), generatedPassword: generated });
});

route('DELETE', '/api/admin/users/:id', async (ctx) => {
  const me = auth(ctx, { admin: true });
  const t = targetUser(ctx);
  if (t.id === me.id) throw new HttpError(400, 'Não te podes eliminar a ti mesmo');
  if (t.role === 'admin' && adminCount() <= 1) throw new HttpError(400, 'Tem de existir pelo menos um administrador');
  endSessions('user_id = ?', t.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(t.id);
  audit(ctx, 'user_delete', t.username);
  json(ctx.res, 200, { ok: true });
});

route('POST', '/api/admin/users/:id/block', async (ctx) => {
  const me = auth(ctx, { admin: true });
  const t = targetUser(ctx);
  if (t.id === me.id) throw new HttpError(400, 'Não te podes bloquear a ti mesmo');
  const b = await readJson(ctx.req);
  const hours = intOr(b.hours, 0);
  const until = hours > 0 ? Date.now() + hours * 3600_000 : null;
  db.prepare('UPDATE users SET blocked = 1, blocked_reason = ?, blocked_until = ? WHERE id = ?').run(str(b.reason, 200).trim() || null, until, t.id);
  endSessions('user_id = ?', t.id);
  audit(ctx, 'user_block', t.username, `${b.reason || 'sem motivo'}${hours ? ` (${hours}h)` : ' (indefinido)'}`);
  json(ctx.res, 200, { user: pubUser(getUser(t.id)) });
});

route('POST', '/api/admin/users/:id/unblock', async (ctx) => {
  auth(ctx, { admin: true });
  const t = targetUser(ctx);
  db.prepare('UPDATE users SET blocked = 0, blocked_reason = NULL, blocked_until = NULL WHERE id = ?').run(t.id);
  clearFailures(t.id);
  audit(ctx, 'user_unblock', t.username);
  json(ctx.res, 200, { user: pubUser(getUser(t.id)) });
});

route('POST', '/api/admin/users/:id/unlock', async (ctx) => {
  auth(ctx, { admin: true });
  const t = targetUser(ctx);
  clearFailures(t.id);
  audit(ctx, 'user_unlock', t.username);
  json(ctx.res, 200, { user: pubUser(getUser(t.id)) });
});

route('POST', '/api/admin/users/:id/logout', async (ctx) => {
  const me = auth(ctx, { admin: true });
  const t = targetUser(ctx);
  const n = t.id === me.id
    ? endSessions('user_id = ? AND id != ?', t.id, ctx.session.id)
    : endSessions('user_id = ?', t.id);
  audit(ctx, 'user_logout', t.username, `${n} sessões terminadas`);
  json(ctx.res, 200, { ok: true, count: n });
});

// Reabrir a janela mostra a mesma chave por confirmar; se mudasse, a entrada já lida na app deixava de servir.
function pendingTotpSecret(u) {
  if (u.totp_secret) return sec.decrypt(u.totp_secret);
  const secret = sec.newTotpSecret();
  db.prepare('UPDATE users SET totp_secret = ?, totp_last_step = NULL WHERE id = ?').run(sec.encrypt(secret), u.id);
  return secret;
}

function newRecoveryCodes(userId) {
  const codes = sec.newRecoveryCodes();
  db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
  const ins = db.prepare('INSERT INTO recovery_codes (user_id, hash) VALUES (?, ?)');
  for (const c of codes) ins.run(userId, sec.recoveryHash(userId, c));
  return codes;
}
function recoveryLeft(userId) { return db.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?').get(userId).n; }
function useRecoveryCode(u, code) {
  const hash = sec.recoveryHash(u.id, code);
  return !!hash && db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND hash = ?').run(u.id, hash).changes === 1;
}
function clear2fa(userId) {
  db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL WHERE id = ?').run(userId);
  db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
}

function totpSetupError(u, code) {
  const skew = sec.totpClockSkew(sec.decrypt(u.totp_secret), code);
  if (skew == null) return new HttpError(400, 'Código inválido. Apaga da app as entradas antigas desta conta, lê este QR outra vez e usa o código novo.');
  const min = Math.max(1, Math.round(Math.abs(skew) / 60));
  return new HttpError(400, `O código está certo, mas o relógio do telemóvel está cerca de ${min} min ${skew < 0 ? 'atrasado' : 'adiantado'}. Ativa a hora automática e tenta outra vez.`);
}

function totpUri(username, secret) {
  const label = encodeURIComponent(`${S().instanceName}:${username}`);
  const issuer = encodeURIComponent(S().instanceName);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

// O administrador configura a 2FA de outra conta (ex.: no telemóvel do utilizador, ao vivo).
route('POST', '/api/admin/users/:id/2fa/setup', async (ctx) => {
  auth(ctx, { admin: true });
  const t = targetUser(ctx);
  if (t.totp_enabled) throw new HttpError(400, 'Esta conta já tem 2FA. Repõe-na primeiro.');
  const secret = pendingTotpSecret(t);
  json(ctx.res, 200, { secret, uri: totpUri(t.username, secret) });
});

route('POST', '/api/admin/users/:id/2fa/enable', async (ctx) => {
  auth(ctx, { admin: true });
  const t = targetUser(ctx);
  const { code } = await readJson(ctx.req);
  if (t.totp_enabled) throw new HttpError(400, 'Esta conta já tem 2FA');
  if (!t.totp_secret) throw new HttpError(400, 'Inicia a configuração primeiro');
  const step = sec.verifyTotp(sec.decrypt(t.totp_secret), code, null);
  if (step == null) throw totpSetupError(t, code);
  db.prepare('UPDATE users SET totp_enabled = 1, totp_last_step = ? WHERE id = ?').run(step, t.id);
  audit(ctx, '2fa_admin_setup', t.username);
  json(ctx.res, 200, { recoveryCodes: newRecoveryCodes(t.id), user: pubUser(getUser(t.id)) });
});

route('POST', '/api/admin/users/:id/reset-2fa', async (ctx) => {
  auth(ctx, { admin: true });
  const t = targetUser(ctx);
  clear2fa(t.id);
  audit(ctx, '2fa_reset', t.username);
  json(ctx.res, 200, { user: pubUser(getUser(t.id)) });
});

route('GET', '/api/admin/sessions', async (ctx) => {
  auth(ctx, { admin: true });
  const rows = db.prepare('SELECT s.*, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? ORDER BY s.last_seen DESC').all(Date.now());
  json(ctx.res, 200, { sessions: rows.map((s) => sessionRow(s, ctx.session.id)) });
});

/** Termina uma sessão. Com `minutes`, o IP dela também fica sem acesso durante esse tempo, seja qual for a conta. */
route('POST', '/api/admin/sessions/:id/end', async (ctx) => {
  auth(ctx, { admin: true });
  const minutes = intOr((await readJson(ctx.req)).minutes, 0);
  if (minutes < 0 || minutes > 43200) throw new HttpError(400, 'Duração inválida (máximo 30 dias)');
  const s = db.prepare('SELECT s.*, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?').get(intOr(ctx.params.id, 0));
  if (!s) throw new HttpError(404, 'Essa sessão já tinha terminado');
  if (s.id === ctx.session.id) throw new HttpError(400, 'Esta é a tua sessão. Para saíres, usa o botão Sair');
  const ip = ipKey(s.ip);
  if (minutes && ip === ipKey(ctx.ip)) throw new HttpError(400, 'Essa sessão está no mesmo IP que tu: se o bloqueasses, também ficavas sem acesso');
  endSessions('id = ?', s.id);
  audit(ctx, 'session_revoke', s.username, `sessão #${s.id} (${s.ip})`);
  let ended = 1;
  if (minutes) {
    banIp(ip, `Sessão de ${s.username} terminada`, Date.now() + minutes * 60_000);
    for (const r of db.prepare('SELECT id, ip FROM sessions').all()) if (ipKey(r.ip) === ip) ended += endSessions('id = ?', r.id);
    audit(ctx, 'ip_ban', ip, `${minutes} min, sessão de ${s.username}`);
  }
  json(ctx.res, 200, { ok: true, ended });
});

route('GET', '/api/admin/audit', async (ctx) => {
  auth(ctx, { admin: true });
  const sp = ctx.url.searchParams;
  const where = [];
  const args = [];
  const q = str(sp.get('q'), 100).trim();
  if (q) { where.push('(username LIKE ? OR target LIKE ? OR ip LIKE ? OR detail LIKE ?)'); const l = `%${q}%`; args.push(l, l, l, l); }
  const action = str(sp.get('action'), 40);
  if (action) {
    const groups = {
      auth: ['login', 'logout', 'login_fail', 'login_locked', 'login_blocked', 'lockout', 'rate_limited', 'password_change', '2fa_enable', '2fa_disable'],
      security: ['login_fail', 'login_locked', 'login_blocked', 'lockout', 'rate_limited', 'share_unlock_fail', 'ip_ban', 'ip_unban', 'user_block'],
      files: ['upload', 'download', 'download_zip', 'delete', 'rename', 'move', 'copy', 'mkdir', 'edit'],
      shares: ['share_create', 'share_delete', 'share_download', 'share_unlock_fail'],
      admin: ['user_create', 'user_update', 'user_delete', 'user_block', 'user_unblock', 'user_unlock', 'user_logout', '2fa_reset', '2fa_admin_setup', 'settings_update', 'app_update', 'ip_ban', 'ip_unban', 'session_revoke'],
    };
    const list = groups[action] || [action];
    where.push(`action IN (${list.map(() => '?').join(',')})`); args.push(...list);
  }
  const before = intOr(sp.get('before'), 0);
  if (before) { where.push('id < ?'); args.push(before); }
  const limit = Math.min(200, Math.max(10, intOr(sp.get('limit'), 60)));
  const rows = db.prepare(`SELECT * FROM audit ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit);
  json(ctx.res, 200, { entries: rows, more: rows.length === limit });
});

route('GET', '/api/admin/shares', async (ctx) => {
  auth(ctx, { admin: true });
  const rows = db.prepare('SELECT s.*, u.username FROM shares s JOIN users u ON u.id = s.user_id ORDER BY s.created_at DESC').all();
  json(ctx.res, 200, { shares: rows.map((s) => shareRow(ctx, s)) });
});

route('GET', '/api/admin/settings', async (ctx) => {
  auth(ctx, { admin: true });
  json(ctx.res, 200, { settings: S(), defaults: DEFAULT_SETTINGS });
});

const SETTING_RULES = {
  instanceName: (v) => typeof v === 'string' && v.trim().length >= 1 && v.length <= 40 ? v.trim() : null,
  minPasswordLength: (v) => Number.isInteger(v) && v >= 6 && v <= 64 ? v : null,
  lockoutThreshold: (v) => Number.isInteger(v) && v >= 2 && v <= 50 ? v : null,
  lockoutMinutes: (v) => Number.isInteger(v) && v >= 1 && v <= 1440 ? v : null,
  ipRateLimitPerMin: (v) => Number.isInteger(v) && v >= 3 && v <= 1000 ? v : null,
  sessionHours: (v) => Number.isInteger(v) && v >= 1 && v <= 720 ? v : null,
  idleMinutes: (v) => Number.isInteger(v) && v >= 5 && v <= 43200 ? v : null,
  maxUploadMB: (v) => Number.isInteger(v) && v >= 1 && v <= 1048576 ? v : null,
  auditRetentionDays: (v) => Number.isInteger(v) && v >= 1 && v <= 3650 ? v : null,
  require2faForAdmins: (v) => typeof v === 'boolean' ? v : null,
  allowPublicShares: (v) => typeof v === 'boolean' ? v : null,
  checkUpdates: (v) => typeof v === 'boolean' ? v : null,
  diskAlertPct: (v) => Number.isInteger(v) && v >= 50 && v <= 99 ? v : null,
  trashDays: (v) => Number.isInteger(v) && v >= 0 && v <= 365 ? v : null,
};

route('PUT', '/api/admin/settings', async (ctx) => {
  const me = auth(ctx, { admin: true });
  const b = await readJson(ctx.req);
  const changed = [];
  for (const [k, rule] of Object.entries(SETTING_RULES)) {
    if (b[k] === undefined) continue;
    const v = rule(b[k]);
    if (v === null) throw new HttpError(400, `Valor inválido para ${k}`);
    if (k === 'require2faForAdmins' && v && !me.totp_enabled) throw new HttpError(400, 'Ativa primeiro a tua própria 2FA antes de a tornares obrigatória');
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
    changed.push(k);
  }
  settingsCache = null;
  audit(ctx, 'settings_update', changed.join(', '));
  json(ctx.res, 200, { settings: S() });
});

/* ----------------------------------------------------------- atualizações */
let installCtx = null;
const updater = createUpdater({
  version: VERSION, dataDir: DATA, restart: () => shutdown(75),
  onInstalled: (v) => { audit(installCtx, 'app_update', `${VERSION} → ${v}`); backup.run(); },
});
const autoCheck = () => { if (S().checkUpdates && !updater.isBusy()) updater.check(); };
setTimeout(autoCheck, 20_000).unref();
setInterval(autoCheck, 6 * 3600_000).unref();

route('GET', '/api/admin/backup', async (ctx) => {
  auth(ctx, { admin: true });
  json(ctx.res, 200, backup.status());
});

route('POST', '/api/admin/backup', async (ctx) => {
  auth(ctx, { admin: true });
  if (!backup.run()) throw new HttpError(500, `A cópia falhou: ${backup.status().error}`);
  audit(ctx, 'backup');
  json(ctx.res, 200, backup.status());
});

route('GET', '/api/admin/update', async (ctx) => {
  auth(ctx, { admin: true });
  json(ctx.res, 200, updater.status());
});

route('POST', '/api/admin/update/check', async (ctx) => {
  auth(ctx, { admin: true });
  if (!updater.isBusy()) await updater.check();
  json(ctx.res, 200, updater.status());
});

route('POST', '/api/admin/update/install', async (ctx) => {
  auth(ctx, { admin: true });
  const { now } = await readJson(ctx.req);
  if (!updater.supported) throw new HttpError(409, 'Esta instalação ainda não suporta atualizar pelo painel. Atualiza a imagem uma vez à mão.');
  if (updater.isBusy()) { if (now === true) updater.forceNow(); }
  else { installCtx = { user: ctx.user, ip: ctx.ip }; updater.install(); }
  json(ctx.res, 200, updater.status());
});

route('GET', '/api/admin/bans', async (ctx) => {
  auth(ctx, { admin: true });
  json(ctx.res, 200, { bans: db.prepare('SELECT * FROM ip_bans WHERE until IS NULL OR until > ? ORDER BY created_at DESC').all(Date.now()) });
});

function banIp(ip, reason, until) {
  // Um bloqueio mais longo (ou permanente) que já exista não é encurtado.
  const old = db.prepare('SELECT until FROM ip_bans WHERE ip = ? AND (until IS NULL OR until > ?)').get(ip, Date.now());
  if (!old || (old.until && (!until || until > old.until))) {
    db.prepare('INSERT OR REPLACE INTO ip_bans (ip, reason, until, created_at) VALUES (?, ?, ?, ?)').run(ip, reason, until, Date.now());
    banCache = null;
  }
  cutRequests((c) => c.ip === ip || ipKey(c.ip) === ip);
}

route('POST', '/api/admin/bans', async (ctx) => {
  auth(ctx, { admin: true });
  const b = await readJson(ctx.req);
  const ip = str(b.ip, 64).trim();
  if (!/^[0-9a-fA-F:.]{3,64}$/.test(ip)) throw new HttpError(400, 'IP inválido');
  if (ip === ctx.ip) throw new HttpError(400, 'Esse é o teu IP atual — não te podes banir a ti próprio');
  const hours = intOr(b.hours, 0);
  db.prepare('DELETE FROM ip_bans WHERE ip = ?').run(ip);   // à mão, vale sempre a duração nova
  banIp(ip, str(b.reason, 200) || null, hours > 0 ? Date.now() + hours * 3600_000 : null);
  audit(ctx, 'ip_ban', ip, b.reason || '');
  json(ctx.res, 200, { ok: true });
});

route('DELETE', '/api/admin/bans/:ip', async (ctx) => {
  auth(ctx, { admin: true });
  const ip = decodeURIComponent(ctx.params.ip);
  db.prepare('DELETE FROM ip_bans WHERE ip = ?').run(ip);
  banCache = null;
  audit(ctx, 'ip_unban', ip);
  json(ctx.res, 200, { ok: true });
});

/* ================================================================== HTTP */
let banCache = null;
/** Devolve null se o IP pode entrar, ou { until } se está bloqueado (until null = sem fim). */
function ipBan(ip) {
  if (!banCache) {
    banCache = new Map(db.prepare('SELECT ip, until FROM ip_bans').all().map((r) => [r.ip, r.until]));
  }
  for (const k of [ip, ipKey(ip)]) {
    if (!banCache.has(k)) continue;
    const until = banCache.get(k);
    if (!until || until > Date.now()) return { until };
  }
  return null;
}

function securityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; " +
    "img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
  if (isSecure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};
async function serveStatic(ctx) {
  let p = ctx.url.pathname;
  if (p === '/') p = '/index.html';
  else if (/^\/s\/[A-Za-z0-9_-]{10,64}\/?$/.test(p)) p = '/share.html';
  let full;
  try { full = path.resolve(PUBLIC, '.' + F.normRel(decodeURIComponent(p))); } catch { full = null; }
  const st = full && F.within(PUBLIC, full) ? await fsp.stat(full).catch(() => null) : null;
  if (!st || !st.isFile()) {
    ctx.res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return ctx.res.end('404 — perdido no espaço');
  }
  const ext = path.extname(full).toLowerCase();
  ctx.res.writeHead(200, {
    'Content-Type': STATIC_TYPES[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-cache',
  });
  if (ctx.req.method === 'HEAD') return ctx.res.end();
  fs.createReadStream(full).pipe(ctx.res);
}

async function handle(req, res) {
  const ctx = { req, res, ip: clientIp(req), cookies: parseCookies(req.headers.cookie) };
  securityHeaders(req, res);
  try {
    ctx.url = new URL(req.url, 'http://localhost');
    const ban = ipBan(ctx.ip);
    if (ban) {
      const left = ban.until && Math.ceil((ban.until - Date.now()) / 60_000);
      const msg = 'O teu IP foi bloqueado pelo administrador.' + (left ? ` Tenta de novo daqui a ${left > 90 ? `${Math.ceil(left / 60)} horas` : `${left} min`}.` : '');
      if (ctx.url.pathname.startsWith('/api/')) throw new HttpError(403, msg, 'IP_BANNED');
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(msg);
    }
    if (!limiter.hit('req:' + ctx.ip, 1200, 60_000)) throw new HttpError(429, 'Demasiados pedidos. Abranda um pouco.');
    const p = ctx.url.pathname;
    if (!p.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Método não permitido');
      return await serveStatic(ctx);
    }
    // Cross-site write protection (on top of SameSite=Strict + CSRF token).
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        let host;
        try { host = new URL(origin).host; } catch { host = null; }
        if (host !== req.headers.host) throw new HttpError(403, 'Origem não permitida', 'ORIGIN');
      }
    }
    loadSession(ctx);
    if (ctx.session) keepSessionAlive(ctx);
    trackRequest(ctx);
    if (!p.startsWith('/api/admin/update')) updater.track(req, res);
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(p);
      if (!m) continue;
      ctx.params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      return await r.handler(ctx);
    }
    throw new HttpError(404, 'Rota desconhecida');
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof HttpError) return json(res, e.status, { error: e.message, code: e.code });
    if (e && (e.code === 'ENOENT')) return json(res, 404, { error: 'Não encontrado' });
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) return json(res, 403, { error: 'O servidor não tem permissão no disco para isso' });
    if (e && e.code === 'ENOTEMPTY') return json(res, 409, { error: 'A pasta não está vazia' });
    console.error('[erro]', e);
    json(res, 500, { error: 'Erro interno do servidor' });
  }
}

/* ---------------------------------------------- health + env-seeded settings */
route('GET', '/api/health', async (ctx) => {
  db.prepare('SELECT 1').get();
  json(ctx.res, 200, { ok: true, name: 'ShareNOUVA', version: VERSION });
});

// Environment variables provide *initial* values; anything changed later in the UI wins.
const ENV_SETTINGS = {
  SN_INSTANCE_NAME: 'instanceName', SN_MIN_PASSWORD_LENGTH: 'minPasswordLength', SN_LOCKOUT_THRESHOLD: 'lockoutThreshold',
  SN_LOCKOUT_MINUTES: 'lockoutMinutes', SN_IP_RATE_LIMIT: 'ipRateLimitPerMin', SN_SESSION_HOURS: 'sessionHours',
  SN_IDLE_MINUTES: 'idleMinutes', SN_MAX_UPLOAD_MB: 'maxUploadMB', SN_AUDIT_RETENTION_DAYS: 'auditRetentionDays',
  SN_REQUIRE_2FA_ADMINS: 'require2faForAdmins', SN_ALLOW_PUBLIC_SHARES: 'allowPublicShares',
};
for (const [env, key] of Object.entries(ENV_SETTINGS)) {
  const raw = process.env[env];
  if (raw === undefined || raw === '') continue;
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key)) continue;
  const parsed = typeof DEFAULT_SETTINGS[key] === 'boolean' ? /^(1|true|yes|sim|on)$/i.test(raw)
    : typeof DEFAULT_SETTINGS[key] === 'number' ? parseInt(raw, 10) : raw;
  const v = SETTING_RULES[key](parsed);
  if (v === null) { console.warn(`  ! ${env}=${raw} ignorado (valor inválido)`); continue; }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(v));
}
settingsCache = null;

/* ------------------------------------------------------------ maintenance */
function housekeeping() {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM audit WHERE ts < ?').run(now - S().auditRetentionDays * 86400_000);
  db.prepare('DELETE FROM ip_bans WHERE until IS NOT NULL AND until < ?').run(now);
  db.prepare('DELETE FROM shares WHERE expires_at IS NOT NULL AND expires_at < ?').run(now - 30 * 86400_000);
  db.prepare('DELETE FROM login_fails WHERE ts < ? AND (locked_until IS NULL OR locked_until < ?)').run(now - 86400_000, now);
  banCache = null;
  expirePartials().catch((e) => console.error('[envios]', e.message));
  trash.expire(S().trashDays);
  backup.daily();
}
housekeeping();
setInterval(housekeeping, 10 * 60_000).unref();

const server = TLS_CERT && TLS_KEY
  ? https.createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, handle)
  : http.createServer(handle);
server.requestTimeout = 0; // big uploads
server.headersTimeout = 60_000;
server.listen(PORT, HOST, () => {
  const proto = TLS_CERT ? 'https' : 'http';
  console.log(`\n  ✦ ShareNOUVA em órbita → ${proto}://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`    ficheiros: ${ROOT}`);
  console.log(`    dados:     ${DATA}\n`);
  process.send?.('ready');
});

// Graceful stop for docker stop / systemctl stop / Ctrl+C.
let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  server.close(() => { try { db.close(); } catch { /* */ } process.exit(code); });
  server.closeAllConnections?.();
  setTimeout(() => process.exit(code), 8000).unref();
}
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { console.log(`\n  ✦ ${sig} — a aterrar com suavidade…`); shutdown(0); });
}
