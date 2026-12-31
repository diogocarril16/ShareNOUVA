'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const DEFAULT_SETTINGS = {
  instanceName: 'ShareNOUVA',
  minPasswordLength: 10,
  lockoutThreshold: 5,
  lockoutMinutes: 15,
  ipRateLimitPerMin: 20,
  sessionHours: 12,
  idleMinutes: 120,
  maxUploadMB: 4096,
  auditRetentionDays: 90,
  require2faForAdmins: false,
  allowPublicShares: true,
  checkUpdates: true,
  trashDays: 30,
  diskAlertPct: 90,
};

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'sharenouva.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      scope TEXT NOT NULL DEFAULT '/',
      perms TEXT NOT NULL DEFAULT '{}',
      blocked INTEGER NOT NULL DEFAULT 0,
      blocked_reason TEXT,
      blocked_until INTEGER,
      must_change_pw INTEGER NOT NULL DEFAULT 0,
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      created_at INTEGER NOT NULL,
      last_login INTEGER,
      last_ip TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      csrf TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      ip TEXT,
      ua TEXT
    );
    CREATE TABLE IF NOT EXISTS shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      is_dir INTEGER NOT NULL,
      password_hash TEXT,
      expires_at INTEGER,
      max_downloads INTEGER,
      downloads INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      user_id INTEGER,
      username TEXT,
      action TEXT NOT NULL,
      target TEXT,
      ip TEXT,
      detail TEXT
    );
    CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
    CREATE INDEX IF NOT EXISTS audit_action ON audit(action);
    CREATE TABLE IF NOT EXISTS ip_bans (
      ip TEXT PRIMARY KEY,
      reason TEXT,
      until INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_fails (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip TEXT NOT NULL,
      n INTEGER NOT NULL DEFAULT 0,
      ts INTEGER NOT NULL,
      locked_until INTEGER,
      PRIMARY KEY (user_id, ip)
    );
    CREATE TABLE IF NOT EXISTS recovery_codes (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      hash TEXT NOT NULL,
      PRIMARY KEY (user_id, hash)
    );
    CREATE TABLE IF NOT EXISTS trash (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT,
      path TEXT NOT NULL,
      store TEXT NOT NULL,
      is_dir INTEGER NOT NULL,
      size INTEGER,
      deleted_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS uploads (
      tmp TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      size INTEGER NOT NULL,
      received INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // Migrações de colunas novas (bases de dados já existentes)
  const cols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!cols.has('require_2fa')) db.exec('ALTER TABLE users ADD COLUMN require_2fa INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('lock_2fa')) db.exec('ALTER TABLE users ADD COLUMN lock_2fa INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('lock_pw')) db.exec('ALTER TABLE users ADD COLUMN lock_pw INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('quota_mb')) db.exec('ALTER TABLE users ADD COLUMN quota_mb INTEGER NOT NULL DEFAULT 0');
  return db;
}

module.exports = { open, DEFAULT_SETTINGS };
