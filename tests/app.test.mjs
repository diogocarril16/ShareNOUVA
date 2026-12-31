import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, startApp, totp } from './helper.mjs';

let a, admin;
const PW = 'uma-frase-bem-comprida-7';
const perms = { download: true, upload: true, create: true, rename: true, delete: true };
before(async () => { a = await startApp(); admin = a.client(); await admin.login('admin', a.password); });
after(() => a.close());
async function user(name, extra = {}) {
  const r = await admin.req('POST', '/api/admin/users', { username: name, password: PW, scope: '/' + name, perms, mustChangePassword: false, ...extra });
  assert.equal(r.status, 200, r.text);
  return r.body.user;
}

test('falhar a palavra-passe tranca só esse IP', async () => {
  const bad = a.client('10.9.9.9');
  for (let i = 0; i < 5; i++) assert.equal((await bad.login('admin', 'errada')).status, 401);
  assert.equal((await bad.login('admin', a.password)).status, 423);
  assert.equal((await a.client('10.1.1.1').login('admin', a.password)).status, 200);
});

test('ataque de muitos IPs: os desconhecidos esperam, os habituais entram', async () => {
  const u = await user('alvo');
  assert.equal((await a.client('10.5.5.5').login('alvo', PW)).status, 200);
  for (let i = 0; i < 25; i++) await a.client(`10.8.0.${i}`).login('alvo', 'errada');
  assert.equal((await a.client('10.8.1.1').login('alvo', PW)).status, 423);
  assert.equal((await a.client('10.5.5.5').login('alvo', PW)).status, 200);
  await admin.req('POST', `/api/admin/users/${u.id}/unlock`, {});
  assert.equal((await a.client('10.8.1.1').login('alvo', PW)).status, 200);
});

test('IPv6: mudar de endereço na mesma rede não foge ao bloqueio', async () => {
  await user('seis');
  for (let i = 1; i <= 5; i++) await a.client(`2001:db8:1:2::${i}`).login('seis', 'errada');
  assert.equal((await a.client('2001:db8:1:2:aaaa::1').login('seis', PW)).status, 423);
  assert.equal((await a.client('2001:db8:1:3::1').login('seis', PW)).status, 200);
});

