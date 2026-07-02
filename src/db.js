'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { COLLECTIONS } = require('./collections');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const q = (id) => '"' + String(id).replace(/"/g, '""') + '"';
function sqlType(t) { return t === 'int' ? 'INTEGER' : t === 'num' ? 'REAL' : 'TEXT'; }

/* ---- schema ---- */
function init() {
  db.exec(`CREATE TABLE IF NOT EXISTS firms (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT, created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, mobile TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'staff', firm_id TEXT, created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS kv (
    firm_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (firm_id, key)
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS audit (
    id TEXT PRIMARY KEY, ts TEXT, firm_id TEXT, actor TEXT, action TEXT, entity TEXT, entity_id TEXT
  );`);
  for (const [name, cols] of Object.entries(COLLECTIONS)) {
    const defs = Object.entries(cols).map(([c, t]) => `${q(c)} ${sqlType(t)}`).join(', ');
    db.exec(`CREATE TABLE IF NOT EXISTS ${q(name)} (
      id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, ${defs}, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );`);
    db.exec(`CREATE INDEX IF NOT EXISTS ${q('idx_' + name + '_firm')} ON ${q(name)}(${q('firm_id')});`);
    if (cols.date) db.exec(`CREATE INDEX IF NOT EXISTS ${q('idx_' + name + '_date')} ON ${q(name)}(${q('firm_id')}, ${q('date')});`);
  }
}

/* ---- coercion ---- */
function coerce(type, v) {
  if (type === 'num') { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
  if (type === 'int') { if (v === '' || v === null || v === undefined) return null; const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; }
  return v === null || v === undefined ? '' : String(v);
}

/* ---- firm-scoped CRUD ---- */
function listAll(firmId, name) { return db.prepare(`SELECT * FROM ${q(name)} WHERE firm_id = ?`).all(firmId); }
function getOne(firmId, name, id) { return db.prepare(`SELECT * FROM ${q(name)} WHERE firm_id = ? AND id = ?`).get(firmId, id) || null; }
function insert(firmId, name, rec) {
  const cols = COLLECTIONS[name];
  const id = (rec.id && String(rec.id)) || crypto.randomUUID();
  const now = new Date().toISOString();
  const keys = Object.keys(cols);
  const colNames = ['id', 'firm_id', ...keys, 'created_at', 'updated_at'];
  const values = [id, firmId, ...keys.map((k) => coerce(cols[k], rec[k])), now, now];
  db.prepare(`INSERT INTO ${q(name)} (${colNames.map(q).join(', ')}) VALUES (${colNames.map(() => '?').join(', ')})`).run(...values);
  return getOne(firmId, name, id);
}
function update(firmId, name, id, rec) {
  const cols = COLLECTIONS[name];
  const now = new Date().toISOString();
  const keys = Object.keys(cols);
  const sets = [...keys.map((k) => `${q(k)} = ?`), `${q('updated_at')} = ?`].join(', ');
  const values = [...keys.map((k) => coerce(cols[k], rec[k])), now, firmId, id];
  const r = db.prepare(`UPDATE ${q(name)} SET ${sets} WHERE firm_id = ? AND id = ?`).run(...values);
  return r.changes === 0 ? null : getOne(firmId, name, id);
}
function remove(firmId, name, id) { return db.prepare(`DELETE FROM ${q(name)} WHERE firm_id = ? AND id = ?`).run(firmId, id).changes > 0; }
function clearCollection(firmId, name) { db.prepare(`DELETE FROM ${q(name)} WHERE firm_id = ?`).run(firmId); }

/* ---- kv singletons (per firm) ---- */
function kvGet(firmId, key, fallback) {
  const row = db.prepare('SELECT value FROM kv WHERE firm_id = ? AND key = ?').get(firmId, key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
function kvSet(firmId, key, value) {
  db.prepare('INSERT INTO kv (firm_id, key, value) VALUES (?,?,?) ON CONFLICT(firm_id, key) DO UPDATE SET value = excluded.value')
    .run(firmId, key, JSON.stringify(value));
  return value;
}

/* ---- audit ---- */
function audit(firmId, actor, action, entity, entityId) {
  db.prepare('INSERT INTO audit (id, ts, firm_id, actor, action, entity, entity_id) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), new Date().toISOString(), firmId || '', actor || '', action, entity, entityId || '');
}

/* ---- firms ---- */
function listFirms() { return db.prepare('SELECT * FROM firms ORDER BY created_at').all(); }
function getFirm(id) { return db.prepare('SELECT * FROM firms WHERE id = ?').get(id) || null; }
function createFirm(name, code) { const id = crypto.randomUUID(); db.prepare('INSERT INTO firms (id, name, code, created_at) VALUES (?,?,?,?)').run(id, name, code || '', new Date().toISOString()); return { id, name, code: code || '' }; }

/* ---- users ---- */
function userByMobile(mobile) { return db.prepare('SELECT * FROM users WHERE mobile = ?').get(mobile) || null; }
function usersOfFirm(firmId) { return db.prepare('SELECT id, mobile, name, role, firm_id, created_at FROM users WHERE firm_id = ? ORDER BY created_at').all(firmId); }
function userCount() { return db.prepare('SELECT COUNT(*) c FROM users').get().c; }
function createUser(mobile, name, hash, role, firmId) {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO users (id, mobile, name, password_hash, role, firm_id, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, mobile, name || '', hash, role || 'staff', firmId || null, new Date().toISOString());
  return { id, mobile, name: name || '', role: role || 'staff', firm_id: firmId };
}
function deleteUser(firmId, id) { return db.prepare('DELETE FROM users WHERE firm_id = ? AND id = ? AND role != ?').run(firmId, id, 'owner').changes > 0; }

function transaction(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }

module.exports = {
  db, init, listAll, getOne, insert, update, remove, clearCollection,
  kvGet, kvSet, audit, transaction,
  listFirms, getFirm, createFirm,
  userByMobile, usersOfFirm, userCount, createUser, deleteUser,
};
