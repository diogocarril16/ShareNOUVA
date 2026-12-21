'use strict';
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { HttpError } = require('./util');

// Blocos de 1 MiB nas leituras/escritas: muito menos idas ao disco e ao socket do que os 64 KiB por omissão.
const IO_CHUNK = 1 << 20;

const IS_WIN = process.platform === 'win32';
const INVALID_CHARS = /[<>:"|?*\x00-\x1f\\/]/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const TMP_SUFFIX = '.snupload';
const HIDDEN_PREFIX = '.sharenouva-';   // reciclagem e cópias: nunca aparecem nem são acessíveis
const isHidden = (n) => n.endsWith(TMP_SUFFIX) || n.toLowerCase().startsWith(HIDDEN_PREFIX);

function validName(n) {
  return typeof n === 'string' && n.length > 0 && n.length <= 255 && n !== '.' && n !== '..' &&
    !INVALID_CHARS.test(n) && !RESERVED.test(n) && !/[. ]$/.test(n) && !isHidden(n);
}

/** Normalise a user supplied relative path to "/a/b". Rejects any ".." segment outright. */
function normRel(p) {
  const parts = [];
  for (const seg of String(p ?? '/').replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' || seg.includes('\0')) throw new HttpError(400, 'Caminho inválido');
    if (seg.toLowerCase().startsWith(HIDDEN_PREFIX)) throw new HttpError(404, 'Não encontrado');
    parts.push(seg);
  }
  return '/' + parts.join('/');
}

function joinRel(a, b) {
  return normRel(a.replace(/\/$/, '') + '/' + b);
}

function within(root, full) {
  if (IS_WIN) { root = root.toLowerCase(); full = full.toLowerCase(); }
  if (full === root) return true;
  return full.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

/**
 * Resolve a relative path inside a root directory, guarding against traversal and
 * symlinks that point outside of the root.
 */
async function resolveIn(root, rel, { mustExist = true } = {}) {
  const r = normRel(rel);
  const full = path.resolve(root, '.' + r);
  if (!within(root, full)) throw new HttpError(403, 'Acesso negado');
  const realRoot = await fsp.realpath(root);
  let real;
  try {
    real = await fsp.realpath(full);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (mustExist) throw new HttpError(404, 'Não encontrado');
    let parent;
    try { parent = await fsp.realpath(path.dirname(full)); } catch { throw new HttpError(404, 'Pasta de destino não encontrada'); }
    real = path.join(parent, path.basename(full));
  }
  if (!within(realRoot, real)) throw new HttpError(403, 'Acesso negado');
  return { rel: r, full };
}

const CATS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'ico'],
  video: ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'ogv', 'avi'],
  audio: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'],
  pdf: ['pdf'],
  text: ['txt', 'md', 'json', 'js', 'mjs', 'ts', 'css', 'html', 'htm', 'xml', 'yml', 'yaml', 'ini', 'log', 'csv', 'py',
    'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'sh', 'ps1', 'bat', 'sql', 'toml', 'conf', 'cfg', 'php', 'rb', 'jsx',
    'tsx', 'vue', 'env', 'gitignore', 'dockerfile', 'srt'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
  doc: ['doc', 'docx', 'odt', 'rtf'],
  sheet: ['xls', 'xlsx', 'ods'],
  slides: ['ppt', 'pptx', 'odp'],
};
const EXT2CAT = {};
for (const [c, list] of Object.entries(CATS)) for (const e of list) EXT2CAT[e] = c;

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm',
  m4v: 'video/mp4', mov: 'video/quicktime', ogv: 'video/ogg', mkv: 'video/x-matroska', mp3: 'audio/mpeg',
  wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/opus',
  pdf: 'application/pdf', zip: 'application/zip',
};
// Types the browser may render inline. Everything else (and HTML/SVG) is forced to download or sandboxed.
const INLINE_OK = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico', 'svg', 'mp4', 'webm', 'm4v', 'mov',
  'ogv', 'mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'pdf']);

function extOf(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : name.toLowerCase();
}
function category(name, isDir) {
  if (isDir) return 'folder';
  return EXT2CAT[extOf(name)] || 'file';
}

async function list(full) {
  const entries = await fsp.readdir(full, { withFileTypes: true });
  const items = [];
  await Promise.all(entries.map(async (d) => {
    if (isHidden(d.name)) return;
    try {
      const st = await fsp.stat(path.join(full, d.name));
      const isDir = st.isDirectory();
      items.push({ name: d.name, isDir, size: isDir ? null : st.size, mtime: st.mtimeMs, type: category(d.name, isDir) });
    } catch { /* broken link or permission: skip */ }
  }));
  return items;
}

