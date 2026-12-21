'use strict';
/* Atualização com um clique: procura, descarrega, confere a assinatura, espera pelas transferências e reinicia. */
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const B = require('./bundle');

const API = process.env.SN_UPDATE_URL || 'https://api.github.com/repos/diogocarril16/sharenouva/releases/latest';
const STALLED_MS = 60_000;    // sem um único byte há 1 min: já não conta como transferência

function createUpdater({ version, dataDir, restart, onInstalled }) {
  const dir = path.join(dataDir, 'update');
  const supported = process.env.SN_LAUNCHER === '1' && typeof process.send === 'function';
  const st = { phase: 'idle', latest: null, notes: '', checkedAt: null, error: null, progress: 0, target: null };
  const live = new Set();
  let release = null, busy = false, force = false;

  function track(req, res) {
    const s = req.socket;
    const t = { s, n: -1, at: Date.now() };
    live.add(t);
    res.once('close', () => live.delete(t));
  }
  function activeTransfers() {
    const now = Date.now();
    let n = 0;
    for (const t of live) {
      const bytes = t.s.bytesWritten + t.s.bytesRead;
      if (bytes !== t.n) { t.n = bytes; t.at = now; }
      if (now - t.at < STALLED_MS) n++;
    }
    return n;
  }
  const readBad = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'bad.json'), 'utf8')); } catch { return []; } };

  function status() {
    const newer = !!st.latest && B.cmpVersion(st.latest, version) > 0;
    return { current: version, ...st, available: newer, supported, transfers: activeTransfers(), failed: readBad(), failedBefore: newer && readBad().includes(st.latest) };
  }

  async function get(url, max, onData) {
    const r = await fetch(url, { headers: { 'User-Agent': 'ShareNOUVA', Accept: 'application/vnd.github+json, application/octet-stream;q=0.9' }, signal: AbortSignal.timeout(300_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'O GitHub pediu para esperar. Tenta daqui a uma hora.' : `O GitHub respondeu com erro ${r.status}`);
    const parts = []; let n = 0;
    for await (const c of r.body) {
      n += c.length;
      if (n > max) throw new Error('O ficheiro é maior do que o esperado');
      parts.push(c); onData?.(n);
    }
    return Buffer.concat(parts);
  }

  async function check() {
    st.error = null;
    try {
      const raw = await get(API, 2 * 1024 * 1024);
      const r = raw && JSON.parse(raw.toString('utf8'));
      const v = r && String(r.tag_name || '').replace(/^v/, '');
      release = null; st.latest = null; st.notes = '';
      if (v && B.VERSION_RE.test(v)) {
        const asset = (n) => (r.assets || []).find((a) => a.name === n);
        release = { v, bin: asset('sharenouva-update.bin'), sig: asset('sharenouva-update.sig') };
        st.latest = v; st.notes = String(r.body || '').slice(0, 4000);
      }
      st.checkedAt = Date.now();
    } catch (e) {
      st.error = ['TypeError', 'TimeoutError'].includes(e.name) ? 'Não consegui ligar ao GitHub. Confirma se o servidor tem internet.' : e.message;
    }
  }

  async function run() {
    st.phase = 'checking'; st.progress = 0; st.target = null;
    await check();
    if (st.error) return;
    if (!release || B.cmpVersion(release.v, version) <= 0) return;
    if (!release.bin || !release.sig) throw new Error('Esta versão não traz o pacote de atualização automática');
    st.phase = 'downloading'; st.target = release.v;
    const size = release.bin.size || 1;
    const bin = await get(release.bin.browser_download_url, B.MAX_BUNDLE, (n) => { st.progress = Math.min(100, Math.round((n / size) * 100)); });
    const sig = await get(release.sig.browser_download_url, 4096);
    if (!bin || !sig) throw new Error('O pacote da atualização não foi encontrado');
    const b = B.openBundle(bin, sig.toString('utf8'));
    if (b.version !== release.v) throw new Error('A versão do pacote não corresponde à publicada');
    if (!B.nodeOk(b.minNode)) throw new Error(`Esta versão precisa do Node ${b.minNode}: atualiza a imagem do container`);

    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    await fsp.writeFile(path.join(dir, b.version + '.sig'), sig);
    await fsp.writeFile(path.join(dir, b.version + '.bin.tmp'), bin);
    await fsp.rename(path.join(dir, b.version + '.bin.tmp'), path.join(dir, b.version + '.bin'));
    await fsp.writeFile(path.join(dir, 'bad.json'), JSON.stringify(readBad().filter((v) => v !== b.version)));
    // Guarda só a nova e a que está a correr (para poder voltar atrás).
    for (const n of await fsp.readdir(dir)) {
      const m = /^(.+)\.(bin|sig)$/.exec(n);
      if (m && ![b.version, version].includes(m[1])) await fsp.rm(path.join(dir, n), { force: true });
    }
    st.phase = 'waiting';
    let quiet = 0;
    while (!force && quiet < 3) {
      quiet = activeTransfers() ? 0 : quiet + 1;
      await new Promise((r) => setTimeout(r, 1000));
    }
    onInstalled(b.version);
    st.phase = 'restarting';
    setTimeout(restart, 1500);   // dá tempo ao painel de ver este estado
  }

  function install() {
    if (busy) return;
    busy = true; force = false;
    run().catch((e) => { st.error = e.message; }).finally(() => { busy = false; if (st.phase !== 'restarting') st.phase = 'idle'; });
  }

  return { status, check, install, track, supported, isBusy: () => busy, forceNow: () => { if (st.phase === 'waiting') force = true; } };
}

module.exports = { createUpdater };
