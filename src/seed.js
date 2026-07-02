'use strict';
const bcrypt = require('bcryptjs');
const store = require('./db');
const { KV_KEYS } = require('./collections');
const config = require('./config');
const data = require('./seed-data');

const DEFAULT_ALERTS = {
  enabled: true,
  recipients: [],   // { name, number, active }
  types: {
    dailySales: { on: true, time: '21:30' },        // daily settlement summary
    compliance: { on: true, daysAhead: 30 },        // licence expiry warnings
    outstandingCredit: { on: true, threshold: 0 },  // debtors over threshold
    weeklyAttendance: { on: true, weekday: 1 },      // Monday morning
  },
};

/** Seed master data + default singletons into a firm. */
function seedFirm(firmId) {
  store.transaction(() => {
    ['products', 'nozzles', 'staff', 'customers', 'oils', 'compliance'].forEach((coll) => {
      (data[coll] || []).forEach((rec) => store.insert(firmId, coll, rec));
    });
    KV_KEYS.forEach((k) => {
      if (k === 'alerts') store.kvSet(firmId, 'alerts', DEFAULT_ALERTS);
      else if (data[k] !== undefined) store.kvSet(firmId, k, data[k]);
    });
  });
}

/** Idempotent bootstrap: creates owner firm + owner user on first run. */
function bootstrap() {
  store.init();
  if (store.userCount() === 0) {
    const firm = store.createFirm(config.ownerFirmName, 'AFS');
    seedFirm(firm.id);
    const hash = bcrypt.hashSync(config.ownerPassword, 10);
    store.createUser(config.ownerMobile, 'Owner', hash, 'owner', firm.id);
    console.log(`[seed] created owner firm "${firm.name}" and owner login "${config.ownerMobile}"`);
  } else {
    // ensure alerts singleton exists for every firm
    store.listFirms().forEach((f) => { if (store.kvGet(f.id, 'alerts', undefined) === undefined) store.kvSet(f.id, 'alerts', DEFAULT_ALERTS); });
  }
}

module.exports = { bootstrap, seedFirm, DEFAULT_ALERTS };

if (require.main === module) { bootstrap(); console.log('[seed] done'); }