test('reciclagem: eliminar, esconder, restaurar e esvaziar', async () => {
  await user('rita'); await user('nuno');
  const c = a.client('10.2.0.1'), other = a.client('10.2.0.2');
  await c.login('rita', PW); await other.login('nuno', PW);
  const dir = path.join(a.files, 'rita');
  fs.mkdirSync(path.join(dir, 'fotos/verao'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fotos/verao/a.txt'), 'original');
  assert.equal((await c.req('POST', '/api/delete', { paths: ['/fotos/verao/a.txt'] })).status, 200);
  assert.equal((await c.req('POST', '/api/delete', { paths: ['/fotos'] })).status, 200);
  assert.ok(!fs.existsSync(path.join(dir, 'fotos')));
  // nunca aparece nem é acessível
  assert.deepEqual((await admin.req('GET', '/api/files?path=/')).body.items.filter((i) => i.name.startsWith('.sharenouva')), []);
  for (const p of ['/.sharenouva-lixo', '/.SHARENOUVA-lixo', '/rita/../.sharenouva-lixo']) assert.notEqual((await admin.req('GET', '/api/files?path=' + encodeURIComponent(p))).status, 200);
  assert.ok(!(await admin.req('GET', '/api/zip?path=/&path=/rita')).text.includes('sharenouva-lixo'));
  assert.notEqual((await admin.req('POST', '/api/mkdir', { dir: '/', name: '.sharenouva-x' })).status, 200);

  const items = (await c.req('GET', '/api/trash')).body.items;
  assert.deepEqual(items.map((i) => i.path), ['/fotos', '/fotos/verao/a.txt']);
  assert.equal((await other.req('GET', '/api/trash')).body.items.length, 0);
  assert.equal((await other.req('POST', '/api/trash/restore', { ids: [items[0].id] })).status, 404);
  assert.equal((await other.req('POST', '/api/trash/purge', { ids: [items[0].id] })).status, 404);
  // a pasta original já não existe: é criada de novo; com o nome ocupado, não substitui
  assert.equal((await c.req('POST', '/api/trash/restore', { ids: [items[1].id] })).status, 200);
  assert.equal(fs.readFileSync(path.join(dir, 'fotos/verao/a.txt'), 'utf8'), 'original');
  assert.equal((await c.req('POST', '/api/trash/restore', { ids: [items[0].id] })).status, 200);
  assert.ok(fs.existsSync(path.join(dir, 'fotos (restaurado)/verao')));
  // substituir por upload guarda a versão antiga
  const up = await c.req('PUT', '/api/upload?dir=/fotos/verao&name=a.txt&overwrite=1', new TextEncoder().encode('novo'));
  assert.equal(up.status, 200, up.text);
  const old = (await c.req('GET', '/api/trash')).body.items;
  assert.equal(old.length, 1);
  await c.req('POST', '/api/trash/restore', { ids: [old[0].id] });
  assert.equal(fs.readFileSync(path.join(dir, 'fotos/verao/a (restaurado).txt'), 'utf8'), 'original');
  assert.equal(fs.readFileSync(path.join(dir, 'fotos/verao/a.txt'), 'utf8'), 'novo');
  await c.req('POST', '/api/delete', { paths: ['/fotos'] });
  assert.equal((await c.req('POST', '/api/trash/purge', { all: true })).status, 200);
  assert.deepEqual(fs.readdirSync(path.join(a.files, '.sharenouva-lixo')), []);
});

test('2FA: códigos de recuperação servem uma vez', async () => {
  const u = await user('zeca', { totpManaged: true });
  const { secret } = (await admin.req('POST', `/api/admin/users/${u.id}/2fa/setup`, {})).body;
  assert.match((await admin.req('POST', `/api/admin/users/${u.id}/2fa/enable`, { code: totp(secret, -300) })).body.error, /atrasado/);
  const on = await admin.req('POST', `/api/admin/users/${u.id}/2fa/enable`, { code: totp(secret) });
  assert.equal(on.body.recoveryCodes.length, 10);
  const code = on.body.recoveryCodes[0], c = a.client('10.3.0.1');
  assert.equal((await c.login('zeca', PW)).body.totpRequired, true);
  assert.equal((await c.login('zeca', PW, 'AAAAA-AAAAA')).status, 401);
  assert.equal((await c.login('zeca', PW, code.toLowerCase().replace('-', ' '))).status, 200);
  assert.equal((await c.login('zeca', PW, code)).status, 401);
  assert.equal((await c.login('zeca', PW, totp(secret, 30))).status, 200);
  assert.ok(!a.sql('SELECT hash FROM recovery_codes').some((r) => on.body.recoveryCodes.includes(r.hash)));
});

test('consola: repor a palavra-passe e a 2FA', async () => {
  await user('perdida');
  const cli = (...x) => execFileSync(process.execPath, [path.join(ROOT, 'cli.js'), ...x], { env: a.env, encoding: 'utf8' });
  assert.match(cli('contas'), /perdida/);
  const c = a.client('10.4.0.1');
  await c.login('perdida', PW);
  const pw = /: (\S+)/.exec(cli('repor-palavra-passe', 'perdida'))[1];
  assert.equal((await c.req('GET', '/api/me')).status, 401);
  assert.equal((await c.login('perdida', PW)).status, 401);
  assert.equal((await c.login('perdida', pw)).status, 200);
  assert.match(cli('repor-2fa', 'zeca'), /desligada/);
  assert.equal(a.sql("SELECT totp_enabled AS t FROM users WHERE username = 'zeca'")[0].t, 0);
  assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'cli.js'), 'repor-2fa', 'ninguem'], { env: a.env, stdio: 'ignore' }));
});

test('cópias: automática ao arrancar, a pedido e utilizável; a reciclagem expira', async () => {
  assert.equal((await admin.req('GET', '/api/admin/backup')).body.count, 1);
  assert.equal((await a.client('10.3.0.9').req('POST', '/api/admin/backup', {})).status, 401);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await admin.req('POST', '/api/admin/backup', {})).body.count, 2);
  const dir = path.join(a.data, 'backups');
  const last = fs.readdirSync(dir).filter((n) => n.endsWith('.db')).sort().at(-1);
  const db = new DatabaseSync(path.join(dir, last), { readOnly: true });
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 3);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
  assert.ok(fs.existsSync(path.join(dir, 'secret.key')));

  fs.writeFileSync(path.join(a.files, 'velho.txt'), 'x'); fs.writeFileSync(path.join(a.files, 'recente.txt'), 'x');
  await admin.req('POST', '/api/delete', { paths: ['/velho.txt', '/recente.txt'] });
  a.sql("UPDATE trash SET deleted_at = ? WHERE path = '/velho.txt'", Date.now() - 31 * 86400_000);
  await a.stop(); await a.start();
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(a.sql('SELECT path FROM trash').map((r) => r.path), ['/recente.txt']);
  assert.equal(fs.readdirSync(path.join(a.files, '.sharenouva-lixo')).length, 1);
});

test('só os administradores podem ver, procurar ou instalar atualizações', async () => {
  await user('normal');
  const c = a.client('10.7.0.1'), anon = a.client('10.7.0.2');
  await c.login('normal', PW);
  for (const [m, url] of [['GET', '/api/admin/update'], ['POST', '/api/admin/update/check'], ['POST', '/api/admin/update/install']]) {
    const body = m === 'POST' ? {} : undefined;
    assert.equal((await c.req(m, url, body)).status, 403, url);
    assert.equal((await anon.req(m, url, body)).status, 401, url);
  }
  assert.equal((await admin.req('GET', '/api/admin/update')).status, 200);
});

