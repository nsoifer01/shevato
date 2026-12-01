'use strict';

// Export JSON / Import JSON end to end through the live js/football-h2h.js:
// the file the export writes is fed back to the import on a fresh device.
// Pinned: the standard filename (assets/js/json-file.js), that the player
// icons now travel with the file (they used to be dropped), that exporting
// writes nothing, that a file from another app is refused by name, and that a
// refused games write leaves names, icons and games exactly as they were.
// The expected values are the literal fixture below, never the app's output.

process.env.TZ = 'UTC';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveObjectURL } = require('node:buffer');

const { makeContext, makeElement, loadInto, runIn, storedGames, fixedDate } = require('./vm-harness.js');

const NOW = '2026-11-30T17:54:06.000Z';
const quietConsole = Object.assign(Object.create(null), console, { warn: () => {}, error: () => {} });

const GAMES = [
    { id: 1, gameNumber: 1, player1Goals: 3, player2Goals: 1, penaltyWinner: null, player1Team: 'Arsenal', player2Team: 'Spurs', dateTime: '2026-11-01T10:00:00.000Z' },
    { id: 2, gameNumber: 2, player1Goals: 2, player2Goals: 2, penaltyWinner: 2, dateTime: '2026-11-02T10:00:00.000Z', note: 'pens' },
];

function device({ games = [], players = null, icons = null } = {}) {
    const downloads = [];
    const modals = { confirm: null, success: null, error: null, warning: null };
    const ctx = makeContext({
        console: quietConsole,
        Date: fixedDate(NOW),
        Blob,
        URL,
        createConfirmationModal: (o) => { modals.confirm = o; },
        createSuccessModal: (o) => { modals.success = o; },
        createErrorModal: (o) => { modals.error = o; },
        createWarningModal: (o) => { modals.warning = o; },
        FileReader: class { readAsText(f) { this.onload({ target: { result: f.content } }); } },
    });
    if (players) ctx.localStorage.setItem('footballH2HPlayers', JSON.stringify(players));
    if (icons) ctx.localStorage.setItem('footballH2HPlayerIcons', JSON.stringify(icons));
    loadInto(ctx, 'playerStats.js');
    loadInto(ctx, 'match-logic.js');
    loadInto(ctx, 'football-h2h.js');
    ctx.localStorage.setItem('footballH2HGames', JSON.stringify(games));
    ctx.loadGames();
    if (players) runIn(ctx, `player1Name = ${JSON.stringify(players.player1)}; player2Name = ${JSON.stringify(players.player2)};`);
    ctx.loadPlayerIcons();

    const input = makeElement({ click() {} });
    ctx.document.createElement = (tag) => {
        if (tag === 'input') return input;
        const a = makeElement();
        a.click = () => downloads.push({ filename: a.download, href: a.href, attached: ctx.document.body.children.includes(a) });
        return a;
    };
    return {
        ctx,
        modals,
        downloads,
        fileText: (i) => resolveObjectURL(downloads[i].href).text(),
        async pick(content) {
            ctx.importData();
            input.onchange({ target: { files: [{ content }] } });
            await new Promise((r) => setImmediate(r));
        },
        stored: () => ({
            games: storedGames(ctx),
            players: JSON.parse(ctx.localStorage.getItem('footballH2HPlayers')),
            icons: JSON.parse(ctx.localStorage.getItem('footballH2HPlayerIcons')),
        }),
    };
}

test('export: standard filename, app marker, games, names and icons; nothing written', async () => {
    const d = device({ games: GAMES, players: { player1: 'Alex', player2: 'Sam' }, icons: { player1: '🦁', player2: '🐺' } });
    const before = JSON.stringify(d.stored());
    d.ctx.exportData();
    assert.equal(d.downloads.length, 1);
    assert.equal(d.downloads[0].filename, 'football-h2h-2026-11-30_17-54-06.json');
    assert.ok(d.downloads[0].attached);
    const payload = JSON.parse(await d.fileText(0));
    assert.equal(payload.app, 'football-h2h');
    assert.deepEqual(payload.players, { player1: 'Alex', player2: 'Sam' });
    assert.deepEqual(payload.playerIcons, { player1: '🦁', player2: '🐺' });
    assert.deepEqual(payload.games, GAMES);
    assert.equal(JSON.stringify(d.stored()), before, 'exporting must not write anything');
    assert.ok(d.modals.success.message.includes('football-h2h-2026-11-30_17-54-06.json'));
});

