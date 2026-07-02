'use strict';
require('dotenv').config();
const path = require('path');

module.exports = {
  appName: process.env.APP_NAME || 'PumpSathi',
  port: parseInt(process.env.PORT || '8788', 10),
  dbFile: path.resolve(process.env.DB_FILE || './data/afs.db'),
  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-secret-change-me',
  jwtExpires: process.env.JWT_EXPIRES || '12h',

  // Bootstrap platform owner (created on first run if no users exist).
  // Username is a MOBILE number.
  ownerMobile: process.env.OWNER_MOBILE || '9999999999',
  ownerPassword: process.env.OWNER_PASSWORD || 'admin123',
  ownerFirmName: process.env.OWNER_FIRM_NAME || 'Aditya Filling Station',

  // WhatsApp — Meta Cloud API (leave blank to run alerts in preview/dry-run mode)
  wa: {
    provider: process.env.WA_PROVIDER || 'meta',
    token: process.env.WA_TOKEN || '',
    phoneId: process.env.WA_PHONE_ID || '',        // Meta phone number ID
    apiVersion: process.env.WA_API_VERSION || 'v21.0',
    // Twilio (optional alternative)
    twilioSid: process.env.TWILIO_SID || '',
    twilioToken: process.env.TWILIO_TOKEN || '',
    twilioFrom: process.env.TWILIO_FROM || '',      // e.g. whatsapp:+14155238886
  },

  isDev: (process.env.NODE_ENV || 'development') !== 'production',
};