function contentDisposition(kind, name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Stream a file with HTTP Range support. Returns true if this was a "full" download (for counters). */
async function sendFile(req, res, full, { inline = false, name } = {}) {
  const st = await fsp.stat(full);
  if (!st.isFile()) throw new HttpError(400, 'Não é um ficheiro');
  name = name || path.basename(full);
  const ext = extOf(name);
  const canInline = inline && INLINE_OK.has(ext);
  const type = canInline ? (MIME[ext] || 'application/octet-stream') : 'application/octet-stream';
  const headers = {
    'Content-Type': type,
    'Content-Disposition': contentDisposition(canInline ? 'inline' : 'attachment', name),
    'Accept-Ranges': 'bytes',
    'Last-Modified': st.mtime.toUTCString(),
    'Cache-Control': 'private, no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  // Sandbox anything rendered directly from user content (blocks script in SVG etc.). PDF viewers dislike sandbox.
  headers['Content-Security-Policy'] = ext === 'pdf' ? "default-src 'none'; object-src 'self'; plugin-types application/pdf"
    : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";
  let start = 0, end = st.size - 1, status = 200;
  const range = req.headers.range;
  if (range && st.size > 0) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end(), false;
    }
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], st.size - 1); }
    else { start = Math.max(0, st.size - +m[2]); }
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end(), false;
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = st.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || st.size === 0) { res.end(); return start === 0; }
  await new Promise((resolve, reject) => {
    const rs = fs.createReadStream(full, { start, end, highWaterMark: IO_CHUNK });
    rs.on('error', reject);
    res.on('close', () => { rs.destroy(); resolve(); });
    rs.on('end', resolve);
    rs.pipe(res);
  });
  return start === 0;
}

/* ---------- streaming ZIP (store, UTF-8 names, data descriptors, ZIP64) ----------
   Sem limite de tamanho: entradas >= 4 GB e arquivos com offsets >= 4 GB usam ZIP64
   (suportado pelo Explorador do Windows, macOS, 7-Zip, unzip 6+, etc.). */
const U32_MAX = 0xffffffff;
async function collectZipEntries(sources, limits = { maxFiles: 500000 }) {
  // sources: [{ full, name }]
  const entries = [];
  async function walk(full, zipName) {
    const st = await fsp.stat(full);
    if (st.isDirectory()) {
      entries.push({ full, name: zipName + '/', dir: true, mtime: st.mtime });
      for (const d of await fsp.readdir(full)) {
        if (isHidden(d)) continue;
        await walk(path.join(full, d), zipName + '/' + d);
      }
    } else if (st.isFile()) {
      entries.push({ full, name: zipName, dir: false, mtime: st.mtime, size: st.size });
    }
    if (entries.length > limits.maxFiles) throw new HttpError(413, `Demasiados ficheiros para um ZIP (máx. ${limits.maxFiles.toLocaleString('pt-PT')})`);
  }
  for (const s of sources) await walk(s.full, s.name);
  return entries;
}

