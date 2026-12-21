'use strict';
/*
 * Arranca o ShareNOUVA na versão mais recente disponível: a que vem na instalação ou uma atualização
 * assinada guardada em <dados>/update. Se uma atualização não arrancar, volta sozinho à anterior.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const B = require('./lib/bundle');

const RESTART = 75;           // o servidor sai com este código para trocar de versão
const READY_MS = 60_000;
const DATA = path.resolve(process.env.SN_DATA || path.join(__dirname, 'data'));
const DIR = path.join(DATA, 'update');
const BAD = path.join(DIR, 'bad.json');
const RUN = path.join(DIR, 'run');
const BUILTIN = require('./package.json').version;

function readBad() { try { const v = JSON.parse(fs.readFileSync(BAD, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } }

function pick() {
  const bad = new Set(readBad());
  let names = [];
  try { names = fs.readdirSync(DIR); } catch { /* sem atualizações */ }
  const versions = names.filter((n) => n.endsWith('.bin')).map((n) => n.slice(0, -4))
    .filter((v) => B.VERSION_RE.test(v) && !bad.has(v) && B.cmpVersion(v, BUILTIN) > 0)
    .sort((a, b) => B.cmpVersion(b, a));
  for (const v of versions) {
    try {
      const b = B.openBundle(fs.readFileSync(path.join(DIR, v + '.bin')), fs.readFileSync(path.join(DIR, v + '.sig'), 'utf8'));
      if (b.version !== v) throw new Error('a versão não corresponde ao ficheiro');
      if (!B.nodeOk(b.minNode)) throw new Error(`precisa do Node ${b.minNode}`);
      // Extrai sempre de novo a partir do pacote assinado.
      fs.rmSync(RUN, { recursive: true, force: true });
      for (const [f, data] of Object.entries(b.files)) {
        const dst = path.join(RUN, f);
        fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
        fs.writeFileSync(dst, Buffer.from(data, 'base64'), { mode: 0o600 });
      }
      return { version: v, dir: RUN, update: true };
    } catch (e) { console.error(`  ! atualização ${v} ignorada: ${e.message}`); }
  }
  return { version: BUILTIN, dir: __dirname, update: false };
}

let child = null, stopping = false;
function start() {
  const app = pick();
  let ready = false;
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(app.dir, 'server.js')], {
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, SN_DATA: DATA, SN_LAUNCHER: '1' },
  });
  const timer = setTimeout(() => { if (!ready && app.update) { console.error('  ! a versão nova não respondeu a tempo'); child.kill('SIGKILL'); } }, READY_MS);
  child.on('message', (m) => { if (m === 'ready') { ready = true; clearTimeout(timer); } });
  child.on('error', (e) => { console.error(e); process.exit(1); });
  child.on('exit', (code, signal) => {
    clearTimeout(timer);
    if (stopping) process.exit(code ?? 0);
    if (code === RESTART) return start();
    if (app.update && !ready) {
      console.error(`  ! a versão ${app.version} não arrancou: a voltar à anterior`);
      fs.writeFileSync(BAD, JSON.stringify([...new Set([...readBad(), app.version])]));
      return start();
    }
    process.exit(code ?? (signal ? 1 : 0));
  });
}
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    stopping = true;
    child?.kill(sig);
    setTimeout(() => process.exit(0), 9000).unref();
  });
}
start();
