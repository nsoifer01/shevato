'use strict';

// What a show's ratings say about its run, in the numbers a viewer asks about:
// which season is best, where it turns, whether a season holds up episode to
// episode, which episodes stand out, and whether it gets better as it goes.
// Pure and dependency-free: build-show-pages.js and render-shape-hub.js call
// it, and tests/season-analysis.test.js checks it against hand-worked cases.
//
// Every claim it returns is guarded so it cannot overstate thin data:
// - A season counts only with at least MIN_EPISODES rated episodes and not
//   marked sparse (most of its episodes unrated, match.js seasonCoverage).
// - A season still airing is described but never ranked, compared or judged
//   on its finale: its last episode has not aired.
// - Two averages closer than SAME_WITHIN are "about the same", never ordered.
//   IMDb publishes one decimal; a 0.1 gap between season means is noise.
// - Standout episodes must beat their season average by STANDOUT_MIN AND by
//   two standard deviations, so a volatile season does not flag half its run.
// - Fewer than LOW_VOTES votes on the median episode adds a caveat.
// Episodes are named by number only (S3 E9), never by title: no spoilers.

const MIN_EPISODES = 4;
const SAME_WITHIN = 0.2;
const BIG_CHANGE = 0.3;
const STANDOUT_MIN = 0.7;
const ARC_MIN_EPISODES = 6;
const LOW_VOTES = 100;

const round1 = (x) => Math.round(x * 10) / 10;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
// Population standard deviation: the spread of THIS season's episodes, not an
// estimate for a wider population.
const sd = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

function ratedEpisodes(season) {
  return (season.episodes || []).filter((e) => typeof e.rating === 'number' && Number.isFinite(e.rating));
}

