// App-wide storage sync initialization
// Integrates with existing Firebase Auth in main.js
//
// This file also owns site-wide account deletion (bottom of the file). It
// lives here rather than in its own module because APP_SYNC_CONFIG below is
// the only list of app namespaces in the project, and deletion has to walk
// exactly that list: a second copy would silently stop covering the next app
// somebody adds.

import {
  startStorageSync,
  stopSync,
  stopAllSyncs,
  getSyncStatus,
  getGlobalSyncStatus,
  eraseCloudData,
  eraseArenaIdentity,
  eraseAccountProfile,
  eraseRivalNetworkIdentity,
  eraseScheduledPredictions,
  registerLocalNamespaces,
  beginAccountDeletion,
  endAccountDeletion,
  isAccountDeletionLatched,
  clearAbandonedAccountDeletion,
  settleBeforeAccountDeletion,
  confirmCloudDataErased,
  forgetAccountLocalState,
  bumpOwnershipEpochs
} from './storage-sync-robust.js';
// Exports added after the engine's first release are read through the
// namespace, never as named imports: a named import the served engine lacks
// (a browser holding a cached older storage-sync-robust.js, or the suite's
// before-PR-#697 device) fails this whole module at link time, and every
// app's sync with it. A namespace member that is missing is just undefined.
import * as syncEngine from './storage-sync-robust.js';
import {
  withSecondFactor,
  SECOND_FACTOR_REQUIRED,
  MFA_ERROR_MESSAGES,
  tokenHasSecondFactor
} from '../assets/js/account-security-core.mjs';

