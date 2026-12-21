'use strict';
/*
 * Reciclagem: eliminar move para uma pasta escondida no mesmo disco (instantâneo, mesmo com pastas enormes).
 * Cada disco montado dentro da raiz tem a sua, por isso nunca é preciso copiar dados entre discos.
 */
const fsp = require('node:fs').promises;
const path = require('node:path');
const crypto = require('node:crypto');
const F = require('./files');
const { HttpError } = require('./util');

const NAME = F.HIDDEN_PREFIX + 'lixo';

function createTrash({ db, root }) {
  const relOf = (full) => '/' + path.relative(root, full).split(path.sep).join('/');

  /** Pastas possíveis, da mais alta no mesmo disco até à que contém o item. */
  async function storeFor(full) {
    const parent = path.dirname(full);
    const dev = (await fsp.stat(parent)).dev;
    const dirs = [];
    for (let d = parent; F.within(root, d); d = path.dirname(d)) {
      if ((await fsp.stat(d)).dev !== dev) break;
      dirs.unshift(d);
      if (d === root) break;
    }
    for (const d of dirs) {
      const store = path.join(d, NAME);
      try { await fsp.mkdir(store, { mode: 0o700 }); return store; } catch (e) {
        if (e.code === 'EEXIST') {
          const st = await fsp.lstat(store);
          if (st.isDirectory() && await fsp.access(store, 2).then(() => true, () => false)) return store;
        }
      }
    }
    throw new HttpError(403, 'Não consegui usar a reciclagem nesta pasta: o servidor não tem permissão para escrever');
  }

  async function put(full, user) {
    const st = await fsp.lstat(full);
    const store = await storeFor(full);
    const dst = path.join(store, crypto.randomBytes(12).toString('hex'));
    const id = db.prepare('INSERT INTO trash (user_id, username, path, store, is_dir, size, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(user.id, user.username, relOf(full), relOf(dst), st.isDirectory() ? 1 : 0, st.isDirectory() ? null : st.size, Date.now()).lastInsertRowid;
    try { await fsp.rename(full, dst); } catch (e) {
      db.prepare('DELETE FROM trash WHERE id = ?').run(id);
      if (e.code === 'EBUSY' || e.code === 'EXDEV') throw new HttpError(409, 'Esta pasta é um disco ligado ao servidor: não pode ser eliminada');
      throw e;
    }
  }

  function storePath(row) {
    const full = path.resolve(root, '.' + row.store);
    if (!F.within(root, full) || path.basename(path.dirname(full)) !== NAME) throw new Error('caminho de reciclagem inválido');
    return full;
  }

  /** Devolve o item à pasta original (criando-a, se já não existir). Nunca substitui nada. */
  async function restore(row, baseFull) {
    const src = storePath(row);
    if (!await fsp.lstat(src).catch(() => null)) {
      db.prepare('DELETE FROM trash WHERE id = ?').run(row.id);
      throw new HttpError(404, 'Este item já não está na reciclagem');
    }
    const rel = '/' + path.relative(baseFull, path.resolve(root, '.' + row.path)).split(path.sep).join('/');
    const parent = path.posix.dirname(rel);
    let cur = '/';
    for (const s of parent.split('/').filter(Boolean)) {
      cur = F.joinRel(cur, s);
      const r = await F.resolveIn(baseFull, cur, { mustExist: false });
      await fsp.mkdir(r.full).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    }
    const base = path.posix.basename(rel);
    const ext = row.is_dir ? '' : path.posix.extname(base);
    const stem = ext ? base.slice(0, -ext.length) : base;
    for (let i = 0; i < 100; i++) {
      const name = i === 0 ? base : `${stem} (restaurado${i > 1 ? ' ' + i : ''})${ext}`;
      const t = await F.resolveIn(baseFull, F.joinRel(parent, name), { mustExist: false });
      if (await fsp.lstat(t.full).catch(() => null)) continue;
      await fsp.rename(src, t.full);
      db.prepare('DELETE FROM trash WHERE id = ?').run(row.id);
      return relOf(t.full);
    }
    throw new HttpError(409, 'Já existem demasiados itens com esse nome');
  }

  async function purge(row) {
    await fsp.rm(storePath(row), { recursive: true, force: true });
    db.prepare('DELETE FROM trash WHERE id = ?').run(row.id);
  }

  async function expire(days) {
    for (const row of db.prepare('SELECT * FROM trash WHERE deleted_at < ?').all(Date.now() - days * 86400_000)) {
      await purge(row).catch((e) => console.error('[reciclagem]', e.message));
    }
  }

  return { put, restore, purge, expire };
}

module.exports = { createTrash };