test('round trip: the export restores games, names and icons on an empty device', async () => {
    const from = device({ games: GAMES, players: { player1: 'Alex', player2: 'Sam' }, icons: { player1: '🦁', player2: '🐺' } });
    from.ctx.exportData();
    const to = device();
    await to.pick(await from.fileText(0));
    assert.ok(to.modals.confirm, 'asks before replacing');
    assert.ok(to.modals.confirm.message.includes('Player icons will change to 🦁 and 🐺'), to.modals.confirm.message);
    to.modals.confirm.onConfirm();
    const s = to.stored();
    assert.deepEqual(s.games.map(({ id, player1Goals, player2Goals, penaltyWinner, dateTime, note }) => ({ id, player1Goals, player2Goals, penaltyWinner, dateTime, note })),
        GAMES.map(({ id, player1Goals, player2Goals, penaltyWinner, dateTime, note }) => ({ id, player1Goals, player2Goals, penaltyWinner, dateTime, note })));
    assert.deepEqual(s.players, { player1: 'Alex', player2: 'Sam' });
    assert.deepEqual(s.icons, { player1: '🦁', player2: '🐺' });
    assert.equal(s.games.length, GAMES.length, 'no duplicates');
});

test('legacy: a file without playerIcons (every export before this change) leaves the icons alone', async () => {
    const d = device({ icons: { player1: '🦁', player2: '🐺' } });
    await d.pick(JSON.stringify({ players: { player1: 'A', player2: 'B' }, games: GAMES, exportDate: '2026-01-01T00:00:00.000Z' }));
    d.modals.confirm.onConfirm();
    assert.deepEqual(d.stored().icons, { player1: '🦁', player2: '🐺' });
    assert.equal(d.stored().games.length, 2);
});

for (const [label, content, title, message] of [
    ['an empty file', '', 'Import Failed', /That file is empty\. Nothing was changed\./],
    ['malformed JSON', '{"games":', 'Import Failed', /not valid JSON/],
    ['a MapTap Rivals backup', JSON.stringify({ version: 1, me: 'x', rivals: [], games: [{ date: '2026-01-01' }] }), 'Import Failed', /MapTap Rivals export, not a Football H2H one/],
    ['a Mario Kart export', JSON.stringify({ app: 'mario-kart', races: [] }), 'Import Failed', /Mario Kart export/],
]) {
    test(`refused with nothing changed: ${label}`, async () => {
        const d = device({ games: GAMES, players: { player1: 'Alex', player2: 'Sam' } });
        const before = JSON.stringify(d.stored());
        await d.pick(content);
        assert.equal(d.modals.confirm, null);
        assert.equal(d.modals.error.title, title);
        assert.match(d.modals.error.message, message);
        assert.equal(JSON.stringify(d.stored()), before);
    });
}

test('a refused games write changes nothing else: names, icons and games stay as they were', async () => {
    const d = device({ games: GAMES, players: { player1: 'Alex', player2: 'Sam' }, icons: { player1: '🦁', player2: '🐺' } });
    const before = JSON.stringify(d.stored());
    await d.pick(JSON.stringify({ players: { player1: 'New1', player2: 'New2' }, playerIcons: { player1: '⭐', player2: '⭐' }, games: [{ id: 9, player1Goals: 1, player2Goals: 0, dateTime: NOW }] }));
    const set = d.ctx.localStorage.setItem;
    d.ctx.localStorage.setItem = (k, v) => { if (k === 'footballH2HGames') throw new Error('QuotaExceededError'); return set(k, v); };
    d.modals.confirm.onConfirm();
    d.ctx.localStorage.setItem = set;
    assert.equal(JSON.stringify(d.stored()), before);
    assert.equal(runIn(d.ctx, 'player1Name'), 'Alex');
    assert.equal(runIn(d.ctx, 'games.length'), 2);
    assert.equal(d.modals.success, null);
});