// Auth SDK, same pinned URL firebase-config.js uses, so this resolves to the
// same module instance and the same initialised auth registry. We import the
// three functions rather than going through window.firebaseAuth because the
// adapter there deliberately exposes only the everyday surface (sign in, sign
// up, reset, sign out); account deletion is not everyday.
import {
  deleteUser,
  reauthenticateWithCredential,
  EmailAuthProvider,
  getMultiFactorResolver,
  TotpMultiFactorGenerator,
  multiFactor
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";

// Track active syncs
let activeSyncs = [];

// App namespace and localStorage key mappings
const APP_SYNC_CONFIG = {
  'mario-kart': {
    namespace: 'marioKartApp',
    keys: [
      // Base keys (MK8 Deluxe)
      'marioKartRaces',           // Main race data (mk8d)
      'marioKartPlayerNames',     // Player names (mk8d)
      'marioKartPlayerSymbols',   // Player symbols (mk8d) 
      'marioKartPlayerIcons',     // Player icons (mk8d)
      'marioKartPlayerCount',     // Number of players (mk8d)
      'marioKartAutoBackup',      // Backup data (mk8d)
      
      // Mario Kart World keys (mkworld)
      'marioKartWorldRaces',      // Main race data (mkworld)
      'marioKartWorldPlayerNames', // Player names (mkworld)
      'marioKartWorldPlayerSymbols', // Player symbols (mkworld)
      'marioKartWorldPlayerIcons', // Player icons (mkworld)
      'marioKartWorldPlayerCount', // Number of players (mkworld)
      'marioKartWorldAutoBackup', // Backup data (mkworld)
      
      // Shared keys
      'selectedGameVersion'       // Game version (mk8d/mkworld)
      // Not synced: sidebar open/closed is device-local UI state, and the
      // undo/redo stack lives in memory only (never written to storage).
    ],
    // The auto-backups copy keys that are synced (and record-merged) in their
    // own right, and every open tab rewrites them every 10 minutes with a new
    // backupDate, so two devices disagree on them routinely. As 'auto' that
    // was a conflict banner plus a full copy of the race log kept as a
    // recovery copy; nothing in them is the user's own input.
    policies: {
      marioKartAutoBackup: 'derived',
      marioKartWorldAutoBackup: 'derived'
    }
  },
  
  'football-h2h': {
    namespace: 'footballH2HApp',
    keys: [
      'footballH2HGames',         // Main game data
      'footballH2HPlayers',       // Player data
      'footballH2HPlayerIcons',   // Player icons
      'footballH2HAutoBackup'     // Backup data
    ],
    // Same reasoning as the Mario Kart backups above.
    policies: {
      footballH2HAutoBackup: 'derived'
    }
  },

  'fpl-planner': {
    namespace: 'fplPlannerApp',
    keys: [
      'fplPlannerTeamId',         // The linked FPL entry (team) id, as a string
      'fplPlannerSettings',       // Planner preferences (horizon, risk profile, last view)
      'fplPlannerPlanHistory',    // Per-gameweek plan versions with timestamps, capped
      'fplPlannerSquadSnapshot'   // Last known squad state, so the app can boot instantly
      // The bulk FPL data cache ('fpl-planner:cache:*' - bootstrap, fixtures,
      // projections) is deliberately NOT synced: it is large, derivable from the
      // public API, and byte-for-byte identical for every user, so syncing it
      // would cost Firestore quota for nothing. Same reasoning as the
      // trip-planner geocode cache below.
    ]
  },

  'gym-tracker': {
    namespace: 'gymTrackerApp',
    keys: [
      'gymTrackerPrograms',       // Workout programs
      'gymTrackerProgramOrder',   // User's custom program ordering
      'gymTrackerProgramSort',    // Program sort preference (custom / name / etc.)
      'gymTrackerSessions',       // Workout sessions/history
      'gymTrackerSettings',       // User settings
      'gymTrackerAchievements',   // Unlocked achievements
      'gymTrackerActiveProgram',  // Currently active program ID
      'gymTrackerCustomExercises', // User-created custom exercises
      'gymTrackerMeasurements',   // Body measurements log
      'gymTrackerMeasurementGoals', // Measurement target values + direction
      'gymTrackerWarmupSettings', // Warm-up ramp preferences (threshold, ramp rows)
      // Which stored-data migrations have run (apps/gym-tracker/js/utils/
      // data-migrations.js). It MUST sync: the unit migration rewrites stored
      // weights once, and a second device that never learned it had already
      // happened would convert the already-converted data again. No user data
      // of its own - a single integer.
      'gymTrackerDataVersion',
      // The user's answer to the one-time "which units were your existing
      // measurements entered in?" question. Syncs so a second device never
      // asks again; it is a single string choice plus a timestamp, no
      // measurement values of its own. (The rollback copy that repair writes,
      // gymTrackerMeasurementsBackup, is deliberately NOT synced.)
      'gymTrackerMeasurementUnits'
    ]
  },

  // App key + URL path are 'rising-shows' (rebranded from 'rising-seasons').
  // The Firestore namespace and the 'rising-seasons:*' localStorage keys are
  // deliberately kept at their legacy values so signed-in users' already-synced
  // data (watched shows, grid/list preference) carries over the rename instead
  // of being orphaned under a fresh namespace. app.js keeps STORAGE_NS the same
  // for the same reason.
  'rising-shows': {
    namespace: 'risingSeasonsApp',
    keys: [
      'rising-seasons:watched',     // Set of watched (seriesId, season) keys
      'rising-seasons:compare'      // Compare-overlay series ids (insertion order)
    ]
  },

  'maptap-rivals': {
    namespace: 'maptapRivalsApp',
    keys: [
      'maptapRivalsRivals',         // Rival list (id, name, color, icon, maptapUsername, createdAt)
      'maptapRivalsGames',          // All daily games (id, rivalId, date, myScore, theirScore, note)
      'maptapRivalsDays',           // Day-global puzzle geography: { 'YYYY-MM-DD': City[5] }, normalised out of the game log
      'maptapRivalsPredictionSnapshots', // Pre-game prediction snapshots: { 'YYYY-MM-DD@takenAt': predicted rounds, total, place per player key }
      'maptapRivalsMe',             // Owner display name
      'maptapRivalsMyIcon',         // Owner avatar icon (emoji from ICONS palette)
      'maptapRivalsMyMapTap',       // Your maptap.gg username (for syncing)
      'maptapRivalsMyProfile',      // Verified profile snapshot (nickname/joinDate/avg/best)
      'maptapRivalsSettings',       // UI prefs (last-selected rival, etc.)
      'maptapRivalsSelectedRivalId' // Currently focused rival on detail view
    ],
    // Values this app can rebuild, so a disagreement about them is resolved
    // deterministically but is never worth a recovery copy or a message to
    // the user: the profile snapshot is re-fetched from maptap.gg on the
    // next sync, and the other two are which rival the UI was looking at.
    // The rival list, the game log and the day geography are NOT here -
    // those are the user's data and conflict normally.
    policies: {
      maptapRivalsMyProfile: 'derived',
      maptapRivalsSettings: 'derived',
      maptapRivalsSelectedRivalId: 'derived'
    }
  },

  'trip-planner': {
    namespace: 'tripPlannerApp',
    keys: [
      'trip-planner:v1',            // All trips + items (the entire planner state)
      'trip-planner:timefmt',       // 12 / 24-hour time display preference
      'trip-planner:distunit',      // Miles / kilometers distance display preference
      'trip-planner:tempunit'       // Celsius / Fahrenheit temperature display preference
      // trip-planner:geo:v3 (geocode cache) deliberately NOT synced:
      // large, derivable, and device-local by nature.
    ]
  }
};

// Preferences shared by every app. Kept beside APP_SYNC_CONFIG (rather than
// inline in initAppSync, where it used to live) so that "every namespace this
// account owns" has one definition, which both the sync start-up and the
// account deletion below read.
const GLOBAL_SYNC_CONFIG = {
  namespace: 'globalPrefs',
  keys: ['theme']
};

// Every namespace and its keys, registered with the engine at load, signed in
// or not (the account boundary, 2026-09-12 audit S-2 and S-4). It records which
// account the data this page loaded belongs to, so a page that loaded one
// account's data never syncs it for another, and it lets a write made while
// signed out be told apart from an app's own defaults at the first sign-in.
registerLocalNamespaces([
  ...Object.values(APP_SYNC_CONFIG).map(({ namespace, keys }) => ({ namespace, keys })),
  { namespace: GLOBAL_SYNC_CONFIG.namespace, keys: GLOBAL_SYNC_CONFIG.keys }
]);

// Set when an account deletion failed part-way on THIS page. Its message says
// syncing has stopped and a reload resumes it, so sync stays off here until
// then; other tabs and a reload are unaffected.
let syncStoppedByFailedDeletion = false;

/**
 * Initialize sync for all apps based on current page
 * Call this when user signs in
 */
export async function initAppSync() {
  // Persistence is configured at initializeFirestore() time in
  // firebase-config.js (persistentLocalCache + persistentMultipleTabManager),
  // so there is nothing to enable here: the import this function used to
  // make has been retired along with the no-op firebase-persistence shim.
  //
  // DO NOT stopAllSyncs() here. This function runs on every delivery of the
  // auth state, and firebase-config.js re-fans its listeners whenever ANY
  // other shevato tab finishes loading a page, so a user with two tabs open
  // re-enters this function constantly. Tearing every namespace down first
  // defeated the same-user shortcut in _startSyncForUser (it can only skip
  // the rebuild when the sync is still there to be kept), and worse,
  // stopSync() clears the debounced write timer and deletes the pending
  // queue: an edit made in the last 500 ms was dropped on the floor, and the
  // older remote copy then overwrote it in localStorage and on screen.
  // Restarting is now idempotent, and only namespaces this page no longer
  // wants are stopped.

  if (syncStoppedByFailedDeletion) return 0;
  // Account deletion latch (audit S-5): a deletion running in any tab, or
  // finished, means nothing starts for that account. The engine refuses too;
  // this is where an ABANDONED deletion (its tab closed) is recognised and
  // cleared, so it cannot disable sync for good.
  const signedIn = typeof window !== 'undefined' ? window.firebaseAuth?.getCurrentUser?.() : null;
  if (signedIn && signedIn.uid && isAccountDeletionLatched(signedIn.uid)) {
    if (!(await clearAbandonedAccountDeletion(signedIn.uid))) return 0;
  }

  // Determine which app we're in based on URL
  const currentPath = window.location.pathname;
  let currentApp = null;
  
  if (currentPath.includes('/mario-kart/')) {
    currentApp = 'mario-kart';
  } else if (currentPath.includes('/football-h2h/')) {
    currentApp = 'football-h2h';
  } else if (currentPath.includes('/fpl-planner/')) {
    currentApp = 'fpl-planner';
  } else if (currentPath.includes('/gym-tracker/')) {
    currentApp = 'gym-tracker';
  } else if (currentPath.includes('/maptap-rivals/')) {
    currentApp = 'maptap-rivals';
  } else if (currentPath.includes('/rising-shows/')) {
    currentApp = 'rising-shows';
  } else if (currentPath.includes('/trip-planner/')) {
    currentApp = 'trip-planner';
  }

  // Only sync the current app's namespace plus shared global prefs.
  //
  // Previously every app page also opened Firestore listeners + ran initial
  // merges for the other two apps "so they're ready when user navigates."
  // Navigation between apps is a full page load (each app is a separate
  // static HTML), so the warm-cache argument doesn't hold — those listeners
  // were just extra Firestore reads, extra bandwidth, and an extra race
  // against the UI on every gym/football/mario-kart page load.
  const wanted = [];
  if (currentApp && APP_SYNC_CONFIG[currentApp]) {
    wanted.push({ app: currentApp, config: APP_SYNC_CONFIG[currentApp] });
  }
  // Sync global/shared preferences if on any app page
  if (currentApp) {
    wanted.push({ app: 'global', config: GLOBAL_SYNC_CONFIG });
  }

  // Stop only what this page no longer wants (in practice nothing, since the
  // app is decided by the URL and the URL does not change without a reload;
  // it matters after a sign-out/sign-in as a different user).
  const wantedNamespaces = new Set(wanted.map((w) => w.config.namespace));
  for (const entry of activeSyncs) {
    const ns = entry.sync?.namespace || entry.namespace;
    if (ns && !wantedNamespaces.has(ns)) stopSync(ns);
  }

  activeSyncs = wanted.map(({ app, config }) => ({
    app,
    namespace: config.namespace,
    // Idempotent: _startSyncForUser returns the existing handle untouched
    // when the user, namespace and key set all match, so a repeat call
    // neither re-attaches the listener nor disturbs a pending write.
    sync: startStorageSync({
      namespace: config.namespace,
      keys: config.keys,
      // Per-key conflict policy, optional. Absent, every key is 'auto',
      // which is what every namespace had before policies existed.
      policies: config.policies
    })
  }));

  return activeSyncs.length;
}

/**
 * Stop all app syncs (call on sign out)
 */
export function stopAppSync() {
  stopAllSyncs();
  activeSyncs = [];
}

/**
 * Get sync status for debugging
 */
export function getAppSyncStatus() {
  return {
    activeCount: activeSyncs.length,
    activeSyncs: activeSyncs.map(s => ({ 
      app: s.app, 
      status: getSyncStatus(s.sync?.namespace || s.app + 'App') 
    })),
    global: getGlobalSyncStatus()
  };
}

// Accounts whose two-step record was checked on this page from a
// second-factor session (once each).
const accountSecurityChecked = new Map();

/**
 * Repair a factor left without its record (ensureAccountSecurity says how
 * that happens): a session that
 * signed in with a second factor, on an account the server says has one,
 * makes sure accountSecurity/{uid} exists (storage-sync-robust.js,
 * ensureAccountSecurity). Sessions without the claim (everyone without
 * two-step verification) return before any request.
 */
export function repairAccountSecurity(user) {
  if (!user || user.isAnonymous || typeof user.getIdTokenResult !== 'function') return Promise.resolve(false);
  if (typeof syncEngine.ensureAccountSecurity !== 'function') return Promise.resolve(false);
  if (accountSecurityChecked.has(user.uid)) return accountSecurityChecked.get(user.uid);
  const run = (async () => {
    const { claims } = await user.getIdTokenResult();
    // Not remembered: the same page may sign in again WITH a code (or enroll
    // in the Security window), and that session must be checked then.
    if (!tokenHasSecondFactor(claims)) { accountSecurityChecked.delete(user.uid); return false; }
    await user.reload();
    return syncEngine.ensureAccountSecurity(multiFactor(user).enrolledFactors.length);
  })();
  accountSecurityChecked.set(user.uid, run);
  // A failed check (offline, say) runs again on the next auth delivery.
  run.catch(() => accountSecurityChecked.delete(user.uid));
  return run;
}

/**
 * Integration hook - call this from main.js auth state handler
 * This integrates with your existing Firebase Auth system
 */
export function setupAppSyncIntegration() {
  // A deletion latch cleared in another tab (that deletion failed, or its tab
  // was closed): sync can start again for an account that still exists.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (!event || event.key !== 'shevato:sync-deletion') return;
      const user = window.firebaseAuth?.getCurrentUser?.();
      if (!user || isAccountDeletionLatched(user.uid)) return;
      initAppSync().catch(() => { /* the auth listener reports start failures */ });
    });
  }

  // Wait for Firebase Auth to be available
  const waitForAuth = () => {
    if (window.firebaseAuth && window.firebaseAuth.isAvailable()) {
      // Hook into existing auth state changes
      window.firebaseAuth.onAuthStateChange((user) => {
        if (user) {
          repairAccountSecurity(user).catch((error) => {
            console.warn('Two-step record check failed:', error?.code || 'unknown');
          });
          initAppSync().catch(error => {
            console.error('❌ App sync initialization failed:', error);
            // Broadcast so per-app UI (sync-status pill, banner) can show
            // "sync offline" instead of silently letting writes accumulate
            // in localStorage with no path to Firestore.
            window.dispatchEvent(new CustomEvent('appSyncFailed', {
              detail: { message: error?.message || String(error) }
            }));
          });
        } else {
          stopAppSync();
        }
      });
    } else {
      // Retry if Firebase Auth not ready yet
      setTimeout(waitForAuth, 100);
    }
  };
  
  waitForAuth();
}

