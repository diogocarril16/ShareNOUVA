import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startApp } from './helper.mjs';

const { exeIcon, findExe } = createRequire(import.meta.url)('../lib/icons.js');

/** Executável mínimo só com ícones: imagens de 16 e 48 px. */
function fakeExe(img48) {
  const RVA = 0x1000, RAW = 0x400, r = Buffer.alloc(0x800);
  const dir = (at, list) => { r.writeUInt16LE(list.length, at + 14); list.forEach(([id, to], i) => { r.writeUInt32LE(id, at + 16 + i * 8); r.writeUInt32LE(to >>> 0, at + 20 + i * 8); }); };
  const S = 0x80000000, img16 = Buffer.from('pequeno');
  dir(0, [[3, S + 0x40], [14, S + 0x60]]);
  dir(0x40, [[1, S + 0x80], [2, S + 0xa0]]); dir(0x60, [[1, S + 0xc0]]);
  dir(0x80, [[0, 0x100]]); dir(0xa0, [[0, 0x110]]); dir(0xc0, [[0, 0x120]]);
  const group = Buffer.alloc(34); group.writeUInt16LE(1, 2); group.writeUInt16LE(2, 4);
  [[16, img16, 1], [48, img48, 2]].forEach(([w, d, id], i) => { const o = 6 + i * 14; group[o] = w; group[o + 1] = w; group.writeUInt16LE(32, o + 6); group.writeUInt32LE(d.length, o + 8); group.writeUInt16LE(id, o + 12); });
  [[0x100, 0x200, img16], [0x110, 0x220, img48], [0x120, 0x300, group]].forEach(([e, at, d]) => { r.writeUInt32LE(RVA + at, e); r.writeUInt32LE(d.length, e + 4); d.copy(r, at); });
  const h = Buffer.alloc(RAW); h.write('MZ'); h.writeUInt32LE(0x80, 60); h.write('PE\0\0', 0x80, 'latin1');
  h.writeUInt16LE(1, 0x86); h.writeUInt16LE(240, 0x94); h.writeUInt16LE(0x20b, 0x98); h.writeUInt32LE(RVA, 0x98 + 128);
  const sec = 0x98 + 240; h.write('.rsrc', sec); h.writeUInt32LE(RVA, sec + 12); h.writeUInt32LE(r.length, sec + 16); h.writeUInt32LE(RAW, sec + 20);
  return Buffer.concat([h, r]);
}
const IMG = Buffer.from('imagem-de-48-pixeis');

test('tira a maior imagem e aguenta ficheiros estragados', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharenouva-ico-')), f = path.join(dir, 'a.exe');
  try {
    const exe = fakeExe(IMG);
    fs.writeFileSync(f, exe);
    const ico = await exeIcon(f);
    assert.equal(ico[6], 48); assert.deepEqual(ico.subarray(22), IMG); assert.equal(ico.readUInt32LE(14), IMG.length);
    for (let i = 0; i < 400; i++) {
      const b = Buffer.from(exe);
      for (let k = 0; k < 6; k++) b[crypto.randomInt(b.length)] = crypto.randomInt(256);
      fs.writeFileSync(f, i % 4 ? b : b.subarray(0, crypto.randomInt(b.length)));
      await exeIcon(f);   // null ou ícone, mas nunca um erro nem um ciclo
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('escolhe o .exe do jogo e respeita a pasta de cada utilizador', async () => {
  const a = await startApp();
  try {
    const put = (p, d = fakeExe(IMG)) => { const f = path.join(a.files, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); };
    put('Jogos/House 2/UnityCrashHandler64.exe'); put('Jogos/House 2/unins000.exe'); put('Jogos/House 2/House2.exe');
    put('Jogos/Outbound/Outbound/Outbound.exe'); put('Jogos/Repack/setup.exe'); put('Jogos/Repack/MD5/QuickSFV.EXE');
    put('Jogos/Fotos/a.txt', 'x');
    const pick = async (d) => (await findExe(path.join(a.files, d)))?.map((x) => path.basename(x)) ?? null;
    assert.deepEqual(await pick('Jogos/House 2'), ['House2.exe']);
    assert.deepEqual(await pick('Jogos/Outbound'), ['Outbound.exe']);
    assert.deepEqual(await pick('Jogos/Repack'), ['setup.exe']);
    assert.equal(await pick('Jogos'), null);   // vários jogos: fica a pasta normal
    const c = a.client(); await c.login('admin', a.password);
    assert.equal((await c.req('GET', '/api/icon?path=/Jogos/House%202')).status, 200);
    assert.equal((await c.req('GET', '/api/icon?path=/Jogos/Fotos')).status, 204);
    assert.equal((await a.client().req('GET', '/api/icon?path=/Jogos/House%202')).status, 401);
    await c.req('POST', '/api/admin/users', { username: 'rui', password: 'uma-frase-comprida-9', scope: '/rui', perms: {}, mustChangePassword: false });
    const u = a.client('10.6.0.1'); await u.login('rui', 'uma-frase-comprida-9');
    assert.equal((await u.req('GET', '/api/icon?path=/Jogos/House%202')).status, 404);
    assert.equal((await u.req('GET', '/api/icon?path=/../Jogos/House%202')).status, 400);
  } finally { await a.close(); }
});
