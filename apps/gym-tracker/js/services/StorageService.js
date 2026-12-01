/**
 * StorageService
 * Manages all data storage operations (localStorage + Firebase sync)
 */
import { sameId } from '../utils/id-utils.js';
import { IMPORT_MODES, isPlainObject, mergeImportedData } from '../utils/import-merge.js';
import { sanitizeImportData } from '../utils/import-sanitize.js';
import { readableActiveWorkout, hasRecoverableWorkout } from '../utils/active-workout.js';

export class StorageService {
    constructor() {
        this.keys = {
            PROGRAMS: 'gymTrackerPrograms',
            PROGRAM_ORDER: 'gymTrackerProgramOrder',
            PROGRAM_SORT: 'gymTrackerProgramSort',
            WORKOUT_SESSIONS: 'gymTrackerSessions',
            SETTINGS: 'gymTrackerSettings',
            ACHIEVEMENTS: 'gymTrackerAchievements',
            ACTIVE_PROGRAM: 'gymTrackerActiveProgram',
            CUSTOM_EXERCISES: 'gymTrackerCustomExercises',
            ACTIVE_WORKOUT: 'gymTrackerActiveWorkout',
            ONBOARDING_SEEN: 'gymTrackerOnboardingSeen',
            MEASUREMENTS: 'gymTrackerMeasurements',
            MEASUREMENT_GOALS: 'gymTrackerMeasurementGoals',
            WARMUP_SETTINGS: 'gymTrackerWarmupSettings',
            // Which generation of the STORED DATA schema this install has been
            // migrated to (see utils/data-migrations.js). Distinct from
            // SCHEMA_VERSION, which versions an export payload.
            DATA_VERSION: 'gymTrackerDataVersion',
            // How the user answered the one-time "which units were your
            // existing measurements entered in?" question. Measurements carry
            // no per-record evidence of their original units, so this is the
            // record of an explicit human decision, never an inference.
            // Syncs, so a second device never re-asks.
            MEASUREMENT_UNITS: 'gymTrackerMeasurementUnits',
            // Pre-repair copy of the measurements, written immediately before
            // the answer above is applied. Local-only rollback; deliberately
            // NOT synced (it is a snapshot of one device's decision point).
            MEASUREMENTS_BACKUP: 'gymTrackerMeasurementsBackup',
            // Which tab is driving the active workout (utils/active-workout.js
            // lockedByOtherTab). Local-only coordination state, never synced.
            ACTIVE_WORKOUT_LOCK: 'gymTrackerActiveWorkoutLock'
        };
        // One id per tab, kept in sessionStorage so a reload keeps it and a
        // duplicated tab gets its own.
        this.tabId = StorageService.readTabId();
    }

    static readTabId() {
        try {
            let id = sessionStorage.getItem('gymTrackerTabId');
            if (!id) {
                id = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
                sessionStorage.setItem('gymTrackerTabId', id);
            }
            return id;
        } catch {
            return `tab-${Math.random().toString(36).slice(2, 10)}`;
        }
    }

    getActiveWorkoutLock() {
        const raw = this.get(this.keys.ACTIVE_WORKOUT_LOCK, null);
        return raw && typeof raw === 'object' ? raw : null;
    }

    /** Claim (or refresh) the lock for THIS tab. */
    claimActiveWorkoutLock() {
        return this.set(this.keys.ACTIVE_WORKOUT_LOCK, { tabId: this.tabId, at: Date.now() });
    }

    /** Release only if this tab holds it; another tab's claim is left alone. */
    releaseActiveWorkoutLock() {
        const lock = this.getActiveWorkoutLock();
        if (lock && lock.tabId && lock.tabId !== this.tabId) return false;
        return this.remove(this.keys.ACTIVE_WORKOUT_LOCK);
    }

    // Onboarding
    hasSeenOnboarding() {
        return this.get(this.keys.ONBOARDING_SEEN) === true;
    }
    markOnboardingSeen() {
        return this.set(this.keys.ONBOARDING_SEEN, true);
    }

    // Program ordering preferences
    getProgramOrder() {
        return this.get(this.keys.PROGRAM_ORDER, []);
    }
    saveProgramOrder(orderedIds) {
        return this.set(this.keys.PROGRAM_ORDER, orderedIds);
    }
    getProgramSort() {
        return this.get(this.keys.PROGRAM_SORT, 'custom');
    }
    saveProgramSort(mode) {
        return this.set(this.keys.PROGRAM_SORT, mode);
    }