function dosDateTime(d) {
  const time = ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xffff;
  const date = (((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  return { time, date };
}

// CRC já calculados (caminho+tamanho+data) — ao retomar um ZIP não é preciso reler o que já foi enviado.
const crcCache = new Map();
const crcKey = (e) => `${e.full}\0${e.size}\0${e.mtime.getTime()}`;
function rememberCrc(e, crc) {
  if (crcCache.size > 200000) crcCache.clear();
  crcCache.set(crcKey(e), crc);
}

/** Lê o ficheiro (exatamente e.size bytes; se encolheu, completa com zeros) e chama onChunk(buf, offsetNoFicheiro). */
async function readExact(e, onChunk) {
  let crc = 0, done = 0;
  if (e.size > 0) {
    try {
      for await (const chunk of fs.createReadStream(e.full, { start: 0, end: e.size - 1, highWaterMark: IO_CHUNK })) {
        crc = zlib.crc32(chunk, crc);
        if (await onChunk(chunk, done) === false) return null;
        done += chunk.length;
      }
    } catch { /* ficheiro desapareceu a meio: completa com zeros para manter o tamanho anunciado */ }
    while (done < e.size) {
      const pad = Buffer.alloc(Math.min(IO_CHUNK, e.size - done));
      crc = zlib.crc32(pad, crc);
      if (await onChunk(pad, done) === false) return null;
      done += pad.length;
    }
  }
  return crc >>> 0;
}

/** Planeia o ZIP inteiro: a lista de segmentos e o tamanho total são conhecidos antes de enviar um byte. */
function planZip(entries) {
  const segs = [];
  let pos = 0;
  const add = (seg) => { seg.at = pos; pos += seg.len; segs.push(seg); };
  const central = [];
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const { time, date } = dosDateTime(e.mtime);
    const size = e.dir ? 0 : e.size;
    const big = size >= U32_MAX;
    const c = { e, nameBuf, time, date, size, big, crc: e.dir ? 0 : null, localOffset: pos };
    add({ len: 30 + nameBuf.length + (big ? 20 : 0), make: () => {
      const lh = Buffer.alloc(30 + nameBuf.length + (big ? 20 : 0));
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(big ? 45 : 20, 4); lh.writeUInt16LE(0x0808, 6); lh.writeUInt16LE(0, 8);
      lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
      lh.writeUInt32LE(0, 14); lh.writeUInt32LE(big ? U32_MAX : 0, 18); lh.writeUInt32LE(big ? U32_MAX : 0, 22);
      lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(big ? 20 : 0, 28);
      nameBuf.copy(lh, 30);
      if (big) { lh.writeUInt16LE(0x0001, 30 + nameBuf.length); lh.writeUInt16LE(16, 32 + nameBuf.length); }
      return lh;
    } });
    if (size > 0) add({ len: size, file: c });
    add({ len: big ? 24 : 16, make: () => {
      const dd = Buffer.alloc(big ? 24 : 16);
      dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(c.crc, 4);
      if (big) { dd.writeBigUInt64LE(BigInt(size), 8); dd.writeBigUInt64LE(BigInt(size), 16); }
      else { dd.writeUInt32LE(size, 8); dd.writeUInt32LE(size, 12); }
      return dd;
    } });
    central.push(c);
  }
  const cdStart = pos;
  for (const c of central) {
    const bigSize = c.size >= U32_MAX, bigOff = c.localOffset >= U32_MAX;
    const extra = [];
    if (bigSize) extra.push(c.size, c.size);
    if (bigOff) extra.push(c.localOffset);
    const exLen = extra.length ? 4 + extra.length * 8 : 0;
    add({ len: 46 + c.nameBuf.length + exLen, make: () => {
      const ver = extra.length ? 45 : 20;
      const ch = Buffer.alloc(46 + c.nameBuf.length + exLen);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | ver, 4); ch.writeUInt16LE(ver, 6); ch.writeUInt16LE(0x0808, 8);
      ch.writeUInt16LE(0, 10); ch.writeUInt16LE(c.time, 12); ch.writeUInt16LE(c.date, 14);
      ch.writeUInt32LE(c.crc, 16);
      ch.writeUInt32LE(bigSize ? U32_MAX : c.size, 20); ch.writeUInt32LE(bigSize ? U32_MAX : c.size, 24);
      ch.writeUInt16LE(c.nameBuf.length, 28); ch.writeUInt16LE(exLen, 30);
      // atributos externos: permissões Unix (755 pastas / 644 ficheiros) + bit de pasta do MS-DOS
      ch.writeUInt32LE((((c.e.dir ? 0o40755 : 0o100644) << 16) | (c.e.dir ? 0x10 : 0)) >>> 0, 38);
      ch.writeUInt32LE(bigOff ? U32_MAX : c.localOffset, 42);
      c.nameBuf.copy(ch, 46);
      if (exLen) {
        const o = 46 + c.nameBuf.length;
        ch.writeUInt16LE(0x0001, o); ch.writeUInt16LE(extra.length * 8, o + 2);
        extra.forEach((v, i) => ch.writeBigUInt64LE(BigInt(v), o + 4 + i * 8));
      }
      return ch;
    } });
  }
  const cdSize = pos - cdStart;
  const n = central.length;
  const need64 = n >= 0xffff || cdStart >= U32_MAX || cdSize >= U32_MAX;
  if (need64) {
    const z64Start = pos;
    add({ len: 76, make: () => {
      const b = Buffer.alloc(76);
      b.writeUInt32LE(0x06064b50, 0); b.writeBigUInt64LE(44n, 4); b.writeUInt16LE((3 << 8) | 45, 12); b.writeUInt16LE(45, 14);
      b.writeBigUInt64LE(BigInt(n), 24); b.writeBigUInt64LE(BigInt(n), 32);
      b.writeBigUInt64LE(BigInt(cdSize), 40); b.writeBigUInt64LE(BigInt(cdStart), 48);
      b.writeUInt32LE(0x07064b50, 56); b.writeBigUInt64LE(BigInt(z64Start), 64); b.writeUInt32LE(1, 72);
      return b;
    } });
  }
  add({ len: 22, make: () => {
    const b = Buffer.alloc(22);
    b.writeUInt32LE(0x06054b50, 0);
    b.writeUInt16LE(need64 ? 0xffff : n, 8); b.writeUInt16LE(need64 ? 0xffff : n, 10);
    b.writeUInt32LE(need64 ? U32_MAX : cdSize, 12); b.writeUInt32LE(need64 ? U32_MAX : cdStart, 16);
    return b;
  } });
  return { segs, total: pos };
}

/** ZIP em streaming com tamanho conhecido (barra de progresso) e suporte a Range (retomar transferências). */
async function streamZip(req, res, entries, zipName) {
  const { segs, total } = planZip(entries);
  const etag = '"z' + crypto.createHash('sha256')
    .update(JSON.stringify(entries.map((e) => [e.name, e.dir ? -1 : e.size, e.mtime.getTime()]))).digest('base64url').slice(0, 32) + '"';
  const headers = {
    'Content-Type': 'application/zip',
    'Content-Disposition': contentDisposition('attachment', zipName),
    'Accept-Ranges': 'bytes',
    'ETag': etag,
    'Cache-Control': 'private, no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  let start = 0, end = total - 1, status = 200;
  const range = req.headers.range;
  const ifRange = req.headers['if-range'];
  if (range && (!ifRange || ifRange === etag)) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], total - 1); }
      else start = Math.max(0, total - +m[2]);
    }
    if (!m || (!m[1] && !m[2]) || start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}`, ETag: etag });
      return res.end(), false;
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') { res.end(); return start === 0; }

  let aborted = false;
  res.on('close', () => { aborted = true; });
  const write = (buf) => new Promise((resolve) => { if (res.write(buf)) resolve(); else res.once('drain', resolve); });
  // envia a parte de [segAt, segAt+buf.length) que cai dentro de [start, end]
  const emit = async (buf, segAt) => {
    const a = Math.max(start, segAt), b = Math.min(end + 1, segAt + buf.length);
    if (a < b) await write(a === segAt && b === segAt + buf.length ? buf : buf.subarray(a - segAt, b - segAt));
  };

  for (const seg of segs) {
    if (aborted) return false;
    const segEnd = seg.at + seg.len; // exclusivo
    if (seg.file) {
      const c = seg.file;
      if (segEnd <= start) {
        // já enviado numa tentativa anterior: só precisamos do CRC
        const cached = crcCache.get(crcKey(c.e));
        c.crc = cached ?? await readExact(c.e, () => !aborted);
        if (c.crc == null) return false;
        rememberCrc(c.e, c.crc);
        continue;
      }
      if (seg.at > end) {
        const cached = crcCache.get(crcKey(c.e));
        if (cached != null) { c.crc = cached; continue; }
      }
      c.crc = await readExact(c.e, async (chunk, off) => {
        if (aborted) return false;
        const at = seg.at + off;
        if (at + chunk.length > start && at <= end) await emit(chunk, at);
        return true;
      });
      if (c.crc == null) return false;
      rememberCrc(c.e, c.crc);
    } else {
      if (seg.at > end) break;
      if (segEnd <= start) continue;
      await emit(seg.make(), seg.at);
    }
    if (segEnd > end) break;
  }
  res.end();
  return start === 0;
}
async function search(root, startFull, query, { maxResults = 200, maxVisited = 20000 } = {}) {
  const q = query.toLowerCase();
  const results = [];
  const queue = [startFull];
  let visited = 0;
  while (queue.length && results.length < maxResults && visited < maxVisited) {
    const dir = queue.shift();
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const d of entries) {
      visited++;
      if (d.isSymbolicLink() || isHidden(d.name)) continue;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) queue.push(full);
      if (d.name.toLowerCase().includes(q)) {
        let st; try { st = await fsp.stat(full); } catch { continue; }
        const rel = '/' + path.relative(root, full).split(path.sep).join('/');
        results.push({ name: d.name, path: rel, isDir: d.isDirectory(), size: d.isDirectory() ? null : st.size, mtime: st.mtimeMs, type: category(d.name, d.isDirectory()) });
        if (results.length >= maxResults) break;
      }
    }
  }
  return results;
}

module.exports = {
  IO_CHUNK,
  validName, normRel, joinRel, within, resolveIn, list, sendFile, collectZipEntries, streamZip, search,
  category, extOf, TMP_SUFFIX, HIDDEN_PREFIX, isHidden,
};
