// Gym Tracker's JSON backup through StorageService, on real stores:
//   - exportAllData -> importAllData on an empty device hands back every store
//     (round trip), with the app marker, and a second merge adds nothing;
//   - exporting writes nothing;
//   - a write refused part-way (storage full) puts EVERY store back, where it
//     used to leave the stores before the failure imported;
//   - a rescue backup's in-progress workout is offered for Resume only when
//     this device has none and the file does not hold it as finished;
//   - the settings view's import refuses empty, malformed and foreign files
//     with nothing changed (the shared reader, assets/js/json-file.js).
// Expected values are the literal fixture below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { StorageService } from '../js/services/StorageService.js';
import { IMPORT_MODES } from '../js/utils/import-merge.js';

const jsonFile = createRequire(import.meta.url)('../../../assets/js/json-file.js');

function device() {
    const store = new Map();
    const writes = [];
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { writes.push(k); store.set(k, String(v)); },
        removeItem: (k) => { writes.push(k); store.delete(k); },
    };
    return { svc: new StorageService(), store, writes };
}

const quiet = (fn) => { const e = console.error; console.error = () => {}; try { return fn(); } finally { console.error = e; } };

function seed(svc) {
    svc.savePrograms([{ id: 1, name: 'Push Day', exercises: [{ exerciseId: 3, sets: [{ repsMin: 5, repsMax: 8 }] }] }]);
    svc.saveWorkoutSessions([{ id: 11, date: '2026-11-01', programId: 1, exercises: [{ exerciseId: 3, sets: [{ weight: 80, reps: 5, completed: true }] }] }]);
    svc.saveSettings({ weightUnit: 'kg', restTimerDuration: 90 });
    svc.saveCustomExercises([{ id: 'c1', name: 'Landmine press', muscleGroup: 'shoulders' }]);
    svc.saveMeasurements([{ id: 21, date: '2026-11-02', weight: 81.5 }]);
    svc.saveAchievements([{ id: 'first-workout', unlocked: true }]);
}

const STORES = ['programs', 'sessions', 'settings', 'customExercises', 'measurements', 'achievements'];
const pick = (o) => Object.fromEntries(STORES.map((k) => [k, o[k]]));

test('export: app marker and every store, and nothing written', () => {
    const { svc, writes } = device();
    seed(svc);
    const n = writes.length;
    const data = svc.exportAllData();
    assert.equal(data.app, 'gym-tracker');
    assert.equal(data.version, StorageService.SCHEMA_VERSION);
    assert.deepEqual(data.programs.map((p) => p.name), ['Push Day']);
    assert.deepEqual(data.sessions.map((s) => s.id), [11]);
    assert.equal(writes.length, n, 'exporting must not write');
});

test('round trip: an export restored on an empty device gives back every store; a second merge adds nothing', () => {
    const a = device();
    seed(a.svc);
    const file = JSON.parse(JSON.stringify(a.svc.exportAllData()));
    const original = pick(file);

    const b = device();
    const r1 = b.svc.importAllData(file, { mode: IMPORT_MODES.REPLACE });
    assert.equal(r1.ok, true);
    const restored = pick(b.svc.exportAllData());
    assert.deepEqual(restored.programs.map((p) => [p.id, p.name]), original.programs.map((p) => [p.id, p.name]));
    assert.deepEqual(restored.sessions.map((s) => [s.id, s.date, s.exercises[0].sets[0].weight]), [[11, '2026-11-01', 80]]);
    assert.deepEqual(restored.customExercises.map((e) => e.name), ['Landmine press']);
    assert.deepEqual(restored.measurements.map((m) => [m.id, m.weight]), [[21, 81.5]]);
    assert.equal(restored.settings.weightUnit, 'kg');

    const r2 = b.svc.importAllData(file, { mode: IMPORT_MODES.MERGE });
    assert.equal(r2.ok, true);
    const again = pick(b.svc.exportAllData());
    for (const k of ['programs', 'sessions', 'customExercises', 'measurements']) {
        assert.equal(again[k].length, restored[k].length, `merging the same file twice duplicates no ${k}`);
    }
});

test('a write refused part-way puts every store back (no half-imported state)', () => {
    const { svc, store } = device();
    seed(svc);
    const before = new Map(store);
    const set = globalThis.localStorage.setItem;
    // sessions are written after programs, so programs land and then the
    // write fails: the state the old code left behind
    globalThis.localStorage.setItem = (k, v) => {
        if (k === svc.keys.WORKOUT_SESSIONS && String(v).includes('"id":99')) throw new Error('QuotaExceededError');
        return set(k, v);
    };
    const result = quiet(() => svc.importAllData({
        version: '2.0',
        programs: [{ id: 2, name: 'Imported program' }],
        sessions: [{ id: 99, date: '2026-11-03', exercises: [] }],
    }, { mode: IMPORT_MODES.REPLACE }));
    globalThis.localStorage.setItem = set;
    assert.equal(result.ok, false);
    assert.equal(result.storageFull, true);
    for (const [k, v] of before) assert.equal(store.get(k), v, `${k} is exactly as it was`);
    assert.deepEqual(svc.getPrograms().map((p) => p.name), ['Push Day']);
});

