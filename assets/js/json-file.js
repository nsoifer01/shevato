// Shared JSON export/import helpers for every app that backs its data up to a
// file (Football H2H, Gym Tracker, MapTap Rivals, Mario Kart, Trip Planner)
// and for the sync engine's "Download the saved copy".
//
// One file owns what was copied into each app before: the export filename and
// its timestamp, the Blob download, reading a picked file, the empty /
// malformed / wrong-app checks, and the messages for each. The app-specific
// parts (what a payload holds, how it is validated, merge vs replace) stay in
// each app.
//
// Filename convention: <app>[-<data>]-YYYY-MM-DD_HH-mm-ss.json, in the
// viewer's LOCAL time, 24-hour, zero-padded, stamped at the moment of export.
// A second export with the same name in the same page gets "-2", "-3", ...
//
// Loads as a classic <script> (football-h2h, mario-kart, maptap-rivals,
// trip-planner) AND as a side-effect `import` from an ES module (gym-tracker,
// sync-system): it has no import/export statements and publishes itself on
// globalThis, so both forms work in a browser, and `require()` works under
// node --test. The first copy to run wins, so a page that loads it both ways
// shares one instance (and one same-second counter).
(function () {
    'use strict';

    var root = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
    if (root.ShevatoJsonFile) {
        if (typeof module !== 'undefined' && module.exports) module.exports = root.ShevatoJsonFile;
        return;
    }

    // Every app by its URL slug (apps/<slug>/), with the name messages use.
    // Five write their own JSON exports; every app can write the sync engine's
    // recovery copy ("Download the saved copy"), and "shevato" names that copy
    // on a page outside apps/. A slug not listed here is refused by
    // exportFilename, so a typo cannot ship a misnamed file.
    var APPS = {
        'arena': 'Arena',
        'football-h2h': 'Football H2H',
        'fpl-planner': 'FPL Planner',
        'gym-tracker': 'Gym Tracker',
        'maptap-rivals': 'MapTap Rivals',
        'mario-kart': 'Mario Kart',
        'rising-shows': 'Rising Shows',
        'trip-planner': 'Trip Planner',
        'shevato': 'Shevato',
    };

    // The data part of a filename is cut to this many characters (at a word
    // boundary when there is one), so a long trip name cannot push a path past
    // what Windows Explorer handles comfortably.
    var MAX_DATA_PART = 60;

    // A file larger than this is refused before it is read: every app keeps its
    // data in localStorage, which holds about 5 MB, so nothing this size could
    // be stored anyway, and reading it would only freeze the tab.
    var MAX_FILE_BYTES = 25 * 1024 * 1024;

    function pad2(n) { return (n < 10 ? '0' : '') + n; }

    /** Local wall-clock "YYYY-MM-DD_HH-mm-ss" for `date` (default: now). */
    function timestamp(date) {
        // Not `instanceof Date`: a Date from another realm (an iframe, a vm
        // context) fails that check and would silently stamp "now".
        var isDate = Object.prototype.toString.call(date) === '[object Date]';
        var d = (isDate && !isNaN(date.getTime())) ? date : new Date();
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
            + '_' + pad2(d.getHours()) + '-' + pad2(d.getMinutes()) + '-' + pad2(d.getSeconds());
    }

    /**
     * Lowercase, filesystem-safe slug: accents folded to their base letter
     * ("Café" -> "cafe"), anything outside a-z0-9 becomes one hyphen, no
     * leading/trailing hyphen, at most MAX_DATA_PART characters. A name with
     * no Latin letters or digits (e.g. "東京") slugs to '' and the caller's
     * fallback is used instead.
     */
    function slugify(text) {
        if (text === null || text === undefined) return '';
        var s = String(text);
        if (typeof s.normalize === 'function') s = s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
        s = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (s.length > MAX_DATA_PART) {
            var cut = s.slice(0, MAX_DATA_PART);
            var lastHyphen = cut.lastIndexOf('-');
            s = (lastHyphen >= 20 ? cut.slice(0, lastHyphen) : cut).replace(/-+$/g, '');
        }
        return s;
    }

    // Names handed out in the current second, so two exports inside one second
    // do not produce the same name. Reset whenever the stamp moves on.
    var issued = { stamp: '', counts: {} };

    /**
     * The standard export filename.
     *
     * @param {string} app one of the APPS slugs
     * @param {string} [data] what the file holds beyond "everything", e.g. a
     *   trip name or "full-backup". Omitted, empty, or equal to the app slug,
     *   the app name alone describes the file.
     * @param {{fallback?: string, now?: Date}} [options] `fallback` is used
     *   when `data` slugs to nothing (an empty or all-symbol name); `now`
     *   pins the clock for tests.
     */
    function exportFilename(app, data, options) {
        if (!Object.prototype.hasOwnProperty.call(APPS, app)) throw new Error('json-file: unknown app "' + app + '"');
        var opts = options || {};
        var part = slugify(data);
        if (!part && opts.fallback) part = slugify(opts.fallback);
        if (part === app) part = '';
        var stamp = timestamp(opts.now);
        var base = app + (part ? '-' + part : '') + '-' + stamp;
        if (issued.stamp !== stamp) issued = { stamp: stamp, counts: {} };
        var n = (issued.counts[base] || 0) + 1;
        issued.counts[base] = n;
        return base + (n > 1 ? '-' + n : '') + '.json';
    }

    /**
     * Hand `text` to the browser as a file download. Used for JSON and for the
     * apps' other text formats (CSV, ICS, GPX), so every download goes through
     * the same anchor: attached to the document (Firefox ignores a detached
     * anchor's click), and the object URL released only after the click has
     * been handled (revoking it synchronously can cancel the download).
     * Changes no application state. Returns the filename.
     */
    function downloadText(filename, text, mime) {
        var doc = root.document;
        var blob = new Blob([text], { type: mime || 'text/plain' });
        var url = URL.createObjectURL(blob);
        var a = doc.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        (doc.body || doc.documentElement).appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        return filename;
    }

    /** Serialize `data` (2-space indent, as every app always wrote) and download it. */
    function downloadJson(filename, data) {
        return downloadText(filename, JSON.stringify(data, null, 2), 'application/json');
    }

    var MESSAGES = {
        empty: 'That file is empty. Nothing was changed.',
        'too-large': 'That file is too large to be an export from this app. Nothing was changed.',
        unreadable: 'That file could not be read. Nothing was changed.',
        'invalid-json': 'That file is not valid JSON. Nothing was changed.',
        'not-object': 'That file holds JSON, but not an export from this app. Nothing was changed.',
    };

    function fail(reason) { return { ok: false, reason: reason, message: MESSAGES[reason] }; }

    /**
     * Parse the text of a picked file. Pure, so the checks are testable
     * without a File: a UTF-8 byte-order mark is ignored, blank text is
     * "empty", and only a JSON object counts as an export (every app's
     * export is one).
     *
     * @returns {{ok: true, data: object} | {ok: false, reason: string, message: string}}
     */
    function parseJsonText(text) {
        var s = typeof text === 'string' ? text.replace(/^﻿/, '') : '';
        if (!s.trim()) return fail('empty');
        var data;
        try { data = JSON.parse(s); } catch (e) { return fail('invalid-json'); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('not-object');
        return { ok: true, data: data };
    }

    /**
     * Read and parse a picked File. No file (the picker was cancelled)
     * resolves to `{ ok: false, reason: 'cancelled' }` with no message: a
     * cancel is not an error and changes nothing. Never rejects.
     */
    function readJsonFile(file) {
        if (!file) return Promise.resolve({ ok: false, reason: 'cancelled', message: '' });
        if (typeof file.size === 'number' && file.size > MAX_FILE_BYTES) return Promise.resolve(fail('too-large'));
        if (file.size === 0) return Promise.resolve(fail('empty'));
        return new Promise(function (resolve) {
            var reader = new FileReader();
            reader.onload = function (e) {
                var result = e && e.target && e.target.result != null ? e.target.result : reader.result;
                resolve(parseJsonText(typeof result === 'string' ? result : ''));
            };
            reader.onerror = function () { resolve(fail('unreadable')); };
            reader.onabort = function () { resolve(fail('unreadable')); };
            try { reader.readAsText(file); } catch (e) { resolve(fail('unreadable')); }
        });
    }

    var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
    var isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };

    /**
     * Which app wrote this payload: its `app` field when it carries a known
     * one (every export since this file exists), otherwise the shape each
     * app's export has always had. Null when nothing matches, which is left
     * to the app's own validator (a hand-made or partial file).
     */
    function appOf(data) {
        if (!isObj(data)) return null;
        if (typeof data.app === 'string' && own(APPS, data.app) && data.app !== 'shevato') return data.app;
        if (Array.isArray(data.trips) || (isObj(data.trip) && Array.isArray(data.trip.items))) return 'trip-planner';
        if (Array.isArray(data.races)) return 'mario-kart';
        if (Array.isArray(data.rivals)) return 'maptap-rivals';
        if (Array.isArray(data.programs) || Array.isArray(data.sessions)) return 'gym-tracker';
        if (Array.isArray(data.games) && isObj(data.players)) return 'football-h2h';
        return null;
    }

    /**
     * The refusal for a file another app wrote, or null when the file is not
     * recognisably someone else's. Checked before any app-specific
     * validation, so the message names the real problem.
     */
    function wrongAppMessage(data, app) {
        var other = appOf(data);
        if (!other || other === app) return null;
        return 'That file is a ' + APPS[other] + ' export, not a ' + (APPS[app] || app) + ' one. Nothing was changed.';
    }

    var api = {
        APPS: APPS,
        MAX_DATA_PART: MAX_DATA_PART,
        MAX_FILE_BYTES: MAX_FILE_BYTES,
        MESSAGES: MESSAGES,
        timestamp: timestamp,
        slugify: slugify,
        exportFilename: exportFilename,
        downloadText: downloadText,
        downloadJson: downloadJson,
        parseJsonText: parseJsonText,
        readJsonFile: readJsonFile,
        appOf: appOf,
        wrongAppMessage: wrongAppMessage,
    };

    root.ShevatoJsonFile = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