    // Generic storage methods
    get(key, defaultValue = null) {
        const item = localStorage.getItem(key);
        if (item === null || item === undefined) return defaultValue;
        try {
            return JSON.parse(item);
        } catch {
            // The sync layer can deposit primitive values un-stringified
            // (e.g. writes a string "custom" where our writer would have
            // written "\"custom\""). Treat un-parseable values as raw strings
            // instead of throwing + falling back to the default.
            return item;
        }
    }

    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (error) {
            console.error(`Error writing ${key}:`, error);
            return false;
        }
    }

    remove(key) {
        try {
            localStorage.removeItem(key);
            return true;
        } catch (error) {
            console.error(`Error removing ${key}:`, error);
            return false;
        }
    }

    // Programs
    getPrograms() {
        return this.get(this.keys.PROGRAMS, []);
    }

    savePrograms(programs) {
        return this.set(this.keys.PROGRAMS, programs);
    }

    getProgramById(id) {
        const programs = this.getPrograms();
        return programs.find(p => sameId(p.id, id));
    }

    saveProgram(program) {
        const programs = this.getPrograms();
        const index = programs.findIndex(p => sameId(p.id, program.id));

        if (index >= 0) {
            programs[index] = program;
        } else {
            programs.push(program);
        }

        return this.savePrograms(programs);
    }

    deleteProgram(id) {
        const programs = this.getPrograms();
        const filtered = programs.filter(p => !sameId(p.id, id));
        return this.savePrograms(filtered);
    }

    getActiveProgram() {
        const activeProgramId = this.get(this.keys.ACTIVE_PROGRAM);
        if (activeProgramId) {
            return this.getProgramById(activeProgramId);
        }
        return null;
    }

    setActiveProgram(programId) {
        return this.set(this.keys.ACTIVE_PROGRAM, programId);
    }

    // Workout Sessions
    getWorkoutSessions() {
        return this.get(this.keys.WORKOUT_SESSIONS, []);
    }

    saveWorkoutSessions(sessions) {
        return this.set(this.keys.WORKOUT_SESSIONS, sessions);
    }

    getWorkoutSessionById(id) {
        const sessions = this.getWorkoutSessions();
        return sessions.find(s => sameId(s.id, id));
    }

    saveWorkoutSession(session) {
        const sessions = this.getWorkoutSessions();
        // sameId: a string/number id mismatch here would append a DUPLICATE
        // session instead of updating the existing one.
        const index = sessions.findIndex(s => sameId(s.id, session.id));

        if (index >= 0) {
            sessions[index] = session;
        } else {
            sessions.push(session);
        }

        return this.saveWorkoutSessions(sessions);
    }

    deleteWorkoutSession(id) {
        const sessions = this.getWorkoutSessions();
        const filtered = sessions.filter(s => !sameId(s.id, id));
        return this.saveWorkoutSessions(filtered);
    }

    getWorkoutSessionsByDateRange(startDate, endDate) {
        const sessions = this.getWorkoutSessions();
        return sessions.filter(s => {
            const sessionDate = new Date(s.date);
            return sessionDate >= new Date(startDate) && sessionDate <= new Date(endDate);
        });
    }

    getWorkoutSessionsByExercise(exerciseId) {
        const sessions = this.getWorkoutSessions();
        return sessions.filter(s =>
            s.exercises.some(e => sameId(e.exerciseId, exerciseId))
        );
    }

    // Settings
    getSettings() {
        return this.get(this.keys.SETTINGS, null);
    }

    saveSettings(settings) {
        return this.set(this.keys.SETTINGS, settings);
    }

    // Achievements
    getAchievements() {
        return this.get(this.keys.ACHIEVEMENTS, []);
    }

    saveAchievements(achievements) {
        return this.set(this.keys.ACHIEVEMENTS, achievements);
    }

    // Measurements
    getMeasurements() {
        return this.get(this.keys.MEASUREMENTS, []);
    }

    saveMeasurements(measurements) {
        return this.set(this.keys.MEASUREMENTS, measurements);
    }

    // Custom Exercises
    getCustomExercises() {
        return this.get(this.keys.CUSTOM_EXERCISES, []);
    }

    saveCustomExercises(exercises) {
        return this.set(this.keys.CUSTOM_EXERCISES, exercises);
    }

    addCustomExercise(exercise) {
        const exercises = this.getCustomExercises();
        exercises.push(exercise);
        return this.saveCustomExercises(exercises);
    }

    deleteCustomExercise(id) {
        const exercises = this.getCustomExercises();
        const filtered = exercises.filter(e => !sameId(e.id, id));
        return this.saveCustomExercises(filtered);
    }

    // Stored-data schema version (utils/data-migrations.js)
    getDataVersion() {
        const raw = this.get(this.keys.DATA_VERSION, 0);
        const n = Number(raw);
        return Number.isFinite(n) ? n : 0;
    }

    saveDataVersion(version) {
        return this.set(this.keys.DATA_VERSION, Number(version) || 0);
    }

    /**
     * The measurement-units decision record.
     * `{ status: 'unresolved'|'resolved', choice, resolvedAt }`.
     */
    getMeasurementUnits() {
        const raw = this.get(this.keys.MEASUREMENT_UNITS, null);
        return raw && typeof raw === 'object' ? raw : null;
    }

    saveMeasurementUnits(record) {
        return this.set(this.keys.MEASUREMENT_UNITS, record);
    }

    /** True once the user has answered; the question is then never re-asked. */
    measurementUnitsResolved() {
        return this.getMeasurementUnits()?.status === 'resolved';
    }

    /**
     * True while the question has been asked and not answered. Persisted
     * because the evidence that made the measurements ambiguous is gone once
     * the damaged sessions are repaired, and without this a later scan decides
     * them for the user (see reconcileUnits in utils/data-migrations.js).
     */
    measurementUnitsOwed() {
        return this.getMeasurementUnits()?.status === 'unresolved';
    }

    /** Rollback copy taken immediately before measurements are rewritten. */
    saveMeasurementsBackup(measurements) {
        return this.set(this.keys.MEASUREMENTS_BACKUP, {
            takenAt: new Date().toISOString(),
            measurements,
        });
    }

    getMeasurementsBackup() {
        return this.get(this.keys.MEASUREMENTS_BACKUP, null);
    }

    // Measurement goals
    getMeasurementGoals() {
        return this.get(this.keys.MEASUREMENT_GOALS, {});
    }

    saveMeasurementGoals(goals) {
        return this.set(this.keys.MEASUREMENT_GOALS, goals);
    }

    // Active Workout (in-progress workout that can be resumed)
    getActiveWorkout() {
        return this.get(this.keys.ACTIVE_WORKOUT, null);
    }

    saveActiveWorkout(workoutData) {
        return this.set(this.keys.ACTIVE_WORKOUT, workoutData);
    }

    clearActiveWorkout() {
        return this.remove(this.keys.ACTIVE_WORKOUT);
    }

    hasActiveWorkout() {
        return this.getActiveWorkout() !== null;
    }

    // Current schema version. Bump whenever a model gains/changes a field
    // that older exports won't have. Migrations run by `migrateImport()`
    // upgrade older payloads in place; current version always returned by
    // `exportAllData()`.
    static get SCHEMA_VERSION() { return '2.0'; }

    // Data Management
    exportAllData() {
        return {
            app: 'gym-tracker',
            programs: this.getPrograms(),
            sessions: this.getWorkoutSessions(),
            settings: this.getSettings(),
            achievements: this.getAchievements(),
            customExercises: this.getCustomExercises(),
            measurements: this.getMeasurements(),
            activeProgram: this.get(this.keys.ACTIVE_PROGRAM),
            measurementGoals: this.getMeasurementGoals(),
            warmupSettings: this.get(this.keys.WARMUP_SETTINGS),
            programOrder: this.getProgramOrder(),
            programSort: this.getProgramSort(),
            exportDate: new Date().toISOString(),
            version: StorageService.SCHEMA_VERSION
        };
    }

    /**
     * Run schema migrations on an imported payload, in order, until the
     * payload's `version` field matches the current SCHEMA_VERSION. Each
     * migrator is a pure function `(data) => upgradedData` and bumps the
     * version field. Unknown / future versions are passed through with
     * a warning so importing a newer export from a more recent build
     * doesn't lose user data — at worst it ignores fields it can't read.
     */
    migrateImport(data) {
        if (!data || typeof data !== 'object') return data;
        // Migrators write into their input, so work on a private copy: the
        // docstring promises pure `(data) => upgradedData` semantics and a
        // caller holding onto its payload must not see it rewritten.
        data = structuredClone(data);
        let cur = data.version || '1.0';

        // Migrators registry. Keys are the FROM version; each function
        // upgrades to the next version and updates the version field.
        const migrators = {
            '1.0': (d) => {
                // 1.0 → 2.0: add stable `slot` to every set (positional
                // fallback) and add `soundAlerts`/`vibrationAlerts` to
                // settings if missing. Both fields were added quietly in
                // earlier releases without bumping the export version.
                if (Array.isArray(d.sessions)) {
                    d.sessions.forEach(s => {
                        (s.exercises || []).forEach(ex => {
                            (ex.sets || []).forEach((set, i) => {
                                if (set.slot == null) set.slot = i;
                            });
                        });
                    });
                }
                if (d.settings && typeof d.settings === 'object') {
                    if (d.settings.soundAlerts === undefined) d.settings.soundAlerts = true;
                    if (d.settings.vibrationAlerts === undefined) d.settings.vibrationAlerts = true;
                }
                d.version = '2.0';
                return d;
            },
        };

        let safety = 0;
        while (cur !== StorageService.SCHEMA_VERSION) {
            if (safety++ > 10) {
                console.warn(`Aborting migration loop at version ${cur}`);
                break;
            }
            const migrate = migrators[cur];
            if (!migrate) {
                console.warn(`No migrator for version ${cur}; importing as-is.`);
                break;
            }
            data = migrate(data);
            cur = data.version || cur;
        }
        return data;
    }

    /** The current contents of every importable store, as one snapshot. */
    snapshotStores() {
        return {
            programs: this.getPrograms(),
            sessions: this.getWorkoutSessions(),
            settings: this.getSettings(),
            achievements: this.getAchievements(),
            customExercises: this.getCustomExercises(),
            measurements: this.getMeasurements(),
            activeProgram: this.get(this.keys.ACTIVE_PROGRAM),
            // Raw reads (null when never stored), so writing a snapshot back
            // never materialises a default the user did not have.
            measurementGoals: this.get(this.keys.MEASUREMENT_GOALS),
            warmupSettings: this.get(this.keys.WARMUP_SETTINGS),
            programOrder: this.get(this.keys.PROGRAM_ORDER),
            programSort: this.get(this.keys.PROGRAM_SORT),
        };
    }

    /**
     * Write a full snapshot back over the stores. Used by both import modes.
     *
     * Returns false if ANY store failed to write. `set()` has always reported
     * failure honestly and every caller here used to throw the boolean away,
     * so an import that wrote nothing (quota exhausted, Safari private mode,
     * storage evicted) still reported "Imported: N workouts" and the user
     * believed their backup had been restored.
     */
    writeStores(snapshot) {
        const results = [
            this.savePrograms(snapshot.programs || []),
            this.saveWorkoutSessions(snapshot.sessions || []),
            snapshot.settings ? this.saveSettings(snapshot.settings) : true,
            this.saveAchievements(snapshot.achievements || []),
            this.saveCustomExercises(snapshot.customExercises || []),
            this.saveMeasurements(snapshot.measurements || []),
            snapshot.activeProgram
                ? this.set(this.keys.ACTIVE_PROGRAM, snapshot.activeProgram)
                : this.remove(this.keys.ACTIVE_PROGRAM),
            ...[
                [this.keys.MEASUREMENT_GOALS, snapshot.measurementGoals],
                [this.keys.WARMUP_SETTINGS, snapshot.warmupSettings],
                [this.keys.PROGRAM_ORDER, snapshot.programOrder],
                [this.keys.PROGRAM_SORT, snapshot.programSort],
            ].map(([key, value]) => (value == null ? true : this.set(key, value))),
        ];
        return results.every((ok) => ok !== false);
    }

    /**
     * Import a payload.
     *
     * `mode` is REQUIRED to be meaningful, and defaults to MERGE - the
     * behaviour the dialog has always promised. REPLACE is the explicit
     * restore-a-backup path and is the ONLY way an import can remove data
     * the file does not contain (GT-02).
     *
     * Returns { ok, mode, before, after, repairs } so the caller can report
     * what actually changed instead of guessing. `repairs` lists the field
     * level fixes the sanitiser applied (utils/import-sanitize.js); every
     * entry path (file import, backup restore) goes through it here, and
     * nothing is persisted before it has run.
     */
    importAllData(data, { mode = IMPORT_MODES.MERGE } = {}) {
        try {
            const sanitized = sanitizeImportData(this.migrateImport(data));
            const payload = sanitized.data;
            const repairs = sanitized.repairs;
            const before = this.snapshotStores();

            if (mode === IMPORT_MODES.REPLACE) {
                // A replace still only touches stores the file actually
                // carries; a "programs only" backup must not silently erase a
                // history it says nothing about.
                const after = {
                    programs: Array.isArray(payload.programs) ? payload.programs : before.programs,
                    sessions: Array.isArray(payload.sessions) ? payload.sessions : before.sessions,
                    settings: payload.settings || before.settings,
                    achievements: Array.isArray(payload.achievements) ? payload.achievements : before.achievements,
                    customExercises: Array.isArray(payload.customExercises)
                        ? payload.customExercises : before.customExercises,
                    measurements: Array.isArray(payload.measurements) ? payload.measurements : before.measurements,
                    activeProgram: payload.activeProgram || null,
                    measurementGoals: isPlainObject(payload.measurementGoals)
                        ? payload.measurementGoals : before.measurementGoals,
                    warmupSettings: isPlainObject(payload.warmupSettings)
                        ? payload.warmupSettings : before.warmupSettings,
                    programOrder: Array.isArray(payload.programOrder) ? payload.programOrder : before.programOrder,
                    programSort: typeof payload.programSort === 'string' ? payload.programSort : before.programSort,
                };
                return this.commitImport(mode, before, after, repairs, payload);
            }

            const after = mergeImportedData(before, payload);
            return this.commitImport(IMPORT_MODES.MERGE, before, after, repairs, payload);
        } catch (error) {
            console.error('Error importing data:', error);
            return { ok: false, mode, before: null, after: null, repairs: [] };
        }
    }

    /**
     * Write an import's result, all or nothing. writeStores goes store by
     * store, so a write refused part-way (storage full) used to leave the
     * stores before it imported and the ones after it not, behind a "Failed
     * to import data" toast. Every key an import can write is now put back
     * exactly as it was stored (or removed, if it was absent) when any write
     * fails.
     *
     * A rescue backup (the storage-full banner's download) also carries the
     * in-progress workout as `activeWorkout`. It is restored so Resume offers
     * it, but only when this device has no unfinished workout of its own and
     * the file's sessions do not already hold it as finished: an import never
     * replaces a live workout and never brings a finished one back.
     */
    commitImport(mode, before, after, repairs, payload) {
        // The rollback restores the stored STRINGS, not `before`: writeStores
        // skips a null value, so writing `before` back would leave in place
        // every key this device never had (goals, warm-up, program order and
        // sort) that the file had just written.
        const keys = [
            this.keys.PROGRAMS, this.keys.WORKOUT_SESSIONS, this.keys.SETTINGS, this.keys.ACHIEVEMENTS,
            this.keys.CUSTOM_EXERCISES, this.keys.MEASUREMENTS, this.keys.ACTIVE_PROGRAM,
            this.keys.MEASUREMENT_GOALS, this.keys.WARMUP_SETTINGS, this.keys.PROGRAM_ORDER, this.keys.PROGRAM_SORT,
        ];
        const stored = keys.map((k) => [k, localStorage.getItem(k)]);
        if (!this.writeStores(after)) {
            for (const [k, v] of stored) {
                try {
                    // untouched keys are left alone: a write here is a sync write
                    if (localStorage.getItem(k) === v) continue;
                    if (v === null) localStorage.removeItem(k);
                    else localStorage.setItem(k, v);
                } catch (error) {
                    console.error(`Could not restore ${k} after a failed import:`, error);
                }
            }
            return { ok: false, mode, before, after, repairs, storageFull: true };
        }
        let restoredWorkout = false;
        const incoming = payload && payload.activeWorkout;
        if (incoming && !hasRecoverableWorkout(this.getActiveWorkout())) {
            const cleaned = readableActiveWorkout(sanitizeImportData({ sessions: [incoming] }).data.sessions?.[0]);
            const finished = cleaned && (after.sessions || []).some((s) => sameId(s && s.id, cleaned.id));
            if (cleaned && !finished) restoredWorkout = this.saveActiveWorkout(cleaned) !== false;
        }
        return { ok: true, mode, before, after, repairs, storageFull: false, restoredWorkout };
    }

    clearAllData() {
        Object.values(this.keys).forEach(key => {
            this.remove(key);
        });
        return true;
    }

    /**
     * Keys another tab can change under us and that the app holds in
     * memory. The lock and the active workout are deliberately absent: the
     * workout view owns those through the lock protocol, not a re-read.
     */
    get tabSyncKeys() {
        const k = this.keys;
        return [k.PROGRAMS, k.PROGRAM_ORDER, k.PROGRAM_SORT, k.WORKOUT_SESSIONS, k.SETTINGS,
            k.ACHIEVEMENTS, k.ACTIVE_PROGRAM, k.CUSTOM_EXERCISES, k.MEASUREMENTS, k.MEASUREMENT_GOALS];
    }

    // Backup/Restore
    createBackup() {
        const backup = this.exportAllData();
        backup.backupDate = new Date().toISOString();
        return backup;
    }

    /** A backup restore is a REPLACE by definition. */
    restoreBackup(backup) {
        return this.importAllData(backup, { mode: IMPORT_MODES.REPLACE });
    }
}

// Singleton instance
export const storageService = new StorageService();