/* ==========================================================================
   Account deletion
   ==========================================================================
   What this removes, and what it deliberately cannot:

   IN SCOPE. Everything the account owns under users/{uid}, which the
   recursive `match /users/{userId}/{document=**}` rule scopes to that account
   alone: one document per namespace at users/{uid}/apps/{namespace}, plus the
   users/{uid} document itself (Arena keeps its trivia profile in fields ON
   that document, and deleting a document never deletes its subcollections, so
   both halves are needed). Then the opt-in MapTap Rivals network identity,
   which lives in top-level collections but is keyed to this uid and is
   deletable by its owner under the deployed rules. Then the local copy of
   every synced key on this device. Then the Firebase Auth user.

   OUT OF SCOPE, because the security rules forbid the owner from deleting it:
   the Arena global XP leaderboard row (delete is restricted to leaderboard
   admins), head-to-head pair records and Globe Drop daily scores (no delete
   rule at all), and Arena room chat, which is append-only by design and is
   already described as permanent in privacy.html. Multiplayer room documents
   are shared state that outlives any one player. The UI says all of this
   before asking for confirmation, and privacy.html repeats it.
   ========================================================================== */

export const DELETE_CONFIRMATION_WORD = 'DELETE';

/**
 * Every Firestore namespace this account owns, derived from APP_SYNC_CONFIG
 * so a newly added app is covered by deletion the moment it starts syncing.
 * @returns {string[]}
 */
