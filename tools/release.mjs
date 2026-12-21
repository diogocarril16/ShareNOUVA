/*
 * Cria e assina o pacote de atualização. Corre no PC de quem publica (a chave nunca vai para o GitHub).
 *   node tools/release.mjs keygen            cria a chave (Windows: protegida pela conta do utilizador, DPAPI)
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
  const stored = fs.readFileSync(KEY, 'utf8').trim();
  const der = Buffer.from(WIN ? dpapi('Unprotect', Buffer.from(stored, 'base64')) : stored, 'base64');
  const key = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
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
} else {
  console.log('Uso: node tools/release.mjs keygen | build [pasta]');
  process.exitCode = 1;
}
