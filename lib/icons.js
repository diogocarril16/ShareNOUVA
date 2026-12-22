'use strict';
/*
 * Ícone de uma pasta de jogo/programa: encontra o .exe principal e tira de lá o ícone.
 * O .exe só é lido (nunca executado) e aos bocados, por isso o tamanho dele não interessa.
 */
const fsp = require('node:fs').promises;
const path = require('node:path');
const F = require('./files');

const SKIP_EXE = /^(unins|uninstall|unitycrashhandler|crash|vc_?redist|vcredist|dxwebsetup|dxsetup|directx|dotnet|ndp\d|oalinst|quicksfv|ue4prereq|ueprereq|easyanticheat|start_protected|notification_helper|cefprocess|subprocess|7z|winrar)|(crashhandler|crashreport|crashpad|redist|helper|cleanup)/i;
const INSTALLER = /^(setup|install|instalar|autorun)/i;
const INNER = /^(binaries|bin|win64|win32|x64|x86|game|client|app)$/i;
const MAX_ICON = 2 * 1024 * 1024;
const TTL = 10 * 60_000;

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const similar = (a, b) => { a = norm(a); b = norm(b); return a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a)); };

/** Só desce para pastas que claramente são o próprio jogo, para uma pasta com vários jogos não ficar com o ícone de um deles. */
async function findExe(dir, title = path.basename(dir), depth = 0) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return null; }
  const exes = [];
  for (const d of entries) {
    if (!d.isFile() || !/\.exe$/i.test(d.name) || SKIP_EXE.test(d.name)) continue;
    const st = await fsp.stat(path.join(dir, d.name)).catch(() => null);
    if (st) exes.push({ full: path.join(dir, d.name), size: st.size, score: (similar(d.name.slice(0, -4), title) ? 2 : 0) - (INSTALLER.test(d.name) ? 1 : 0) });
    if (exes.length >= 50) break;
  }
  exes.sort((a, b) => b.score - a.score || b.size - a.size);
  if (exes.length) return exes.map((e) => e.full);
  if (depth >= 4) return null;
  const subs = entries.filter((d) => d.isDirectory() && !F.isHidden(d.name) && (similar(d.name, title) || (INNER.test(d.name) && depth > 0)))
    .sort((a, b) => similar(b.name, title) - similar(a.name, title));
  for (const d of subs.slice(0, 5)) {
    const r = await findExe(path.join(dir, d.name), title, depth + 1);
    if (r) return r;
  }
  return null;
}

/** Devolve um .ico só com a maior imagem do primeiro grupo de ícones do executável, ou null. */
async function exeIcon(full) {
  const fh = await fsp.open(full, 'r');
  try {
    const { size } = await fh.stat();
    const read = async (pos, len) => {
      if (pos < 0 || len < 0 || pos + len > size) throw new Error('fora do ficheiro');
      const b = Buffer.alloc(len);
      const { bytesRead } = await fh.read(b, 0, len, pos);
      if (bytesRead !== len) throw new Error('leitura incompleta');
      return b;
    };
    const dos = await read(0, 64);
    if (dos.toString('latin1', 0, 2) !== 'MZ') return null;
    const peAt = dos.readUInt32LE(60);
    const pe = await read(peAt, 24);
    if (pe.readUInt32LE(0) !== 0x4550) return null;
    const nSections = Math.min(pe.readUInt16LE(6), 96), optLen = pe.readUInt16LE(20);
    const opt = await read(peAt + 24, optLen);
    const dirs = opt.readUInt16LE(0) === 0x20b ? 112 : 96;
    const rsrcRva = opt.readUInt32LE(dirs + 16);
    if (!rsrcRva) return null;
    const table = await read(peAt + 24 + optLen, nSections * 40);
    const offsetOf = (rva) => {
      for (let i = 0; i < nSections; i++) {
        const va = table.readUInt32LE(i * 40 + 12), raw = table.readUInt32LE(i * 40 + 16), at = table.readUInt32LE(i * 40 + 20);
        if (rva >= va && rva < va + raw) return at + rva - va;
      }
      throw new Error('endereço inválido');
    };
    const base = offsetOf(rsrcRva);
    const children = async (rel) => {
      const head = await read(base + rel, 16);
      const n = Math.min(head.readUInt16LE(12) + head.readUInt16LE(14), 4096);
      const b = await read(base + rel + 16, n * 8);
      return Array.from({ length: n }, (_, i) => ({ id: b.readUInt32LE(i * 8), to: b.readUInt32LE(i * 8 + 4) }));
    };
    const SUB = 0x80000000;
    const types = await children(0);
    const dirOf = (id) => { const t = types.find((x) => x.id === id); return t && t.to >= SUB ? t.to - SUB : null; };
    const iconDir = dirOf(3), groupDir = dirOf(14);
    if (iconDir == null || groupDir == null) return null;
    const data = async (entry) => {
      let to = entry.to;
      for (let i = 0; to >= SUB; i++) {
        const c = i < 3 ? await children(to - SUB) : [];
        if (!c.length) throw new Error('recurso inválido');
        to = c[0].to;
      }
      const d = await read(base + to, 16), len = d.readUInt32LE(4);
      if (len > MAX_ICON) throw new Error('ícone demasiado grande');
      return read(offsetOf(d.readUInt32LE(0)), len);
    };
    const groups = await children(groupDir);
    if (!groups.length) return null;
    const g = await data(groups[0]);
    const best = Array.from({ length: Math.min(g.readUInt16LE(4), Math.floor((g.length - 6) / 14)) }, (_, i) => {
      const e = g.subarray(6 + i * 14, 20 + i * 14);
      return { head: e.subarray(0, 8), w: e[0] || 256, bits: e.readUInt16LE(6), id: e.readUInt16LE(12) };
    }).sort((a, b) => b.w - a.w || b.bits - a.bits)[0];
    const entry = best && (await children(iconDir)).find((x) => x.id === best.id);
    if (!entry) return null;
    const img = await data(entry);
    const out = Buffer.alloc(22);
    out.writeUInt16LE(1, 2); out.writeUInt16LE(1, 4);
    best.head.copy(out, 6);
    out.writeUInt32LE(img.length, 14); out.writeUInt32LE(22, 18);
    return Buffer.concat([out, img]);
  } catch { return null; } finally { await fh.close(); }   // executável invulgar ou estragado: fica o ícone normal
}

const cache = new Map();
async function iconFor(full) {
  const st = await fsp.stat(full);
  const key = `${full}|${st.mtimeMs}|${st.isDirectory() ? '' : st.size}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.icon;
  const icon = (async () => {
    const list = st.isDirectory() ? await findExe(full) : /\.exe$/i.test(full) ? [full] : null;
    for (const f of (list || []).slice(0, 3)) { const i = await exeIcon(f).catch(() => null); if (i) return i; }
    return null;
  })();
  cache.delete(key);
  cache.set(key, { at: Date.now(), icon });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return icon;
}

module.exports = { iconFor, exeIcon, findExe };
