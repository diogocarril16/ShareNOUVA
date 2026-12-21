'use strict';
/*
 * Comandos de emergência, para quando já não consegues entrar no painel:
 *   docker exec sharenouva node cli.js contas
 *   docker exec sharenouva node cli.js repor-palavra-passe admin
 *   docker exec sharenouva node cli.js repor-2fa admin
 *   docker exec sharenouva node cli.js copia
 */
process.removeAllListeners('warning');
process.on('warning', () => {});
const fs = require('node:fs');
const path = require('node:path');

const DATA = path.resolve(process.env.SN_DATA || path.join(__dirname, 'data'));
const [cmd, name] = process.argv.slice(2);
const fail = (m) => { console.error(m); process.exit(1); };
if (!['contas', 'repor-palavra-passe', 'repor-2fa', 'copia'].includes(cmd)) {
  fail('Uso: node cli.js contas | repor-palavra-passe <utilizador> | repor-2fa <utilizador> | copia');
}
if (!fs.existsSync(path.join(DATA, 'sharenouva.db'))) fail(`Não encontrei a base de dados em ${DATA}`);

const db = require('./lib/db').open(DATA);
const sec = require('./lib/security');
const log = (action, target) => db.prepare('INSERT INTO audit (ts, username, action, target, ip, detail) VALUES (?, ?, ?, ?, ?, ?)')
  .run(Date.now(), '(consola do servidor)', action, target, 'local', 'cli.js');

(async () => {
  if (cmd === 'contas') {
    for (const u of db.prepare('SELECT username, role, blocked, totp_enabled FROM users ORDER BY username').all()) {
      console.log(`${u.username}  ${u.role === 'admin' ? 'administrador' : 'utilizador'}${u.totp_enabled ? '  2FA' : ''}${u.blocked ? '  bloqueado' : ''}`);
    }
    return;
  }
  if (cmd === 'copia') {
    const dst = require('./lib/backup').createBackup({ db, dataDir: DATA }).run();
    if (!dst) process.exit(1);
    return console.log(`Cópia guardada em ${dst}`);
  }
  const u = name && db.prepare('SELECT * FROM users WHERE username = ?').get(name);
  if (!u) fail(name ? `Não existe a conta "${name}"` : 'Indica o utilizador');
  if (cmd === 'repor-2fa') {
    db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL WHERE id = ?').run(u.id);
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(u.id);
    log('2fa_reset', u.username);
    return console.log(`2FA desligada em ${u.username}. Volta a configurá-la no painel.`);
  }
  const pw = sec.randomPassword(16);
  db.prepare('UPDATE users SET password_hash = ?, must_change_pw = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?').run(await sec.hashPassword(pw), u.id);
  db.prepare('DELETE FROM login_fails WHERE user_id = ?').run(u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  log('password_reset_cli', u.username);
  console.log(`Palavra-passe nova de ${u.username}: ${pw}\nVais ter de a mudar ao entrar.`);
})().catch((e) => fail(e.message));
