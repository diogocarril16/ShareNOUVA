'use strict';
/* Cópias da base de dados (contas, permissões, definições, auditoria) e da chave que a decifra. */
const fs = require('node:fs');
const path = require('node:path');

const KEEP = 14;
const RE = /^sharenouva-\d{4}-\d{2}-\d{2}_\d{6}\.db$/;

function createBackup({ db, dataDir, dir = process.env.SN_BACKUP_DIR || path.join(dataDir, 'backups') }) {
  dir = path.resolve(dir);
  let error = null;
  const files = () => { try { return fs.readdirSync(dir).filter((n) => RE.test(n)).sort(); } catch { return []; } };

  function status() {
    const all = files();
    let last = null;
    if (all.length) { try { last = fs.statSync(path.join(dir, all.at(-1))).mtimeMs; } catch { /* */ } }
    return { dir, count: all.length, last, error, external: !!process.env.SN_BACKUP_DIR };
  }

  function run() {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '');
      const dst = path.join(dir, `sharenouva-${stamp}.db`);
      const tmp = path.join(dir, '.copia.tmp');
      fs.rmSync(tmp, { force: true });
      db.prepare('VACUUM INTO ?').run(tmp);
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, dst);
      fs.copyFileSync(path.join(dataDir, 'secret.key'), path.join(dir, 'secret.key'));
      fs.chmodSync(path.join(dir, 'secret.key'), 0o600);
      for (const n of files().slice(0, -KEEP)) fs.rmSync(path.join(dir, n), { force: true });
      error = null;
      return dst;
    } catch (e) {
      error = e.message;
      console.error('[cópia de segurança]', e.message);
      return null;
    }
  }
  const daily = () => { const { last } = status(); if (!last || Date.now() - last > 24 * 3600_000) run(); };
  return { status, run, daily };
}

module.exports = { createBackup, KEEP };
