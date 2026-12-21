import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startApp, until } from './helper.mjs';

test('um download em curso mantém a sessão; sem ele, expira', { timeout: 90000 }, async () => {
  const a = await startApp();
  try {
    const c = a.client(), idle = a.client('10.1.1.2');
    await c.login('admin', a.password);
    await idle.login('admin', a.password);
    fs.writeFileSync(path.join(a.files, 'big.bin'), Buffer.alloc(400e6));
    const req = http.get(a.base + '/api/download?path=/big.bin', { headers: { cookie: c.cookie } });
    const res = await new Promise((r) => req.on('response', r));
    const slow = setInterval(() => res.read(262144), 100);
    a.sql('UPDATE sessions SET last_seen = ?', Date.now() - 3 * 3600_000);
    await until(() => a.sql('SELECT last_seen FROM sessions WHERE last_seen > ?', Date.now() - 60_000).length === 1, 45000);
    clearInterval(slow); req.destroy();
    assert.equal((await c.req('GET', '/api/download?path=/big.bin', undefined, { range: 'bytes=0-9' })).status, 206);
    assert.equal((await idle.req('GET', '/api/files')).status, 401);
  } finally { await a.close(); }
});
