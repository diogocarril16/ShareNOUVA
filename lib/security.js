'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { safeEqual } = require('./util');

const scrypt = promisify(crypto.scrypt);
const N = 32768, R = 8, P = 1, KEYLEN = 64;
const MAXMEM = 128 * 1024 * 1024;

let serverKey = null;

function init(dataDir) {
  const keyFile = path.join(dataDir, 'secret.key');
  if (!fs.existsSync(keyFile)) {
    fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
  }
  serverKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64');
  if (serverKey.length !== 32) throw new Error('secret.key inválida');
}

/* ---------- passwords (scrypt) ---------- */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw).normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(pw, stored) {
  try {
    const [alg, n, r, p, saltB64, keyB64] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(keyB64, 'base64');
    const key = await scrypt(String(pw).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
      N: +n, r: +r, p: +p, maxmem: MAXMEM,
    });
    return crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// A real hash so that "unknown user" takes the same time as "wrong password".
let dummyHash = null;
async function dummyVerify(pw) {
  if (!dummyHash) dummyHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
  await verifyPassword(pw, dummyHash);
}

const COMMON = new Set(['password', 'password1', '123456', '12345678', '123456789', '1234567890', 'qwerty', 'qwertyuiop',
  'abc123', 'letmein', 'admin', 'admin123', 'welcome', 'iloveyou', 'passw0rd', 'password123', 'benfica', 'sporting',
  'portugal', 'qwerty123', '11111111', '00000000', 'sharenouva', 'supernova']);

function checkPasswordPolicy(pw, username, minLen) {
  if (typeof pw !== 'string') return 'Palavra-passe inválida';
  if (pw.length < minLen) return `A palavra-passe precisa de pelo menos ${minLen} caracteres`;
  if (pw.length > 256) return 'Palavra-passe demasiado longa';
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) return 'A palavra-passe não pode conter o nome de utilizador';
  if (COMMON.has(pw.toLowerCase())) return 'Essa palavra-passe é demasiado comum';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length;
  if (classes < 2 && pw.length < 16) return 'Mistura letras, números ou símbolos (ou usa uma frase com 16+ caracteres)';
  return null;
}

function randomPassword(len = 16) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_!';
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[bytes[i] % alphabet.length];
  return s;
}

/* ---------- symmetric encryption for secrets at rest ---------- */
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', serverKey, iv);
  const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}
function decrypt(blob) {
  const [v, iv, tag, ct] = String(blob).split(':');
  if (v !== 'v1') throw new Error('formato desconhecido');
  const d = crypto.createDecipheriv('aes-256-gcm', serverKey, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}
function hmac(data) {
  return crypto.createHmac('sha256', serverKey).update(data).digest('base64url');
}

/* ---------- TOTP (RFC 6238) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  s = String(s).replace(/[\s=]/g, '').toUpperCase();
  let bits = 0, val = 0;
  const out = [];
  for (const c of s) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(key, counter) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(b).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
const CODE_ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';   // sem 0/O nem 1/I
/** Códigos de uso único para entrar sem o telemóvel. */
function newRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const s = [...crypto.randomBytes(10)].map((b) => CODE_ABC[b % 32]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
function recoveryHash(userId, code) {
  const c = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return c.length === 10 ? hmac(`recovery:${userId}:${c}`) : null;
}
function newTotpSecret() { return b32encode(crypto.randomBytes(20)); }
/** returns the matched time-step, or null. Rejects re-use of steps <= lastStep (replay protection). */
function verifyTotp(secretB32, code, lastStep) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const key = b32decode(secretB32);
  const step = Math.floor(Date.now() / 30000);
  for (const w of [-1, 0, 1]) {
    const s = step + w;
    if (lastStep != null && s <= lastStep) continue;
    if (safeEqual(hotp(key, s), code)) return s;
  }
  return null;
}

/** Só para mensagens de erro na configuração: desvio (em segundos) do relógio de quem gerou o código, ou null. */
function totpClockSkew(secretB32, code, maxSteps = 240) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const key = b32decode(secretB32);
  const step = Math.floor(Date.now() / 30000);
  for (let w = 2; w <= maxSteps; w++) {
    if (safeEqual(hotp(key, step - w), code)) return -w * 30;
    if (safeEqual(hotp(key, step + w), code)) return w * 30;
  }
  return null;
}

module.exports = {
  init, hashPassword, verifyPassword, dummyVerify, checkPasswordPolicy, randomPassword,
  encrypt, decrypt, hmac, newTotpSecret, verifyTotp, totpClockSkew, newRecoveryCodes, recoveryHash,
};
