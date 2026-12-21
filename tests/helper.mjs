// Arranca uma instância descartável do ShareNOUVA numa pasta temporária.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

export async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* tenta outra vez */ }
    if (Date.now() > end) throw new Error('tempo esgotado');
    await wait(100);
  }
}

export async function startApp({ app = ROOT, env = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sharenouva-teste-'));
  const data = path.join(tmp, 'data'), files = path.join(tmp, 'files');
  fs.mkdirSync(files, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const password = crypto.randomBytes(12).toString('hex') + 'A!';
  const fullEnv = { ...process.env, SN_DATA: data, SN_ROOT: files, SN_PORT: String(port), SN_HOST: '127.0.0.1', SN_ADMIN_PASSWORD: password, SN_TRUST_PROXY: '1', ...env };
  let child, log = '';
  const start = async () => {
    child = spawn(process.execPath, [path.join(app, 'launcher.js')], { env: fullEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
    await until(async () => (await fetch(base + '/api/health')).ok);
  };
  // No Windows não há SIGTERM a sério: termina também o processo filho.
  const stop = async () => {
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); else child.kill('SIGTERM');
    await gone; await wait(200);
  };
  await start();
  await until(() => sql('SELECT id FROM users').length);   // a conta admin é criada logo a seguir ao arranque
  const client = (ip = '10.1.1.1') => {
    let cookie = '', csrf = '';
    const c = {
      get cookie() { return cookie; },
      async req(method, url, body, headers = {}) {
        const raw = body instanceof Uint8Array;
        const r = await fetch(base + url, { method, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, cookie, 'x-csrf-token': csrf, ...headers } });
        for (const s of r.headers.getSetCookie()) cookie = s.split(';')[0];
        const t = await r.text();
        let json = null; try { json = JSON.parse(t); } catch { /* não é JSON */ }
        return { status: r.status, body: json, text: t };
      },
      async login(username, pw, totp) {
        const r = await c.req('POST', '/api/auth/login', { username, password: pw, totp });
        if (r.status === 200 && !r.body.totpRequired) csrf = (await c.req('GET', '/api/me')).body.csrf;
        return r;
      },
    };
    return c;
  };
  function sql(q, ...a) { const db = new DatabaseSync(path.join(data, 'sharenouva.db')); db.exec('PRAGMA busy_timeout=5000'); try { return /^\s*select/i.test(q) ? db.prepare(q).all(...a) : db.prepare(q).run(...a); } finally { db.close(); } }
  return { tmp, data, files, base, password, env: fullEnv, client, sql, start, stop, log: () => log, async close() { await stop(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } };
}

/** Gerador TOTP independente do código da app. */
export function totp(secret, offset = 0) {
  let bits = '';
  for (const x of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(x).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)));
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(Math.floor((Date.now() / 1000 + offset) / 30)));
  const d = crypto.createHmac('sha1', key).update(b).digest(), o = d[19] & 15;
  return String((d.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
