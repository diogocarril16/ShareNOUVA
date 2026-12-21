import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ROOT, startApp, until, wait } from './helper.mjs';

test('atualização: assinatura, espera pelos downloads e volta atrás', { timeout: 90000 }, async () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sharenouva-upd-')), app = path.join(T, 'app');
  for (const f of ['server.js', 'launcher.js', 'package.json', 'lib', 'public', 'tools']) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true });
  const env = { ...process.env, SN_SIGNING_KEY: path.join(T, 'k') };
  const tool = (...x) => execFileSync(process.execPath, [path.join(app, 'tools/release.mjs'), ...x], { env, stdio: 'ignore' });
  tool('keygen');
  const pkgFile = path.join(app, 'package.json'), pkg = JSON.parse(fs.readFileSync(pkgFile)), src = fs.readFileSync(path.join(app, 'server.js'));
  const make = (v, broken) => {
    fs.writeFileSync(pkgFile, JSON.stringify({ ...pkg, version: v }));
    if (broken) fs.writeFileSync(path.join(app, 'server.js'), 'throw new Error("avariada")');
    tool('build', path.join(T, v));
    fs.writeFileSync(path.join(app, 'server.js'), src); fs.writeFileSync(pkgFile, JSON.stringify(pkg));
  };
  make('90.0.0'); make('91.0.0', true); make('92.0.0');
  let cur = '90.0.0', tamper = false;
  const gh = http.createServer((q, r) => {
    const u = `http://127.0.0.1:${gh.address().port}`;
    if (q.url === '/latest') return r.end(JSON.stringify({ tag_name: 'v' + cur, body: '', assets: ['bin', 'sig'].map((x) => ({ name: 'sharenouva-update.' + x, size: 1, browser_download_url: `${u}/f.${x}` })) }));
    const b = Buffer.from(fs.readFileSync(path.join(T, cur, 'sharenouva-update.' + q.url.split('.').pop())));
    if (tamper && q.url.endsWith('bin')) b[200] ^= 1;
    r.end(b);
  });
  await new Promise((r) => gh.listen(0, '127.0.0.1', r));
  const a = await startApp({ app, env: { SN_UPDATE_URL: `http://127.0.0.1:${gh.address().port}/latest` } });
  try {
    const c = a.client(); await c.login('admin', a.password);
    const state = async () => (await c.req('GET', '/api/admin/update')).body;
    const install = () => c.req('POST', '/api/admin/update/install', {});
    tamper = true; await install();
    assert.match((await until(async () => { const s = await state(); return s.phase === 'idle' && s.error ? s : null; })).error, /Assinatura inválida/);
    tamper = false;

    fs.writeFileSync(path.join(a.files, 'big.bin'), Buffer.alloc(40e6, 7));
    let finished = 0;
    const bytes = new Promise((res, rej) => http.get(a.base + '/api/download?path=/big.bin', { headers: { cookie: c.cookie } }, (r) => {
      let n = 0;
      r.on('data', (d) => { n += d.length; r.pause(); setTimeout(() => r.resume(), 8); });
      r.on('end', () => { finished = Date.now(); res(n); }); r.on('error', rej);
    }));
    await wait(200); await install();
    await until(async () => (await state()).phase === 'waiting');
    await until(async () => (await state()).current === '90.0.0', 40000);
    assert.equal(await bytes, 40e6);
    assert.ok(finished && finished < Date.now());

    cur = '91.0.0'; await install();
    await until(async () => (await state()).failed.includes('91.0.0'), 30000);
    assert.equal((await state()).current, '90.0.0');
    cur = '92.0.0'; await install();
    await until(async () => (await state()).current === '92.0.0', 30000);
  } finally { await a.close(); gh.close(); fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});
