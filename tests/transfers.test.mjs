import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startApp, until } from './helper.mjs';

const PW = 'uma-frase-bem-comprida-7', MB = 1024 * 1024;
const perms = { download: true, upload: true, create: true, rename: true, delete: true };
let a, admin, ana, rui;
const clients = {};
before(async () => {
  a = await startApp(); admin = a.client(); await admin.login('admin', a.password);
  for (const [name, ip, quotaMB] of [['ana', '10.20.0.1', 0], ['rui', '10.20.0.2', 5]]) {
    assert.equal((await admin.req('POST', '/api/admin/users', { username: name, password: PW, scope: '/' + name, perms, mustChangePassword: false, quotaMB })).status, 200);
    clients[name] = a.client(ip); await clients[name].login(name, PW);
  }
  ({ ana, rui } = clients);
});
after(() => a.close());

const url = (name, size, extra = '', mtime = 111) => `/api/upload?dir=/&name=${encodeURIComponent(name)}&size=${size}&mtime=${mtime}${extra}`;
const hidden = (u) => fs.readdirSync(path.join(a.files, u)).filter((n) => n.endsWith('.snupload'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Começa um envio, manda só uma parte e deixa a ligação aberta. */
async function half(c, u, body, sent) {
  const csrf = (await c.req('GET', '/api/me')).body.csrf;
  const r = http.request(a.base + u, { method: 'PUT', headers: { cookie: c.cookie, 'x-csrf-token': csrf, 'x-forwarded-for': '10.20.0.1', 'content-length': body.length } });
  r.on('error', () => {}); r.write(body.subarray(0, sent));
  return r;
}

test('upload: continua de onde ficou quando a ligação cai, e o ficheiro fica igual', async () => {
  const data = crypto.randomBytes(12 * MB), S = data.length;
  assert.equal((await ana.req('GET', url('jogo.bin', S))).body.offset, 0);
  assert.equal((await ana.req('PUT', url('jogo.bin', S, '&offset=0'), data.subarray(0, 4 * MB))).body.offset, 4 * MB);

  const r = await half(ana, url('jogo.bin', S, `&offset=${4 * MB}`), data.subarray(4 * MB), 3 * MB);
  const live = await until(async () => (await admin.req('GET', '/api/admin/transfers')).body.transfers.find((t) => t.done === 7 * MB));
  assert.deepEqual([live.kind, live.name, live.username, live.ip, live.total], ['upload', '/jogo.bin', 'ana', '10.20.0.1', S]);
  r.destroy();

  const off = await until(async () => { const o = (await ana.req('GET', url('jogo.bin', S))).body.offset; return o > 4 * MB && o; });
  assert.ok(off <= 7 * MB);
  assert.ok(!fs.existsSync(path.join(a.files, 'ana', 'jogo.bin')));
  assert.equal((await ana.req('GET', '/api/files?path=/')).body.items.length, 0);

  // Sobrevive a um reinício do servidor.
  await a.stop(); await a.start();
  assert.equal((await ana.req('GET', url('jogo.bin', S))).body.offset, off);
  const bad = await ana.req('PUT', url('jogo.bin', S, '&offset=1'), data.subarray(1, 100));
  assert.deepEqual([bad.status, bad.body.code, bad.body.offset], [409, 'OFFSET', off]);

  assert.equal((await ana.req('PUT', url('jogo.bin', S, `&offset=${off}`), data.subarray(off))).body.complete, true);
  assert.equal(sha(fs.readFileSync(path.join(a.files, 'ana', 'jogo.bin'))), sha(data));
  assert.deepEqual(hidden('ana'), []);
  assert.equal(a.sql('SELECT tmp FROM uploads').length, 0);

  // Se a última resposta se perder, perguntar de novo diz que já está; se o ficheiro for apagado, recomeça.
  assert.equal((await ana.req('GET', url('jogo.bin', S))).body.done, true);
  await ana.req('POST', '/api/delete', { paths: ['/jogo.bin'] });
  assert.equal((await ana.req('GET', url('jogo.bin', S))).body.offset, 0);
});

test('upload: uma ligação morta não impede de continuar', async () => {
  const data = crypto.randomBytes(3 * MB);
  await half(ana, url('preso.bin', data.length, '&offset=0'), data, MB);   // fica pendurada
  await until(async () => (await ana.req('GET', url('preso.bin', data.length))).body.offset > 0);
  let r = await ana.req('PUT', url('preso.bin', data.length, `&offset=${MB}`), data.subarray(MB));
  if (r.body.code === 'OFFSET') r = await ana.req('PUT', url('preso.bin', data.length, `&offset=${r.body.offset}`), data.subarray(r.body.offset));
  assert.equal(r.body.complete, true);
  assert.equal(sha(fs.readFileSync(path.join(a.files, 'ana', 'preso.bin'))), sha(data));
});

test('upload: vazio, à antiga, substituir, cancelar e pedidos inválidos', async () => {
  assert.equal((await ana.req('PUT', url('vazio.txt', 0, '&offset=0'), new Uint8Array())).body.complete, true);
  assert.equal((await ana.req('PUT', '/api/upload?dir=/&name=antigo.txt', Buffer.from('ola'))).body.complete, true);
  assert.equal((await ana.req('PUT', url('antigo.txt', 4, '&offset=0'), Buffer.from('novo'))).body.code, 'EXISTS');
  assert.equal((await ana.req('PUT', url('antigo.txt', 4, '&offset=0&overwrite=1'), Buffer.from('novo'))).status, 200);
  assert.equal(fs.readFileSync(path.join(a.files, 'ana', 'antigo.txt'), 'utf8'), 'novo');
  assert.equal((await ana.req('PUT', url('mau.bin', 3, '&offset=0'), Buffer.from('12345'))).status, 400);
  assert.equal((await ana.req('PUT', url('../fora.bin', 3, '&offset=0'), Buffer.from('123'))).status, 400);

  assert.equal((await ana.req('PUT', url('meio.bin', 10, '&offset=0'), Buffer.from('12345'))).body.offset, 5);
  assert.equal(hidden('ana').length, 1);
  assert.equal((await ana.req('DELETE', url('meio.bin', 10))).status, 200);
  assert.deepEqual(hidden('ana'), []);

  // O que ninguém retoma é limpo ao fim de 7 dias.
  await ana.req('PUT', url('velho.bin', 10, '&offset=0'), Buffer.from('12345'));
  await ana.req('PUT', url('recente.bin', 10, '&offset=0'), Buffer.from('12345'));
  const old = a.sql('SELECT tmp FROM uploads ORDER BY rowid')[0].tmp;
  a.sql('UPDATE uploads SET updated_at = ? WHERE tmp = ?', Date.now() - 8 * 86400_000, old);
  await a.stop(); await a.start();
  await until(() => !fs.existsSync(old));
  assert.equal(hidden('ana').length, 1);
});

test('limite de espaço: conta a pasta, os envios a meio e a reciclagem', async () => {
  const put = (name, mb) => rui.req('PUT', url(name, mb * MB, '&offset=0'), Buffer.alloc(mb * MB));
  assert.equal((await put('a.bin', 3)).status, 200);
  const no = await put('b.bin', 3);
  assert.deepEqual([no.status, no.body.code], [413, 'QUOTA']);
  assert.equal((await put('b.bin', 1)).status, 200);
  assert.equal((await rui.req('POST', '/api/mkdir', { dir: '/', name: 'p' })).status, 200);
  assert.equal((await rui.req('POST', '/api/copy', { paths: ['/a.bin'], dest: '/p' })).status, 413);
  await rui.req('POST', '/api/delete', { paths: ['/a.bin'] });
  assert.equal((await put('c.bin', 3)).status, 413);
  await rui.req('POST', '/api/trash/purge', { all: true });
  assert.equal((await put('c.bin', 3)).status, 200);
  assert.deepEqual((await rui.req('GET', '/api/me/usage')).body, { quota: 5 * MB, used: 4 * MB });

  const id = (await admin.req('GET', '/api/admin/users')).body.users.find((u) => u.username === 'rui').id;
  assert.equal((await admin.req('PATCH', `/api/admin/users/${id}`, { quotaMB: -1 })).status, 400);
  assert.equal((await admin.req('PATCH', `/api/admin/users/${id}`, { quotaMB: 0 })).body.user.quotaMB, 0);
  assert.equal((await put('d.bin', 6)).status, 200);
});

test('transferências e discos: só para administradores; o download aparece com o tamanho certo', async () => {
  for (const u of ['/api/admin/transfers', '/api/admin/disks']) {
    assert.equal((await ana.req('GET', u)).status, 403);
    assert.equal((await a.client().req('GET', u)).status, 401);
  }
  const { disks } = (await admin.req('GET', '/api/admin/disks')).body;
  assert.ok(disks[0].total > disks[0].free && disks[0].pct >= 0);
  assert.equal((await admin.req('PUT', '/api/admin/settings', { diskAlertPct: 20 })).status, 400);

  const S = 300 * MB;
  const fd = fs.openSync(path.join(a.files, 'ana', 'grande.iso'), 'w'); fs.ftruncateSync(fd, S); fs.closeSync(fd);
  const get = (range) => new Promise((ok) => http.get(a.base + '/api/download?path=/grande.iso', { headers: { cookie: ana.cookie, 'x-forwarded-for': '10.20.0.1', ...(range && { range }) } }, (res) => { res.on('error', () => {}); res.once('data', () => { res.pause(); ok(res); }); }));
  const res = await get(`bytes=${200 * MB}-`);
  const t = (await admin.req('GET', '/api/admin/transfers')).body.transfers.find((x) => x.kind === 'download');
  assert.deepEqual([t.name, t.username, t.total], ['/grande.iso', 'ana', S]);
  assert.ok(t.done >= 200 * MB && t.done < S);
  res.destroy();
  await until(async () => !(await admin.req('GET', '/api/admin/transfers')).body.transfers.length);
});
