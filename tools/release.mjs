/*
 * Cria e assina o pacote de atualização. Corre no PC de quem publica (a chave nunca vai para o GitHub).
 *   node tools/release.mjs keygen            cria a chave (Windows: protegida pela conta do utilizador, DPAPI)
 *   node tools/release.mjs export <ficheiro> cópia da chave protegida por palavra-passe (para uma pen)
 *   node tools/release.mjs import <ficheiro> repõe a chave a partir dessa cópia, noutro PC
 *   node tools/release.mjs build [pasta]     cria sharenouva-update.bin e .sig (por defeito em ./dist)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const KEY = process.env.SN_SIGNING_KEY || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'ShareNOUVA-signing', 'release.key');
const PUB = path.join(ROOT, 'lib', 'update-key.pem');

// O segredo passa pelo stdin, nunca pela linha de comandos.
const dpapi = (fn, input) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${fn}($b,$null,'CurrentUser'))`],
{ input: input.toString('base64'), encoding: 'utf8' }).trim();

function loadKey() {
  const stored = fs.readFileSync(KEY, 'utf8').trim();
  return Buffer.from(WIN ? dpapi('Unprotect', Buffer.from(stored, 'base64')) : stored, 'base64');
}
const asKey = (der) => crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
const publicOf = (key) => crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
const KDF = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

/** Lê uma linha sem a mostrar no ecrã. Sem terminal, lê do stdin. */
let piped;
async function askSecret(label) {
  if (!process.stdin.isTTY) { piped ??= fs.readFileSync(0, 'utf8').split(/\r?\n/); return piped.shift() || ''; }
  process.stdout.write(label);
  process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdin.resume();
  let out = '';
  try {
    for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') return out;
        if (c === '\u0003') process.exit(130);
        out = c === '\b' || c === '\u007f' ? out.slice(0, -1) : out + c;
      }
    }
  } finally { process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); }
  return out;
}

const cmd = process.argv[2];
if (cmd === 'keygen') {
  if (fs.existsSync(KEY)) throw new Error(`Já existe uma chave em ${KEY}`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const der = privateKey.export({ type: 'pkcs8', format: 'der' });
  fs.mkdirSync(path.dirname(KEY), { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY, WIN ? dpapi('Protect', der) : der.toString('base64'), { mode: 0o600 });
  fs.writeFileSync(PUB, publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`Chave privada: ${KEY}\nChave pública: ${PUB}`);
} else if (cmd === 'build') {
  const B = createRequire(import.meta.url)('../lib/bundle.js');
  const key = asKey(loadKey());
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const files = {};
  const add = (rel) => {
    const full = path.join(ROOT, rel);
    if (fs.statSync(full).isDirectory()) return fs.readdirSync(full).sort().forEach((n) => add(`${rel}/${n}`));
    files[rel] = fs.readFileSync(full).toString('base64');
  };
  ['server.js', 'package.json', 'lib', 'public'].forEach(add);
  const bin = zlib.gzipSync(JSON.stringify({ version: pkg.version, minNode: '22.13.0', files }), { level: 9 });
  const sig = crypto.sign(null, Buffer.concat([B.PREFIX, bin]), key).toString('base64');
  B.openBundle(bin, sig);   // confere com a chave pública que vai na app
  const out = path.resolve(process.argv[3] || path.join(ROOT, 'dist'));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'sharenouva-update.bin'), bin);
  fs.writeFileSync(path.join(out, 'sharenouva-update.sig'), sig);
  console.log(`v${pkg.version}: ${Object.keys(files).length} ficheiros, ${(bin.length / 1024).toFixed(0)} KB → ${out}`);
} else if (cmd === 'export' && process.argv[3]) {
  const der = loadKey();
  const pw = await askSecret('Palavra-passe para a cópia (mínimo 12 caracteres): ');
  if (pw.length < 12) throw new Error('A palavra-passe precisa de pelo menos 12 caracteres');
  if (await askSecret('Repete a palavra-passe: ') !== pw) throw new Error('As palavras-passe não são iguais');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(pw, salt, 32, KDF), iv);
  const data = Buffer.concat([c.update(der), c.final()]);
  const b64 = (b) => b.toString('base64');
  fs.writeFileSync(process.argv[3], JSON.stringify({ sharenouvaKey: 1, salt: b64(salt), iv: b64(iv), tag: b64(c.getAuthTag()), data: b64(data) }), { flag: 'wx', mode: 0o600 });
  console.log(`Cópia guardada em ${path.resolve(process.argv[3])}. Sem a palavra-passe não serve para nada: guarda-a noutro sítio.`);
} else if (cmd === 'import' && process.argv[3]) {
  if (fs.existsSync(KEY)) throw new Error(`Já existe uma chave em ${KEY}`);
  const f = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')), un = (k) => Buffer.from(f[k], 'base64');
  const pw = await askSecret('Palavra-passe da cópia: ');
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(pw, un('salt'), 32, KDF), un('iv'));
  d.setAuthTag(un('tag'));
  let der;
  try { der = Buffer.concat([d.update(un('data')), d.final()]); } catch { throw new Error('Palavra-passe errada ou ficheiro estragado'); }
  if (!publicOf(asKey(der)).equals(crypto.createPublicKey(fs.readFileSync(PUB)).export({ type: 'spki', format: 'der' }))) throw new Error('Esta chave não é a deste projeto');
  fs.mkdirSync(path.dirname(KEY), { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY, WIN ? dpapi('Protect', der) : der.toString('base64'), { mode: 0o600 });
  console.log(`Chave reposta em ${KEY}`);
} else {
  console.log('Uso: node tools/release.mjs keygen | export <ficheiro> | import <ficheiro> | build [pasta]');
  process.exitCode = 1;
}