/** Per-season numbers for every season with enough rated episodes. */
function seasonStats(seasons) {
  return (seasons || [])
    .map((s) => {
      const eps = ratedEpisodes(s);
      if (eps.length < MIN_EPISODES || s.sparse === true) return null;
      const ratings = eps.map((e) => e.rating);
      const avg = typeof s.avgRating === 'number' ? s.avgRating : Math.round(mean(ratings) * 100) / 100;
      return {
        season: s.season,
        avg,
        n: eps.length,
        sd: sd(ratings),
        inProgress: s.inProgress === true,
        listedEpisodes: s.listedEpisodes,
        medianVotes: median(eps.map((e) => e.votes || 0)),
        eps,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.season - b.season);
}

function standouts(stats, limit = 3) {
  const out = [];
  for (const st of stats) {
    if (st.n < ARC_MIN_EPISODES) continue;
    const bar = Math.max(STANDOUT_MIN, 2 * st.sd);
    for (const e of st.eps) {
      const diff = e.rating - st.avg;
      if (Math.abs(diff) >= bar) out.push({ season: st.season, episode: e.episode, rating: e.rating, diff: round1(diff) });
    }
  }
  const highs = out.filter((x) => x.diff > 0).sort((a, b) => b.diff - a.diff || a.season - b.season || a.episode - b.episode).slice(0, limit);
  const lows = out.filter((x) => x.diff < 0).sort((a, b) => a.diff - b.diff || a.season - b.season || a.episode - b.episode).slice(0, 2);
  return { highs, lows };
}

/** How one finished season moves from its first third to its last. */
function arc(st) {
  if (st.n < ARC_MIN_EPISODES) return null;
  const k = Math.floor(st.n / 3);
  const ratings = st.eps.map((e) => e.rating);
  const early = mean(ratings.slice(0, k));
  const late = mean(ratings.slice(-k));
  const raw = late - early;
  return { early: round1(early), late: round1(late), delta: round1(raw), direction: raw >= BIG_CHANGE ? 'builds' : raw <= -BIG_CHANGE ? 'fades' : 'steady' };
}

/**
 * The last episode against its season's average; null until it has aired,
 * and null when the season's last LISTED episode has no rating, since the
 * last rated one is then not the finale.
 */
function finale(st) {
  if (st.inProgress) return null;
  const last = st.eps[st.eps.length - 1];
  if (Number.isFinite(st.listedEpisodes) && st.listedEpisodes > last.episode) return null;
  return { episode: last.episode, rating: last.rating, diff: round1(last.rating - st.avg) };
}

/**
 * The analysis of one show. `corpusChanges` (sorted ascending) are the
 * first-to-last season changes of every comparable show, for the percentile.
 * Returns null when not even one season qualifies.
 */
function analyseShow(seasons, corpusChanges = null) {
  const all = seasonStats(seasons);
  if (all.length === 0) return null;
  const finished = all.filter((s) => !s.inProgress);
  const airing = all.filter((s) => s.inProgress).map((s) => s.season);
  const lowVotes = median(all.map((s) => s.medianVotes)) < LOW_VOTES;
  const consistency = all.map((s) => ({ season: s.season, spread: round1(s.sd), n: s.n }));
  const result = { seasons: all.map(({ eps, ...rest }) => rest), airing, lowVotes, consistency, standouts: standouts(all) };

  if (finished.length >= 2) {
    const ranked = [...finished].sort((a, b) => b.avg - a.avg || a.season - b.season);
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    result.range = round1(best.avg - worst.avg);
    // Seasons that print the same average (one decimal) are tied and named
    // together: "best season S4" was misleading when S6 also showed 9.3
    // (241 of 1,089 pages, 2026-11-28).
    const tied = (ref) => ranked.filter((x) => x.avg.toFixed(1) === ref.avg.toFixed(1)).map((x) => x.season).sort((p, q) => p - q);
    const spread = best.avg - worst.avg >= SAME_WITHIN;
    result.best = spread ? { seasons: tied(best), avg: best.avg } : null;
    result.worst = spread ? { seasons: tied(worst), avg: worst.avg } : null;
    result.ranking = ranked.map((s) => ({ season: s.season, avg: s.avg }));
    let turn = null;
    for (let i = 1; i < finished.length; i++) {
      const d = finished[i].avg - finished[i - 1].avg;
      if (!turn || Math.abs(d) > Math.abs(turn.change)) turn = { from: finished[i - 1].season, to: finished[i].season, change: d };
    }
    result.turningPoint = turn && Math.abs(turn.change) >= BIG_CHANGE ? { ...turn, change: round1(turn.change) } : null;
    const first = finished[0];
    const last = finished[finished.length - 1];
    // Thresholds read the unrounded difference, so a 0.18 gap that prints as
    // "0.2" is still "about the same" here, exactly as best/worst treat it.
    const raw = last.avg - first.avg;
    const change = round1(raw);
    result.firstToLast = { from: first.season, to: last.season, fromAvg: first.avg, toAvg: last.avg, change };
    if (corpusChanges && corpusChanges.length >= 20 && Math.abs(raw) >= SAME_WITHIN) {
      const below = corpusChanges.filter((c) => (change > 0 ? c < change : c > change)).length;
      result.firstToLast.percentile = Math.floor((below / corpusChanges.length) * 100);
      result.firstToLast.corpusSize = corpusChanges.length;
    }
    const steady = consistency.filter((c) => c.n >= ARC_MIN_EPISODES);
    if (steady.length >= 2) {
      const s = [...steady].sort((a, b) => a.spread - b.spread || a.season - b.season);
      if (s[s.length - 1].spread - s[0].spread >= 0.15) {
        result.steadiest = s[0];
        result.mostUneven = s[s.length - 1];
      }
    }
  }
  if (all.length === 1) {
    result.arc = arc(all[0]);
    result.finale = finale(all[0]);
  }
  return result;
}

/** First-to-last season change for the corpus percentile; null if n/a. */
function firstToLastChange(seasons) {
  const finished = seasonStats(seasons).filter((s) => !s.inProgress);
  return finished.length >= 2 ? round1(finished[finished.length - 1].avg - finished[0].avg) : null;
}

module.exports = {
  analyseShow, firstToLastChange, seasonStats,
  MIN_EPISODES, SAME_WITHIN, BIG_CHANGE, STANDOUT_MIN, ARC_MIN_EPISODES, LOW_VOTES,
};