export function getSyncNamespaces() {
  const namespaces = Object.values(APP_SYNC_CONFIG).map(config => config.namespace);
  namespaces.push(GLOBAL_SYNC_CONFIG.namespace);
  return namespaces;
}

/**
 * Every localStorage key that participates in sync, from the same source.
 * @returns {string[]}
 */
export function getSyncedLocalKeys() {
  const keys = new Set();
  for (const config of Object.values(APP_SYNC_CONFIG)) {
    for (const key of config.keys) keys.add(key);
  }
  for (const key of GLOBAL_SYNC_CONFIG.keys) keys.add(key);
  return Array.from(keys);
}

/**
 * The typed confirmation gate. Exported so the UI and the tests agree on what
 * counts, instead of the UI inventing its own check.
 */
export function isDeletionConfirmed(typed) {
  return typeof typed === 'string' && typed.trim() === DELETE_CONFIRMATION_WORD;
}

/**
 * Remove the local copy of every synced key on this device.
 * @returns {string[]} the keys that were actually present and removed.
 */
export function clearSyncedLocalData() {
  const cleared = [];
  for (const key of getSyncedLocalKeys()) {
    if (localStorage.getItem(key) === null) continue;
    localStorage.removeItem(key);
    cleared.push(key);
  }
  return cleared;
}

