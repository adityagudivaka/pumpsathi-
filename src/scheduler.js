'use strict';
const store = require('./db');
const reports = require('./reports');
const { broadcast } = require('./messaging');

const sent = new Set();          // dedup keys: `${firmId}:${type}:${stamp}`
const mark = (k) => sent.add(k);
const done = (k) => sent.has(k);

function hhmmToMin(s) { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? (+m[1]) * 60 + (+m[2]) : 24 * 60; }
function isoWeek(d) { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const ys = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return t.getUTCFullYear() + '-W' + Math.ceil((((t - ys) / 864e5) + 1) / 7); }

async function tick() {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = now.toISOString().slice(0, 10);
  const weekday = now.getDay();     // 0 Sun .. 6 Sat
  const week = isoWeek(now);
  for (const firm of store.listFirms()) {
    const a = store.kvGet(firm.id, 'alerts', null);
    if (!a || !a.enabled || !a.recipients || !a.recipients.some((r) => r.active !== false && r.number)) continue;
    const t = a.types || {};
    try {
      // Daily bundle at configured time
      const dailyMin = hhmmToMin((t.dailySales && t.dailySales.time) || '21:30');
      if (nowMin >= dailyMin) {
        if (t.dailySales && t.dailySales.on) { const k = `${firm.id}:dailySales:${today}`; if (!done(k)) { mark(k); await broadcast(a.recipients, reports.dailySales(firm.id, today), { kind: 'dailySales' }); } }
        if (t.compliance && t.compliance.on) { const k = `${firm.id}:compliance:${today}`; if (!done(k)) { const msg = reports.compliance(firm.id, t.compliance.daysAhead || 30); mark(k); if (msg) await broadcast(a.recipients, msg, { kind: 'compliance' }); } }
        if (t.outstandingCredit && t.outstandingCredit.on) { const k = `${firm.id}:credit:${today}`; if (!done(k)) { const msg = reports.outstandingCredit(firm.id, t.outstandingCredit.threshold || 0); mark(k); if (msg) await broadcast(a.recipients, msg, { kind: 'outstandingCredit' }); } }
      }
      // Weekly attendance at 09:00 on chosen weekday
      if (t.weeklyAttendance && t.weeklyAttendance.on && weekday === (t.weeklyAttendance.weekday ?? 1) && nowMin >= 9 * 60) {
        const k = `${firm.id}:attendance:${week}`; if (!done(k)) { mark(k); await broadcast(a.recipients, reports.weeklyAttendance(firm.id), { kind: 'weeklyAttendance' }); }
      }
    } catch (e) { console.error('[scheduler] firm', firm.id, e.message); }
  }
}

function start() { setInterval(() => tick().catch(() => {}), 60 * 1000); console.log('[scheduler] WhatsApp alert scheduler started (60s tick)'); }
module.exports = { start, tick };
