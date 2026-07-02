'use strict';
const express = require('express');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
const config = require('./config');
const store = require('./db');
const { COLLECTIONS, KV_KEYS, MASTER } = require('./collections');
const { bootstrap, seedFirm, DEFAULT_ALERTS } = require('./seed');
const { login, requireAuth, requireRole } = require('./auth');
const reports = require('./reports');
const messaging = require('./messaging');
const scheduler = require('./scheduler');

bootstrap();

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));
const api = express.Router();

/* ---------------- public ---------------- */
app.get('/api/health', (req, res) => res.json({ ok: true, ts: new Date().toISOString() }));
app.get('/api/config', (req, res) => res.json({ appName: config.appName, waConfigured: messaging.configured() }));

api.post('/auth/login', (req, res) => {
  const { mobile, password } = req.body || {};
  if (!mobile || !password) return res.status(400).json({ error: 'Mobile number and password required' });
  const r = login(mobile, password);
  if (!r) return res.status(401).json({ error: 'Invalid mobile number or password' });
  res.json(r);
});

/* ---------------- authenticated ---------------- */
api.use(requireAuth);
const firmId = (req) => req.user.firmId;

api.get('/auth/me', (req, res) => res.json({ user: req.user }));

api.get('/state', (req, res) => {
  const f = firmId(req);
  const state = {};
  for (const name of Object.keys(COLLECTIONS)) state[name] = store.listAll(f, name);
  state.station = store.kvGet(f, 'station', {});
  state.payroll = store.kvGet(f, 'payroll', {});
  state.settings = store.kvGet(f, 'settings', {});
  state.expenseCategories = store.kvGet(f, 'expenseCategories', []);
  state.attendance = store.kvGet(f, 'attendance', {});
  state.alerts = store.kvGet(f, 'alerts', DEFAULT_ALERTS);
  const firm = store.getFirm(f);
  state.user = { ...req.user, firmName: firm ? firm.name : '' };
  state.appName = config.appName;
  state.waConfigured = messaging.configured();
  if (req.user.role === 'owner') state.firms = store.listFirms();
  res.json(state);
});

/* collection CRUD (firm-scoped) */
function checkColl(req, res) { const n = req.params.coll; if (!Object.prototype.hasOwnProperty.call(COLLECTIONS, n)) { res.status(404).json({ error: 'Unknown collection: ' + n }); return null; } return n; }
api.post('/c/:coll', (req, res) => { const n = checkColl(req, res); if (!n) return; const row = store.insert(firmId(req), n, req.body || {}); store.audit(firmId(req), req.user.mobile, 'create', n, row.id); res.status(201).json(row); });
api.put('/c/:coll/:id', (req, res) => { const n = checkColl(req, res); if (!n) return; const row = store.update(firmId(req), n, req.params.id, req.body || {}); if (!row) return res.status(404).json({ error: 'Record not found' }); store.audit(firmId(req), req.user.mobile, 'update', n, req.params.id); res.json(row); });
api.delete('/c/:coll/:id', (req, res) => { const n = checkColl(req, res); if (!n) return; if (!store.remove(firmId(req), n, req.params.id)) return res.status(404).json({ error: 'Record not found' }); store.audit(firmId(req), req.user.mobile, 'delete', n, req.params.id); res.status(204).end(); });

/* kv singletons */
api.put('/kv/:key', (req, res) => { const key = req.params.key; if (!KV_KEYS.includes(key)) return res.status(404).json({ error: 'Unknown setting: ' + key }); const value = (req.body && 'value' in req.body) ? req.body.value : req.body; store.kvSet(firmId(req), key, value); store.audit(firmId(req), req.user.mobile, 'update', 'kv:' + key, ''); res.json({ key, value }); });

/* admin: clear / import (firm-scoped) */
api.post('/admin/clear', requireRole('owner', 'admin'), (req, res) => {
  const f = firmId(req);
  store.transaction(() => { for (const n of Object.keys(COLLECTIONS)) if (!MASTER.has(n)) store.clearCollection(f, n); store.kvSet(f, 'attendance', {}); });
  store.audit(f, req.user.mobile, 'clear', 'transactions', ''); res.json({ ok: true });
});
api.post('/admin/import', requireRole('owner', 'admin'), (req, res) => {
  const f = firmId(req); const doc = req.body || {};
  store.transaction(() => { for (const n of Object.keys(COLLECTIONS)) { if (!Array.isArray(doc[n])) continue; store.clearCollection(f, n); doc[n].forEach((rec) => store.insert(f, n, rec)); } KV_KEYS.forEach((k) => { if (doc[k] !== undefined) store.kvSet(f, k, doc[k]); }); });
  store.audit(f, req.user.mobile, 'import', 'all', ''); res.json({ ok: true });
});