// Firebase error codes, turned into something a person can act on. The raw
// codes are useless to a user and `auth/requires-recent-login` in particular
// reads like a bug rather than a security measure.
const REAUTH_MESSAGES = {
  'auth/wrong-password': 'That password is not correct. Nothing has been deleted.',
  'auth/invalid-credential': 'That password is not correct. Nothing has been deleted.',
  'auth/invalid-login-credentials': 'That password is not correct. Nothing has been deleted.',
  'auth/missing-password': 'Enter your password to confirm. Nothing has been deleted.',
  'auth/user-mismatch': 'That password belongs to a different account. Nothing has been deleted.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes, then try again. Nothing has been deleted.',
  'auth/network-request-failed': 'Could not reach the server. Check your connection and try again. Nothing has been deleted.'
};

const AUTH_DELETE_MESSAGES = {
  'auth/requires-recent-login': 'Your session is too old to delete the account. Sign out, sign back in, and try again within a few minutes.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes, then try again.',
  'auth/network-request-failed': 'Could not reach the server. Check your connection and try again.'
};

function messageFor(table, error, fallback) {
  return table[error?.code] || fallback;
}

/**
 * Delete this account and the data it owns.
 *
 * Never throws and never reports a success it did not achieve: the caller
 * gets a result object describing exactly how far it got.
 *
 * Ordering is the safety property here. The password is proven BEFORE
 * anything is deleted, because deleteUser() rejects stale sessions with
 * auth/requires-recent-login and finding that out afterwards would leave a
 * live account with its data already gone. Live sync listeners are stopped
 * next, because an attached onSnapshot treats a vanishing document as "the
 * cloud is empty" and re-uploads the local keys, undoing the delete. Data
 * goes before the credential, so a failure part-way through still leaves an
 * account that can sign in and retry rather than orphaned documents that
 * nobody can ever reach again.
 *
 * @param {object} options
 * @param {string} options.confirmation Must equal DELETE_CONFIRMATION_WORD.
 * @param {string} options.password     Current password, for reauthentication.
 * @param {{code?: string, factorUid?: string}} [options.secondFactor]
 *        The authenticator code, for an account with two-step verification.
 *        Without it such an account gets reason 'second-factor-required' and
 *        the authenticators to choose from, and nothing is deleted.
 * @param {object} [options.user]       Override the signed-in user (tests).
 * @returns {Promise<{ok: boolean, reason?: string, message?: string, deleted: string[], failed: Array<{target: string, message: string}>, clearedKeys?: string[]}>}
 */