for (const failing of ['footballH2HPlayers', 'footballH2HPlayerIcons']) {
    test(`a refused ${failing} write puts the games back too: nothing is half-imported`, async () => {
        const d = device({ games: GAMES, players: { player1: 'Alex', player2: 'Sam' }, icons: { player1: '🦁', player2: '🐺' } });
        const before = JSON.stringify(d.stored());
        await d.pick(JSON.stringify({ players: { player1: 'New1', player2: 'New2' }, playerIcons: { player1: '⭐', player2: '⭐' }, games: [{ id: 9, player1Goals: 1, player2Goals: 0, dateTime: NOW }] }));
        const set = d.ctx.localStorage.setItem;
        d.ctx.localStorage.setItem = (k, v) => { if (k === failing) throw new Error('QuotaExceededError'); return set(k, v); };
        d.modals.confirm.onConfirm();
        d.ctx.localStorage.setItem = set;
        assert.equal(JSON.stringify(d.stored()), before);
        assert.equal(runIn(d.ctx, 'games.length'), 2);
        assert.equal(runIn(d.ctx, 'player1Name'), 'Alex');
        assert.equal(d.modals.success, null);
        assert.match(d.modals.error.message, /out of storage space\. Nothing was changed\./);
    });
}

test('rollback writes back only what the import changed (no sync write for an untouched key)', async () => {
    const d = device({ games: GAMES, players: { player1: 'Alex', player2: 'Sam' } }); // no icons stored
    await d.pick(JSON.stringify({ players: { player1: 'N1', player2: 'N2' }, games: [{ id: 9, player1Goals: 1, player2Goals: 0, dateTime: NOW }] }));
    const touched = [];
    const { setItem, removeItem } = d.ctx.localStorage;
    d.ctx.localStorage.setItem = (k, v) => { touched.push(`set:${k}`); if (k === 'footballH2HPlayers') throw new Error('QuotaExceededError'); return setItem(k, v); };
    d.ctx.localStorage.removeItem = (k) => { touched.push(`remove:${k}`); return removeItem(k); };
    d.modals.confirm.onConfirm();
    assert.ok(!touched.includes('remove:footballH2HPlayerIcons'), touched.join(', '));
    assert.equal(touched.filter((x) => x === 'set:footballH2HGames').length, 2, 'the games key is written, then put back');
});

test('rollback restores the unreadable-games guard, so the next save still refuses to overwrite the stored blob', async () => {
    const d = device();
    d.ctx.localStorage.setItem('footballH2HGames', '{not json');
    d.ctx.loadGames();
    assert.equal(runIn(d.ctx, 'gamesLoadError'), true);
    await d.pick(JSON.stringify({ games: [{ id: 9, player1Goals: 1, player2Goals: 0, dateTime: NOW }] }));
    const set = d.ctx.localStorage.setItem;
    d.ctx.localStorage.setItem = (k, v) => { if (k === 'footballH2HPlayers') throw new Error('QuotaExceededError'); return set(k, v); };
    d.modals.confirm.onConfirm();
    d.ctx.localStorage.setItem = set;
    assert.equal(runIn(d.ctx, 'gamesLoadError'), true);
    assert.equal(d.ctx.localStorage.getItem('footballH2HGames'), '{not json', 'the unreadable blob is back');
    assert.equal(d.ctx.saveGames(), false, 'an ordinary save still refuses to overwrite it');
    assert.equal(d.ctx.localStorage.getItem('footballH2HGames'), '{not json');
});
