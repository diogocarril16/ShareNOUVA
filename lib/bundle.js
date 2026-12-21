'use strict';
/*
 * Pacote de atualização: um JSON gzipado { version, minNode, files: { caminho: base64 } }
 * assinado (Ed25519) com uma chave que não está no GitHub. Sem assinatura válida, nada é instalado nem arranca.
 */
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_KEY = fs.readFileSync(path.join(__dirname, 'update-key.pem'), 'utf8');
const PREFIX = Buffer.from('sharenouva-update-v1\n');
const VERSION_RE = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const FILE_RE = /^(server\.js|package\.json|(lib|public)\/[A-Za-z0-9._/-]+)$/;
const MAX_BUNDLE = 32 * 1024 * 1024;

function cmpVersion(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Confirma a assinatura e só depois lê o conteúdo. Lança um erro se algo não bater certo. */
function openBundle(buf, sigB64) {
  const sig = Buffer.from(String(sigB64).trim(), 'base64');
  if (sig.length !== 64 || !crypto.verify(null, Buffer.concat([PREFIX, buf]), PUBLIC_KEY, sig)) {
    throw Object.assign(new Error('Assinatura inválida: esta atualização não foi instalada'), { code: 'SIGNATURE' });
  }
  const b = JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: 4 * MAX_BUNDLE }).toString('utf8'));
  if (!VERSION_RE.test(b.version) || !b.files?.['server.js'] || !b.files['package.json']) throw new Error('Pacote de atualização incompleto');
  for (const f of Object.keys(b.files)) if (!FILE_RE.test(f) || f.split('/').includes('..')) throw new Error('Pacote com caminhos inválidos');
  return b;
}

function nodeOk(min) { return !min || cmpVersion(process.versions.node, min) >= 0; }

module.exports = { PREFIX, VERSION_RE, FILE_RE, MAX_BUNDLE, cmpVersion, openBundle, nodeOk };