export async function deleteAccount({ confirmation, password, secondFactor, user } = {}) {
  if (!isDeletionConfirmed(confirmation)) {
    return {
      ok: false,
      reason: 'not-confirmed',
      message: `Type ${DELETE_CONFIRMATION_WORD} to confirm. Nothing has been deleted.`,
      deleted: [],
      failed: []
    };
  }

  const account = user || (typeof window !== 'undefined' && window.firebaseAuth?.getCurrentUser?.()) || null;
  if (!account) {
    return {
      ok: false,
      reason: 'not-signed-in',
      message: 'You are not signed in, so there is no account to delete.',
      deleted: [],
      failed: []
    };
  }
  if (account.isAnonymous) {
    return {
      ok: false,
      reason: 'guest-account',
      message: 'Guest play does not create an account. Clear this browser\'s site data to remove guest state.',
      deleted: [],
      failed: []
    };
  }
  if (typeof password !== 'string' || password === '') {
    return {
      ok: false,
      reason: 'password-required',
      message: 'Enter your password to confirm. Nothing has been deleted.',
      deleted: [],
      failed: []
    };
  }

  try {
    // An account with two-step verification also needs its code here: this
    // is the one place a stolen password could otherwise delete everything.
    await withSecondFactor(
      () => reauthenticateWithCredential(account, EmailAuthProvider.credential(account.email, password)),
      { auth: account.auth, getMultiFactorResolver, TotpMultiFactorGenerator },
      secondFactor || {}
    );
  } catch (error) {
    if (error?.code === SECOND_FACTOR_REQUIRED) {
      return {
        ok: false,
        reason: 'second-factor-required',
        factors: error.factors,
        message: 'Enter the 6-digit code from your authenticator app, then press Delete account again. Nothing has been deleted.',
        deleted: [],
        failed: []
      };
    }
    const mfaMessage = MFA_ERROR_MESSAGES[error?.code];
    return {
      ok: false,
      reason: 'reauth-failed',
      code: error?.code || null,
      message: REAUTH_MESSAGES[error?.code]
        || (mfaMessage ? `${mfaMessage} Nothing has been deleted.` : 'Could not confirm your password. Nothing has been deleted.'),
      deleted: [],
      failed: []
    };
  }

  // THE LATCH, before anything is stopped or deleted (2026-09-12 audit S-5).
  // Stopping this tab's sync was never enough: firebase-config.js re-fans the
  // auth listeners whenever any other tab loads, initAppSync re-attached here
  // or there, and the first snapshot of the now-empty document re-uploaded
  // every local key into the account being deleted. The latch lives in
  // localStorage, so every tab reads it before starting, merging or sending;
  // it survives a reload of any other tab; and it is released in `finally`
  // on every outcome, keeping the account on it only when the auth user is
  // really gone.
  const latchId = beginAccountDeletion(account.uid);
  const outcome = { deleted: false };
  try {
    stopAppSync();
    // A write that left before the latch lands BEFORE the deletes, never after.
    await settleBeforeAccountDeletion();

    const deleted = [];
    const failed = [];

    const targets = getSyncNamespaces().map(namespace => ({
      target: namespace,
      run: () => eraseCloudData(namespace)
    }));
    targets.push({ target: 'account profile', run: eraseAccountProfile });
    targets.push({ target: 'rival network entry', run: eraseRivalNetworkIdentity });
    // Arena's records outside users/{uid} (2026-09-05 audit F18): the public XP
    // leaderboard row and the daily-challenge scores are deleted, the shared
    // head-to-head records are anonymised. Before this, all three survived a
    // full account deletion and privacy.html had to say so.
    targets.push({ target: 'Arena leaderboard and scores', run: eraseArenaIdentity });
    // MapTap Rivals' scheduled predictions live on the site's own server, not
    // in Firestore, so they are deleted through that function, while the auth
    // user still exists to prove who is asking.
    targets.push({ target: 'MapTap Rivals scheduled predictions', run: () => eraseScheduledPredictions() });

    for (const { target, run } of targets) {
      try {
        await run();
        deleted.push(target);
      } catch (error) {
        failed.push({ target, message: error?.message || String(error) });
      }
    }

    // A tab that had not yet seen the latch when it sent a write could have
    // re-created a namespace document after its delete: check every one, and
    // delete any that came back.
    if (failed.length === 0) {
      try {
        await confirmCloudDataErased(getSyncNamespaces());
      } catch (error) {
        failed.push({ target: 'final check of your synced data', message: error?.message || String(error) });
      }
    }

    if (failed.length > 0) {
      syncStoppedByFailedDeletion = true;
      return {
        ok: false,
        reason: 'data-delete-failed',
        // Sync is stopped by this point, so the page is no longer writing to the
        // cloud. Say that rather than leaving the user on a silently dead tab.
        message: `Could not delete: ${failed.map(f => f.target).join(', ')}. Your account is still active and nothing has been stranded, so you can try again. Reload the page to resume syncing.`,
        deleted,
        failed
      };
    }

    // Before the data goes: a page still loading registers late (the sync
    // modules load async) and must learn that what its apps read has moved.
    bumpOwnershipEpochs(getSyncNamespaces());
    const clearedKeys = clearSyncedLocalData();
    // This account's ownership stamps, parked copies and signed-out provenance
    // on this device describe an account that is about to stop existing.
    forgetAccountLocalState(account.uid, getSyncNamespaces(), getSyncedLocalKeys());

    // The two-step marker last, right before the account itself: with the
    // data already gone it protects nothing, and while any data remained it
    // had to stay. A failure leaves a marker that only names this uid.
    try {
      if (typeof syncEngine.eraseAccountSecurity === 'function') await syncEngine.eraseAccountSecurity();
    } catch (error) {
      console.warn('Could not remove the two-step verification marker:', error?.code || 'error');
    }

    try {
      await deleteUser(account);
    } catch (error) {
      syncStoppedByFailedDeletion = true;
      return {
        ok: false,
        reason: 'auth-delete-failed',
        code: error?.code || null,
        message: `${messageFor(AUTH_DELETE_MESSAGES, error, 'Your data was deleted but the account itself could not be removed.')} Your synced data has already been deleted, and syncing has stopped on this page.`,
        deleted,
        failed,
        clearedKeys
      };
    }

    outcome.deleted = true;
    return { ok: true, deleted, failed, clearedKeys };
  } finally {
    endAccountDeletion(account.uid, latchId, outcome);
  }
}

// Auto-initialize if we're on an app page and this script loads
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupAppSyncIntegration);
} else {
  setupAppSyncIntegration();
}