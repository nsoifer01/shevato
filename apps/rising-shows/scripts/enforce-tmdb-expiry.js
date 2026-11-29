#!/usr/bin/env node
'use strict';

// The step every build runs right after fetch-data.js: drops the TMDB data of
// each show past EXPIRE_AFTER_DAYS from data.json and data/show-modal-extras.json
// (tmdb-freshness.js stripExpired), so a build never fails over expired data
// and never publishes it either. The rest of Rising Shows, and every other app,
// builds as normal. Writes tmdb-age.json, which the weekly production check
// (check-live-tmdb-age.js) reads to see how old the served TMDB data is.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stripExpired } = require('./tmdb-freshness.js');

const APP_DIR = path.join(__dirname, '..');

function enforce({ appDir = APP_DIR, nowMs = Date.now() } = {}) {
  const dataFile = path.join(appDir, 'data.json');
  const extrasFile = path.join(appDir, 'data', 'show-modal-extras.json');
  if (!fs.existsSync(dataFile)) return null;
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  const extras = fs.existsSync(extrasFile) ? JSON.parse(fs.readFileSync(extrasFile, 'utf8')) : null;
  const result = stripExpired(data, extras, nowMs);
  if (result.expiredShows || result.seasonOverviews) {
    // The data changed, so its hash must too (the app keys caches on it).
    const { builtAt, contentHash, ...content } = data;
    data.contentHash = crypto.createHash('sha256').update(contentHash + JSON.stringify(content)).digest('hex').slice(0, 16);
    if (extras) fs.writeFileSync(extrasFile, JSON.stringify(extras));
  }
  fs.writeFileSync(dataFile, JSON.stringify(data));
  let releaseId = null;
  try { releaseId = JSON.parse(fs.readFileSync(path.join(appDir, 'data-release.json'), 'utf8')).releaseId || null; } catch { releaseId = null; }
  const age = { checkedAt: new Date(nowMs).toISOString(), releaseId, oldestFetchedAt: result.oldest, ...result };
  delete age.oldest;
  fs.writeFileSync(path.join(appDir, 'tmdb-age.json'), JSON.stringify(age, null, 2) + '\n');
  return age;
}

if (require.main === module) {
  const age = enforce();
  if (!age) console.log('[tmdb-expiry] no data.json, nothing to check');
  else console.log(`[tmdb-expiry] dropped TMDB data of ${age.expiredShows} expired shows and ${age.seasonOverviews} season overviews; oldest kept ${age.oldestFetchedAt}`);
}

module.exports = { enforce };