test('a refused write also removes keys the device never had (goals, warm-up, program order and sort)', () => {
    const { svc, store } = device();
    svc.savePrograms([{ id: 1, name: 'Push Day' }]);
    const before = new Map(store);
    for (const k of [svc.keys.MEASUREMENT_GOALS, svc.keys.WARMUP_SETTINGS, svc.keys.PROGRAM_ORDER, svc.keys.PROGRAM_SORT]) {
        assert.equal(store.has(k), false, `${k} starts absent`);
    }
    const set = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (k, v) => {
        // the LAST store writeStores writes, so every other key has landed
        if (k === svc.keys.PROGRAM_SORT) throw new Error('QuotaExceededError');
        return set(k, v);
    };
    const result = quiet(() => svc.importAllData({
        version: '2.0',
        programs: [{ id: 2, name: 'Imported' }],
        measurementGoals: { weight: 75 },
        warmupSettings: { enabled: false },
        programOrder: [2],
        programSort: 'name',
    }, { mode: IMPORT_MODES.REPLACE }));
    globalThis.localStorage.setItem = set;
    assert.equal(result.ok, false);
    assert.deepEqual([...store.keys()].sort(), [...before.keys()].sort(), 'no key the file brought is left behind');
    for (const [k, v] of before) assert.equal(store.get(k), v, `${k} is exactly as it was`);
});

test('a failed import writes back only keys it changed, so untouched absent keys get no (sync) delete', () => {
    const { svc } = device();
    svc.savePrograms([{ id: 1, name: 'Push Day' }]);
    const removed = [];
    const { setItem, removeItem } = globalThis.localStorage;
    globalThis.localStorage.removeItem = (k) => { removed.push(k); return removeItem(k); };
    globalThis.localStorage.setItem = (k, v) => {
        if (k === svc.keys.WORKOUT_SESSIONS) throw new Error('QuotaExceededError');
        return setItem(k, v);
    };
    quiet(() => svc.importAllData({ version: '2.0', programs: [{ id: 2, name: 'X' }], sessions: [{ id: 5, date: '2026-11-01', exercises: [] }] }, { mode: IMPORT_MODES.REPLACE }));
    globalThis.localStorage.setItem = setItem;
    globalThis.localStorage.removeItem = removeItem;
    for (const k of [svc.keys.MEASUREMENT_GOALS, svc.keys.WARMUP_SETTINGS, svc.keys.PROGRAM_ORDER, svc.keys.PROGRAM_SORT]) {
        assert.ok(!removed.includes(k), `${k} was never written, so it is not removed: ${removed.join(', ')}`);
    }
    assert.deepEqual(svc.getPrograms().map((p) => p.name), ['Push Day']);
});

const LIVE = { id: 501, date: '2026-11-30', programId: 1, isQuickWorkout: false, completed: false, exercises: [{ exerciseId: 3, sets: [{ weight: 60, reps: 8, completed: true }] }] };

test('rescue backup: the unfinished workout is offered for Resume on a device that has none', () => {
    const a = device();
    seed(a.svc);
    const file = JSON.parse(JSON.stringify({ ...a.svc.exportAllData(), activeWorkout: LIVE }));
    const b = device();
    const r = b.svc.importAllData(file, { mode: IMPORT_MODES.MERGE });
    assert.equal(r.ok, true);
    assert.equal(r.restoredWorkout, true);
    const aw = b.svc.getActiveWorkout();
    assert.equal(aw.id, 501);
    assert.equal(aw.exercises[0].sets[0].weight, 60);
});

test('rescue backup: never replaces a live workout, never revives a finished one, never stores junk', () => {
    // a device with its own unfinished workout keeps it
    const a = device();
    a.svc.saveActiveWorkout({ ...LIVE, id: 777 });
    const r1 = a.svc.importAllData({ version: '2.0', sessions: [], activeWorkout: LIVE });
    assert.equal(r1.restoredWorkout, false);
    assert.equal(a.svc.getActiveWorkout().id, 777);

    // the file already holds that workout as a finished session
    const b = device();
    const r2 = b.svc.importAllData({ version: '2.0', sessions: [{ ...LIVE, completed: true }], activeWorkout: LIVE });
    assert.equal(r2.restoredWorkout, false);
    assert.equal(b.svc.getActiveWorkout(), null);

    // not a resumable record
    for (const junk of [null, 'x', [], { id: 1, completed: true, exercises: [{}] }, { id: 2, exercises: [] }, { exercises: 'no' }]) {
        const c = device();
        const r = c.svc.importAllData({ version: '2.0', sessions: [], activeWorkout: junk });
        assert.equal(r.restoredWorkout, false, JSON.stringify(junk));
        assert.equal(c.svc.getActiveWorkout(), null);
    }
});

test('the filename helper the views call gives gym-tracker[-<data>]-<local stamp>.json', async () => {
    const { exportFilename } = await import('../js/utils/helpers.js');
    const STAMP = /\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.json$/;
    assert.match(exportFilename(), new RegExp(`^gym-tracker-${STAMP.source}`));
    assert.match(exportFilename('rollback'), new RegExp(`^gym-tracker-rollback-${STAMP.source}`));
    assert.match(exportFilename('rescue-backup'), new RegExp(`^gym-tracker-rescue-backup-${STAMP.source}`));
});

test('the shared reader refuses what the settings import must refuse, before any store is touched', () => {
    assert.equal(jsonFile.parseJsonText('').reason, 'empty');
    assert.equal(jsonFile.parseJsonText('{"programs":').reason, 'invalid-json');
    assert.match(jsonFile.wrongAppMessage({ version: 1, me: 'x', rivals: [], games: [] }, 'gym-tracker'), /MapTap Rivals export, not a Gym Tracker one/);
    assert.equal(jsonFile.wrongAppMessage({ programs: [], sessions: [], version: '2.0' }, 'gym-tracker'), null, 'a legacy Gym Tracker export is its own');
    assert.equal(jsonFile.wrongAppMessage({ app: 'gym-tracker', settings: {} }, 'gym-tracker'), null);
});