test('terminar sessões: só o admin, corta a transferência e pode bloquear o IP durante um tempo', async () => {
  await user('ana', { perms: { download: true } }); await user('rui');
  const fd = fs.openSync(path.join(a.files, 'ana', 'grande.bin'), 'w'); fs.ftruncateSync(fd, 400 * 1024 * 1024); fs.closeSync(fd);
  const ana = a.client('10.8.0.1'), rui = a.client('10.8.0.1'), fora = a.client('10.8.0.2');
  await ana.login('ana', PW); await rui.login('rui', PW); await fora.login('rui', PW);
  const list = async () => (await admin.req('GET', '/api/admin/sessions')).body.sessions;
  const sid = async (u, ip) => (await list()).find((s) => s.username === u && s.ip === ip)?.id;

  // Uma conta normal não termina sessões, nem as próprias.
  const own = await sid('rui', '10.8.0.2');
  assert.equal((await rui.req('POST', `/api/admin/sessions/${own}/end`, {})).status, 403);
  assert.equal((await rui.req('DELETE', `/api/me/sessions/${own}`)).status, 404);
  assert.equal((await fora.req('GET', '/api/me')).status, 200);

  // Só terminar: a transferência a meio é cortada, mas a pessoa pode voltar a entrar.
  const cut = new Promise((ok, fail) => {
    const r = http.get(a.base + '/api/download?path=/grande.bin', { headers: { cookie: ana.cookie, 'x-forwarded-for': '10.8.0.1' } }, (res) => {
      res.once('data', () => { res.pause(); ok({ res, closed: new Promise((d) => { res.once('close', () => d(res.complete)); res.on('error', () => {}); }) }); });
    });
    r.on('error', fail);
  });
  const dl = await cut;
  assert.equal((await list()).find((s) => s.username === 'ana').transfers, 1);
  assert.equal((await admin.req('POST', `/api/admin/sessions/${await sid('ana', '10.8.0.1')}/end`, {})).status, 200);
  dl.res.resume();
  assert.equal(await dl.closed, false);
  assert.equal((await ana.req('GET', '/api/me')).status, 401);
  assert.equal((await ana.login('ana', PW)).status, 200);

  // Com bloqueio: ninguém entra a partir desse IP, seja qual for a conta; dos outros IPs entra-se na mesma.
  const end = (id, minutes) => admin.req('POST', `/api/admin/sessions/${id}/end`, { minutes });
  assert.equal((await end(await sid('ana', '10.8.0.1'), -5)).status, 400);
  assert.equal((await end(await sid('ana', '10.8.0.1'), 60)).body.ended, 2);
  assert.match((await ana.login('ana', PW)).body.error, /bloqueado/);
  assert.equal((await rui.login('rui', PW)).body.code, 'IP_BANNED');
  assert.equal((await rui.req('GET', '/')).status, 403);
  assert.equal((await fora.req('GET', '/api/me')).status, 200);
  assert.equal((await a.client('10.8.0.3').login('ana', PW)).status, 200);
  const ban = (await admin.req('GET', '/api/admin/bans')).body.bans.find((b) => b.ip === '10.8.0.1');
  assert.ok(Math.abs(ban.until - Date.now() - 3600_000) < 60_000);
  await admin.req('DELETE', '/api/admin/bans/10.8.0.1');
  assert.equal((await rui.login('rui', PW)).status, 200);

  // Acaba sozinho.
  assert.equal((await end(await sid('rui', '10.8.0.1'), 1)).status, 200);
  assert.equal((await rui.login('rui', PW)).status, 403);
  a.sql("UPDATE ip_bans SET until = ? WHERE ip = '10.8.0.1'", Date.now() - 1);
  await admin.req('DELETE', '/api/admin/bans/0.0.0.0');   // obriga a reler a lista
  assert.equal((await rui.login('rui', PW)).status, 200);

  // IPv6: bloqueia a rede /64, senão bastava mudar de endereço.
  const v6 = a.client('2001:db8:1:2::5'); await v6.login('ana', PW);
  assert.equal((await end(await sid('ana', '2001:db8:1:2::5'), 15)).status, 200);
  assert.equal((await a.client('2001:db8:1:2::99').login('ana', PW)).status, 403);
  assert.equal((await admin.req('DELETE', '/api/admin/bans/' + encodeURIComponent('2001:db8:1:2::/64'))).status, 200);
  assert.equal((await a.client('2001:db8:1:2::99').login('ana', PW)).status, 200);
  assert.match((await a.client('::1').login('ana', PW)).body.ok ? 'ok' : 'erro', /ok/);

  // O admin não se tranca a si próprio.
  const mine = (await list()).find((s) => s.current);
  assert.equal((await end(mine.id, 0)).status, 400);
  await a.client(mine.ip).login('ana', PW);
  assert.match((await end(await sid('ana', mine.ip), 60)).body.error, /mesmo IP/);
  assert.equal((await admin.req('GET', '/api/me')).status, 200);
});