/* users within the caller's firm */
api.get('/users', requireRole('owner', 'admin'), (req, res) => res.json(store.usersOfFirm(firmId(req))));
api.post('/users', requireRole('owner', 'admin'), (req, res) => {
  const { mobile, name, password, role } = req.body || {};
  if (!mobile || !password) return res.status(400).json({ error: 'Mobile number and password required' });
  if (store.userByMobile(String(mobile).trim())) return res.status(409).json({ error: 'A user with this mobile already exists' });
  const r = (role === 'admin' ? 'admin' : 'staff');
  const u = store.createUser(String(mobile).trim(), name || '', bcrypt.hashSync(password, 10), r, firmId(req));
  res.status(201).json({ id: u.id, mobile: u.mobile, name: u.name, role: u.role });
});
api.delete('/users/:id', requireRole('owner', 'admin'), (req, res) => { if (!store.deleteUser(firmId(req), req.params.id)) return res.status(404).json({ error: 'User not found or protected' }); res.status(204).end(); });

/* firms (owner only) — create a new petrol-pump instance */
api.get('/firms', requireRole('owner'), (req, res) => res.json(store.listFirms()));
api.post('/firms', requireRole('owner'), (req, res) => {
  const { name, code, adminMobile, adminPassword } = req.body || {};
  if (!name || !adminMobile || !adminPassword) return res.status(400).json({ error: 'Firm name, admin mobile and password are required' });
  if (store.userByMobile(String(adminMobile).trim())) return res.status(409).json({ error: 'That admin mobile is already registered' });
  const firm = store.createFirm(name, code || '');
  seedFirm(firm.id);
  store.kvSet(firm.id, 'station', { name, dealer: '', omc: '', code: code || '', gstin: '', address: '' });
  store.createUser(String(adminMobile).trim(), name + ' Admin', bcrypt.hashSync(adminPassword, 10), 'admin', firm.id);
  res.status(201).json({ firm, adminMobile });
});

/* alerts: test / send-now + recent activity */
api.post('/alerts/test', requireRole('owner', 'admin'), async (req, res) => {
  const f = firmId(req); const type = (req.body || {}).type || 'dailySales';
  const a = store.kvGet(f, 'alerts', DEFAULT_ALERTS);
  let msg;
  if (type === 'compliance') msg = reports.compliance(f, (a.types.compliance || {}).daysAhead || 30);
  else if (type === 'outstandingCredit') msg = reports.outstandingCredit(f, (a.types.outstandingCredit || {}).threshold || 0);
  else if (type === 'weeklyAttendance') msg = reports.weeklyAttendance(f);
  else msg = reports.dailySales(f, (req.body || {}).date);
  if (!msg) return res.json({ preview: '(nothing to report right now)', sent: 0, configured: messaging.configured(), results: [] });
  const out = await messaging.broadcast(a.recipients, msg, { kind: type });
  res.json(out);
});
api.get('/alerts/recent', requireRole('owner', 'admin'), (req, res) => res.json({ configured: messaging.configured(), recent: messaging.recent() }));

app.use('/api', api);
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: err.message || 'Server error' }); }); // eslint-disable-line

/* static SPA */
const pub = path.join(__dirname, '..', 'public');
app.use(express.static(pub));
app.get('*', (req, res) => res.sendFile(path.join(pub, 'index.html')));

app.listen(config.port, () => {
  console.log(`\n  ${config.appName} running →  http://localhost:${config.port}`);
  console.log(`  DB: ${config.dbFile}`);
  console.log(`  WhatsApp: ${messaging.configured() ? 'LIVE (' + config.wa.provider + ')' : 'preview/dry-run (add WA_* keys to go live)'}`);
  if (config.jwtSecret.includes('change-me') || config.jwtSecret.includes('dev-insecure')) console.log('  ⚠  Set JWT_SECRET in .env for production.\n');
  scheduler.start();
});
