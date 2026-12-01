'use strict';

// The MapTap Rivals backup file and the shared JSON helper together
// (js/stats.js sanitizeBackup + assets/js/json-file.js). The export now marks
// its payload with `app: 'maptap-rivals'`; the importer must read that file and
// every older one exactly as before, and the shared check must stop another
// app's file before the sanitiser ever sees it. The full click-through round
// trip (export, wipe, import, import again) runs in a real browser in
// tests/browser/suites/json-transfer.mjs.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/stats.js');
const J = require('../../../assets/js/json-file.js');

const rival = (id, name) => ({ id, name, color: '#e74c3c', icon: '🦊', createdAt: 1700000000000, maptapUsername: '' });
const game = (rivalId, date) => ({ id: `g${rivalId}${date}`, rivalId, date, note: '', myScores: [50, 60, 70, 80, 90], theirScores: [40, 50, 60, 70, 80], myScore: 760, theirScore: 660, createdAt: 1700000000000 });
const BODY = { version: 1, exportedAt: '2026-11-30T17:54:06.000Z', me: 'Me', myIcon: '🐸', rivals: [rival('r1', 'Bob')], games: [game('r1', '2026-11-01'), game('r1', '2026-11-02')], snapshots: {} };

test('the marked export and the legacy one sanitise to the same rivals and games', () => {
    const now = S.sanitizeBackup({ app: 'maptap-rivals', ...BODY });
    const legacy = S.sanitizeBackup(BODY);
    assert.equal(now.ok, true);
    assert.equal(legacy.ok, true);
    assert.deepEqual(now.rivals.map((r) => [r.id, r.name]), [['r1', 'Bob']]);
    assert.deepEqual(now.games.map((g) => [g.rivalId, g.date, g.myScore]), [['r1', '2026-11-01', 760], ['r1', '2026-11-02', 760]]);
    assert.deepEqual(JSON.parse(JSON.stringify(now.games)), JSON.parse(JSON.stringify(legacy.games)));
    assert.equal(now.me, 'Me');
});

test('both are recognised as MapTap Rivals files, and other apps\' files are stopped first', () => {
    assert.equal(J.wrongAppMessage({ app: 'maptap-rivals', ...BODY }, 'maptap-rivals'), null);
    assert.equal(J.wrongAppMessage(BODY, 'maptap-rivals'), null);
    // a Football H2H export also has a `games` list, which the sanitiser alone
    // would have read as rows with no scores
    assert.match(J.wrongAppMessage({ players: { player1: 'a', player2: 'b' }, games: [{ player1Goals: 1, player2Goals: 0 }] }, 'maptap-rivals'),
        /Football H2H export, not a MapTap Rivals one/);
    assert.match(J.wrongAppMessage({ app: 'trip-planner', version: 1, trips: [] }, 'maptap-rivals'), /Trip Planner export/);
});
