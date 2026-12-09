'use strict';

// assets/js/json-file.js: the shared JSON export/import helper.
//
// Oracles are independent of the code under test: local wall-clock times come
// from Intl.DateTimeFormat with an explicit timeZone (a different code path
// from Date's getters), the filesystem-safety rule is the published Windows
// one, and the per-app shapes are literal copies of what each app's export
// has always written.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const J = require('../json-file.js');

const STAMP_RE = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/;

// "YYYY-MM-DD_HH-mm-ss" for `instant` in `zone`, from Intl alone.
function intlStamp(instant, zone) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(instant).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}_${parts.hour}-${parts.minute}-${parts.second}`;
}

// timestamp() in a child process with TZ set, so the zone is real rather
// than simulated in this process.
function stampIn(zone, isoInstants) {
    const script = `const J = require(${JSON.stringify(path.join(__dirname, '..', 'json-file.js'))});
        process.stdout.write(JSON.stringify(${JSON.stringify(isoInstants)}.map((s) => J.timestamp(new Date(s)))));`;
    return JSON.parse(execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: zone } }).toString());
}

test('timestamp: local wall clock, 24-hour, zero-padded, across midnight, month, year and DST edges', () => {
    const cases = {
        'America/Chicago': [
            '2026-01-01T05:59:59Z', // 23:59:59 on 31 Dec local: year boundary
            '2026-01-01T06:00:00Z', // 00:00:00 on 1 Jan local
            '2026-03-08T07:59:59Z', // 01:59:59 CST, one second before spring-forward
            '2026-03-08T08:00:00Z', // 03:00:00 CDT: 02:xx never exists
            '2026-11-01T06:30:00Z', // 01:30 CDT, first pass through the repeated hour
            '2026-11-01T07:30:00Z', // 01:30 CST, the second pass
            '2026-02-28T15:04:05Z', // single-digit hour/minute/second padding
        ],
        'Asia/Tokyo': ['2026-06-30T14:59:59Z', '2026-06-30T15:00:00Z'], // month boundary, no DST
        'Pacific/Auckland': ['2026-04-04T13:59:59Z', '2026-04-04T14:00:00Z'], // southern DST end
        UTC: ['2026-12-31T23:59:59Z'],
    };
    for (const [zone, instants] of Object.entries(cases)) {
        const got = stampIn(zone, instants);
        const want = instants.map((s) => intlStamp(new Date(s), zone));
        assert.deepEqual(got, want, zone);
        for (const g of got) assert.match(g, STAMP_RE);
    }
});

test('timestamp: an invalid or missing date stamps "now" instead of NaN', () => {
    assert.match(J.timestamp(new Date('nope')), STAMP_RE);
    assert.match(J.timestamp(), STAMP_RE);
    assert.match(J.timestamp('2026-01-01'), STAMP_RE);
});

test('slugify: lowercase a-z0-9 and single hyphens, accents folded, symbols dropped', () => {
    assert.equal(J.slugify('Iceland & Norway 2028'), 'iceland-norway-2028');
    assert.equal(J.slugify('  Café — São Paulo!!  '), 'cafe-sao-paulo');
    assert.equal(J.slugify('a<b>c:d"e/f\\g|h?i*j'), 'a-b-c-d-e-f-g-h-i-j');
    assert.equal(J.slugify('Ünïcödé Ñame'), 'unicode-name');
    assert.equal(J.slugify('東京旅行'), '');
    assert.equal(J.slugify('🏖️🌴'), '');
    assert.equal(J.slugify(''), '');
    assert.equal(J.slugify(null), '');
    assert.equal(J.slugify(undefined), '');
    assert.equal(J.slugify(2027), '2027');
    assert.equal(J.slugify('..'), '');
});

test('slugify: long names are cut to MAX_DATA_PART at a word boundary', () => {
    const long = 'The very long trip name that someone typed into the trip planner for a summer holiday in Europe';
    const s = J.slugify(long);
    assert.ok(s.length <= J.MAX_DATA_PART, `${s.length}`);
    assert.ok(long.toLowerCase().replace(/[^a-z0-9]+/g, '-').startsWith(s), s);
    assert.ok(!s.endsWith('-'));
    const full = long.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    assert.equal(full[s.length], '-', `cut at a word boundary: ${s}`);
    const noSpaces = 'x'.repeat(200);
    assert.equal(J.slugify(noSpaces), 'x'.repeat(J.MAX_DATA_PART));
});

test('exportFilename: <app>[-<data>]-YYYY-MM-DD_HH-mm-ss.json, data dropped when empty or equal to the app', () => {
    const now = new Date(2026, 10, 30, 17, 54, 6); // local 2026-11-30 17:54:06
    assert.equal(J.exportFilename('fpl-planner', '', { now }), 'fpl-planner-2026-11-30_17-54-06.json');
    assert.equal(J.exportFilename('trip-planner', 'Iceland & Norway 2028', { now }), 'trip-planner-iceland-norway-2028-2026-11-30_17-54-06.json');
    assert.equal(J.exportFilename('mario-kart', 'Mario Kart', { now: new Date(2026, 10, 30, 17, 54, 7) }), 'mario-kart-2026-11-30_17-54-07.json');
    assert.equal(J.exportFilename('trip-planner', '東京', { now: new Date(2026, 10, 30, 17, 54, 8), fallback: 'trip' }), 'trip-planner-trip-2026-11-30_17-54-08.json');
    assert.equal(J.exportFilename('trip-planner', '   ', { now: new Date(2026, 10, 30, 17, 54, 9) }), 'trip-planner-2026-11-30_17-54-09.json');
    assert.throws(() => J.exportFilename('not-an-app'), /unknown app/);
    assert.throws(() => J.exportFilename(undefined), /unknown app/);
});

test('exportFilename: two exports in the same second never share a name; the counter resets next second', () => {
    const t = new Date(2031, 0, 2, 3, 4, 5);
    const a = J.exportFilename('gym-tracker', '', { now: t });
    const b = J.exportFilename('gym-tracker', '', { now: t });
    const c = J.exportFilename('gym-tracker', 'rollback', { now: t });
    const d = J.exportFilename('gym-tracker', '', { now: t });
    assert.equal(a, 'gym-tracker-2031-01-02_03-04-05.json');
    assert.equal(b, 'gym-tracker-2031-01-02_03-04-05-2.json');
    assert.equal(c, 'gym-tracker-rollback-2031-01-02_03-04-05.json', 'a different name in the same second keeps its own count');
    assert.equal(d, 'gym-tracker-2031-01-02_03-04-05-3.json');
    assert.equal(J.exportFilename('gym-tracker', '', { now: new Date(2031, 0, 2, 3, 4, 6) }), 'gym-tracker-2031-01-02_03-04-06.json');
    assert.equal(new Set([a, b, c, d]).size, 4);
});

test('exportFilename: every app name and any entity name gives a portable filename (Windows, macOS, Linux)', () => {
    // Windows forbids <>:"/\|?* and control characters, and a trailing dot or
    // space; macOS forbids ":" and "/"; Linux forbids "/" and NUL.
    const nasty = ['', ' ', '.', 'CON', 'a/b', 'C:\\x', '<script>', 'tab\there', 'nul\u0000x', 'ends with dot.', 'É'.repeat(500), '😀 party 😀', '-- --', 'x'.repeat(1000)];
    let sec = 0;
    for (const app of Object.keys(J.APPS)) {
        for (const name of nasty) {
            const f = J.exportFilename(app, name, { now: new Date(2032, 0, 1, 0, 0, sec++ % 60) });
            assert.match(f, /^[a-z0-9-]+-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.json$/, f);
            assert.ok(f.startsWith(`${app}-`), f);
            assert.ok(f.length <= app.length + 1 + J.MAX_DATA_PART + 1 + 19 + 4 + 5, `${f.length}: ${f}`);
            assert.ok(!/[<>:"/\\|?*\u0000-\u001f]/.test(f) && !/[. ]$/.test(f), f);
        }
    }
});

test('parseJsonText: empty, BOM, malformed, non-object and valid', () => {
    assert.equal(J.parseJsonText('').reason, 'empty');
    assert.equal(J.parseJsonText(' \n\t ').reason, 'empty');
    assert.equal(J.parseJsonText(undefined).reason, 'empty');
    assert.equal(J.parseJsonText('{"a":').reason, 'invalid-json');
    assert.equal(J.parseJsonText('not json').reason, 'invalid-json');
    for (const s of ['[]', '[{"a":1}]', 'null', '42', '"text"', 'true']) assert.equal(J.parseJsonText(s).reason, 'not-object', s);
    const ok = J.parseJsonText('\uFEFF{"app":"mario-kart","races":[]}');
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.data, { app: 'mario-kart', races: [] });
    for (const r of ['empty', 'invalid-json', 'not-object']) {
        assert.match(J.parseJsonText(r === 'empty' ? '' : r === 'invalid-json' ? '{' : '[]').message, /Nothing was changed\.$/);
    }
});

test('parseJsonText: hostile keys are data, never prototype pollution', () => {
    const r = J.parseJsonText('{"__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}}}');
    assert.equal(r.ok, true);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.x, undefined);
});

// A FileReader with the browser's contract, on top of Blob.text().
class FakeFileReader {
    readAsText(blob) {
        if (blob.__fail) { setImmediate(() => this.onerror && this.onerror({ target: this })); return; }
        blob.text().then((t) => { this.result = t; this.onload({ target: this }); });
    }
}

test('readJsonFile: cancel, empty, too large, unreadable, malformed and valid files', async () => {
    const saved = globalThis.FileReader;
    globalThis.FileReader = FakeFileReader;
    try {
        assert.deepEqual(await J.readJsonFile(null), { ok: false, reason: 'cancelled', message: '' });
        assert.deepEqual(await J.readJsonFile(undefined), { ok: false, reason: 'cancelled', message: '' });
        assert.equal((await J.readJsonFile(new File([''], 'e.json'))).reason, 'empty');
        assert.equal((await J.readJsonFile({ size: J.MAX_FILE_BYTES + 1 })).reason, 'too-large');
        const broken = new File(['{}'], 'b.json');
        broken.__fail = true;
        assert.equal((await J.readJsonFile(broken)).reason, 'unreadable');
        assert.equal((await J.readJsonFile(new File(['{"x":'], 'm.json'))).reason, 'invalid-json');
        const ok = await J.readJsonFile(new File(['{"app":"gym-tracker","programs":[]}'], 'anything-at-all.txt'));
        assert.deepEqual(ok, { ok: true, data: { app: 'gym-tracker', programs: [] } }, 'the filename plays no part');
    } finally {
        globalThis.FileReader = saved;
    }
});

// Literal copies of what each app's export has always written (no `app`
// field), and the same payloads as written since the field was added.
const LEGACY = {
    'football-h2h': { players: { player1: 'A', player2: 'B' }, games: [], exportDate: '2026-01-01T00:00:00.000Z' },
    'gym-tracker': { programs: [], sessions: [], settings: {}, achievements: [], customExercises: [], measurements: [], version: '2.0' },
    'maptap-rivals': { version: 1, exportedAt: '2026-01-01T00:00:00.000Z', me: 'Me', myIcon: '🧍', rivals: [], games: [], snapshots: {} },
    'mario-kart': { races: [], playerNames: {}, playerSymbols: {}, exportDate: '2026-01-01T00:00:00.000Z', version: '1.5', actionHistory: [] },
    'trip-planner': { version: 1, trip: { name: 'X', items: [] } },
};

test('appOf: recognises every app by its app field and by its legacy export shape', () => {
    for (const [app, legacy] of Object.entries(LEGACY)) {
        assert.equal(J.appOf(legacy), app, `legacy ${app}`);
        assert.equal(J.appOf({ app, ...legacy }), app, `current ${app}`);
    }
    assert.equal(J.appOf({ version: 1, activeTripId: null, trips: [] }), 'trip-planner', 'a full Trip Planner backup');
    assert.equal(J.appOf({ games: [] }), null, 'a bare games list could be anyone\'s');
    assert.equal(J.appOf({ items: [] }), null);
    assert.equal(J.appOf({ app: 'unknown-app' }), null);
    assert.equal(J.appOf({ app: 'shevato', trips: [] }), 'trip-planner', 'the site-level name is not an app');
    assert.equal(J.appOf(null), null);
    assert.equal(J.appOf([]), null);
    assert.equal(J.appOf({ app: 'mario-kart', trips: [] }), 'mario-kart', 'a declared app wins over the shape');
});

test('wrongAppMessage: names both apps for a foreign file; null for its own or an unrecognised one', () => {
    for (const app of Object.keys(LEGACY)) {
        for (const [other, payload] of Object.entries(LEGACY)) {
            const msg = J.wrongAppMessage(payload, app);
            if (other === app) assert.equal(msg, null, `${app} reading its own file`);
            else {
                assert.match(msg, new RegExp(`^That file is a ${J.APPS[other]} export, not a ${J.APPS[app]} one\\. Nothing was changed\\.$`));
            }
        }
    }
    assert.equal(J.wrongAppMessage({ hello: 1 }, 'trip-planner'), null);
});

function fakeDom() {
    const body = { children: [], appendChild(el) { this.children.push(el); el.parent = this; } };
    const anchors = [];
    const document = {
        body,
        documentElement: body,
        createElement(tag) {
            const el = { tag, style: {}, clicked: false, removed: false, click() { el.clickedAttached = body.children.includes(el); el.clicked = true; }, remove() { body.children.splice(body.children.indexOf(el), 1); el.removed = true; } };
            anchors.push(el);
            return el;
        },
    };
    return { document, anchors, body };
}

test('downloadText / downloadJson: one attached anchor, clicked, removed, URL released later; returns the name', async () => {
    const { document, anchors, body } = fakeDom();
    const revoked = [];
    const saved = { document: globalThis.document, revoke: URL.revokeObjectURL };
    globalThis.document = document;
    URL.revokeObjectURL = (u) => revoked.push(u);
    try {
        const data = { app: 'mario-kart', races: [{ id: 'r1' }], nested: { a: [1, 2] } };
        const frozen = JSON.stringify(data);
        const name = J.downloadJson('mario-kart-2026-01-01_00-00-00.json', data);
        assert.equal(name, 'mario-kart-2026-01-01_00-00-00.json');
        assert.equal(anchors.length, 1);
        const a = anchors[0];
        assert.equal(a.download, name);
        assert.ok(a.clickedAttached, 'clicked while attached (Firefox ignores a detached anchor)');
        assert.ok(a.removed && body.children.length === 0, 'removed afterwards');
        assert.equal(revoked.length, 0, 'not revoked synchronously');
        await new Promise((r) => setTimeout(r, 1100));
        assert.deepEqual(revoked, [a.href]);
        const { resolveObjectURL } = require('node:buffer');
        const blob = resolveObjectURL(a.href);
        // revoked by the stub only, so the real Blob is still resolvable
        assert.equal(blob.type, 'application/json');
        assert.equal(await blob.text(), JSON.stringify(data, null, 2));
        assert.equal(JSON.stringify(data), frozen, 'the exported object is not modified');

        J.downloadText('trip.csv', 'a,b\n1,2', 'text/csv');
        assert.equal(resolveObjectURL(anchors[1].href).type, 'text/csv');
        assert.equal(await resolveObjectURL(anchors[1].href).text(), 'a,b\n1,2');
    } finally {
        globalThis.document = saved.document;
        URL.revokeObjectURL = saved.revoke;
    }
});

test('loads once: a second evaluation (classic tag + module import on one page) reuses the first instance', () => {
    const vm = require('node:vm');
    const fs = require('node:fs');
    const src = fs.readFileSync(path.join(__dirname, '..', 'json-file.js'), 'utf8');
    const ctx = vm.createContext({});
    vm.runInContext(src, ctx);
    const first = ctx.ShevatoJsonFile;
    vm.runInContext(src, ctx);
    assert.equal(ctx.ShevatoJsonFile, first);
    const t = new Date(2033, 0, 1, 0, 0, 0);
    assert.equal(first.exportFilename('arena', '', { now: t }), 'arena-2033-01-01_00-00-00.json');
    assert.equal(ctx.ShevatoJsonFile.exportFilename('arena', '', { now: t }), 'arena-2033-01-01_00-00-00-2.json', 'one shared same-second counter');
});
