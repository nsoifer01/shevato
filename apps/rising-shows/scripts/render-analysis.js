'use strict';

// Renders season-analysis.js results: the show page's "Season by season" (or,
// for one season, "How the season plays out") section and the hubs'
// per-row sparkline. Numbers and season/episode numbers only, so nothing
// here needs HTML escaping; no episode titles, so nothing here can spoil.

const f1 = (x) => x.toFixed(1);
const signed = (x) => (x > 0 ? `+${f1(x)}` : x < 0 ? `−${f1(-x)}` : '±0.0');
const ep = (s) => `S${s.season} E${s.episode}`;

/** Season-average chart: one point per analysable season, airing ones hollow. */
function renderSeasonChart(seasons) {
  const pts = seasons.filter((s) => Number.isFinite(s.avg));
  if (pts.length < 2) return '';
  const W = 720;
  const H = 200;
  const padX = 28;
  const padTop = 22;
  const padBottom = 26;
  const lo = Math.max(0, Math.min(...pts.map((p) => p.avg)) - 0.3);
  const hi = Math.min(10, Math.max(...pts.map((p) => p.avg)) + 0.3);
  const span = Math.max(0.1, hi - lo);
  const x = (i) => padX + (pts.length === 1 ? 0 : (i * (W - padX * 2)) / (pts.length - 1));
  const y = (v) => padTop + (1 - (v - lo) / span) * (H - padTop - padBottom);
  const finished = pts.map((p, i) => ({ p, i })).filter(({ p }) => !p.inProgress);
  const line = finished.map(({ p, i }, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.avg).toFixed(1)}`).join(' ');
  const labelEvery = Math.ceil(pts.length / 14);
  const dots = pts.map((p, i) => {
    const showLabel = i % labelEvery === 0 || i === pts.length - 1;
    return `<circle cx="${x(i).toFixed(1)}" cy="${y(p.avg).toFixed(1)}" r="4" class="${p.inProgress ? 'sc-dot sc-dot--airing' : 'sc-dot'}"/>`
      + (showLabel && pts.length <= 14 ? `<text x="${x(i).toFixed(1)}" y="${(y(p.avg) - 9).toFixed(1)}" class="sc-value">${p.avg.toFixed(1)}</text>` : '')
      + (showLabel ? `<text x="${x(i).toFixed(1)}" y="${H - 6}" class="sc-season">S${p.season}</text>` : '');
  }).join('');
  const described = pts.map((p) => `season ${p.season} ${p.avg.toFixed(1)}${p.inProgress ? ' (airing)' : ''}`).join(', ');
  // tabindex: on a phone the chart scrolls sideways, and a scrollable region
  // must be reachable by keyboard.
  return `<figure class="season-chart" tabindex="0">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average episode rating by season: ${described}" xmlns="http://www.w3.org/2000/svg">
        <path class="sc-line" d="${line}"/>${dots}
      </svg>
      <figcaption>Average IMDb episode rating per season${pts.some((p) => p.inProgress) ? '; a hollow dot is a season still airing' : ''}.</figcaption>
    </figure>`;
}

/** A hub row's tiny season-average line, decorative (the row text states it). */
function renderSparkline(seasons) {
  const pts = seasons.filter((s) => !s.inProgress);
  if (pts.length < 2) return '';
  const W = 72;
  const H = 22;
  const lo = Math.min(...pts.map((p) => p.avg));
  const hi = Math.max(...pts.map((p) => p.avg));
  const span = Math.max(0.5, hi - lo);
  const mid = (lo + hi) / 2;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${(2 + (i * (W - 4)) / (pts.length - 1)).toFixed(1)},${(H / 2 - ((p.avg - mid) / span) * (H - 6)).toFixed(1)}`).join(' ');
  return `<svg class="rank-spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
}

/** The hub row's trajectory words: first and last finished season averages. */
function trajectoryText(analysis) {
  const ftl = analysis && analysis.firstToLast;
  if (!ftl) return null;
  return `S${ftl.from} ${f1(ftl.fromAvg)} → S${ftl.to} ${f1(ftl.toAvg)}`;
}

function standoutItem(a) {
  const { highs, lows } = a.standouts;
  const parts = [];
  if (highs.length) parts.push(`<strong>Standout episodes:</strong> ${highs.map((h) => `${ep(h)} (${f1(h.rating)}, ${signed(h.diff)} vs its season)`).join(', ')}.`);
  if (lows.length) parts.push(`<strong>Weakest episodes:</strong> ${lows.map((l) => `${ep(l)} (${f1(l.rating)}, ${signed(l.diff)})`).join(', ')}.`);
  return parts.length ? `<li>${parts.join(' ')}</li>` : '';
}

const METHOD = `<details class="analysis-method">
        <summary>How these are calculated</summary>
        <p>A season's average is the mean IMDb rating of its rated episodes. Seasons with fewer than 4 rated episodes, or with most episodes unrated, are left out, and a season still airing is shown but never ranked. Two seasons within 0.2 of each other count as about the same: IMDb rates to one decimal, so smaller gaps are noise. "Typically within ±x" is the standard deviation of a season's episode ratings. A standout episode beats its season's average by at least 0.7 and by twice that season's spread. Episodes are named by number only, so nothing here gives the plot away. Ratings are IMDb users' votes and move as people keep voting.</p>
      </details>`;

/** The show page section, or '' when there is nothing honest to say. */
function renderAnalysisSection(a) {
  if (!a) return '';
  const items = [];
  if (a.ranking) {
    if (a.best && a.worst) {
      const names = (x) => { const s = x.seasons.map((n) => `S${n}`); return s.length > 1 ? `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}` : s[0]; };
      const label = (x, one, many) => (x.seasons.length > 1 ? many : one);
      items.push(`<li><strong>${label(a.best, 'Best season', 'Best seasons')}:</strong> ${names(a.best)} (${f1(a.best.avg)}). <strong>Weakest:</strong> ${names(a.worst)} (${f1(a.worst.avg)}).</li>`);
    }
    else items.push(`<li><strong>Every season rates about the same:</strong> the averages are within ${f1(a.range)} of each other.</li>`);
    if (a.turningPoint) items.push(`<li><strong>Biggest change:</strong> S${a.turningPoint.from} to S${a.turningPoint.to}, ${signed(a.turningPoint.change)}.</li>`);
    const t = a.firstToLast;
    const cmp = t.percentile != null
      ? `, a bigger ${t.change > 0 ? 'rise' : 'drop'} than ${t.percentile}% of the ${t.corpusSize.toLocaleString()} shows here with two or more full seasons`
      : '';
    if (t.to !== t.from) items.push(`<li><strong>First to last season:</strong> S${t.from} ${f1(t.fromAvg)} to S${t.to} ${f1(t.toAvg)} (${signed(t.change)})${cmp}.</li>`);
    if (a.steadiest && a.mostUneven) items.push(`<li><strong>Most consistent:</strong> S${a.steadiest.season}, episodes typically within ±${f1(a.steadiest.spread)}. <strong>Most uneven:</strong> S${a.mostUneven.season}, within ±${f1(a.mostUneven.spread)}.</li>`);
  } else {
    const only = a.seasons[0];
    if (a.arc) {
      const words = { builds: 'Gets better as it goes', fades: 'Fades as it goes', steady: 'Holds steady' }[a.arc.direction];
      items.push(`<li><strong>${words}:</strong> the last third of the episodes averages ${f1(a.arc.late)}, the first third ${f1(a.arc.early)} (${signed(a.arc.delta)}).</li>`);
    }
    if (a.finale) {
      const vs = a.finale.diff === 0 ? `level with the season average of ${f1(only.avg)}` : `${signed(a.finale.diff)} against the season average of ${f1(only.avg)}`;
      items.push(`<li><strong>Finale (E${a.finale.episode}):</strong> ${f1(a.finale.rating)}, ${vs}.</li>`);
    }
    if (a.seasons.length === 1 && only.n >= 6) items.push(`<li><strong>Consistency:</strong> episodes typically within ±${f1(a.consistency[0].spread)} of the season average.</li>`);
  }
  items.push(standoutItem(a));
  if (a.airing.length) items.push(`<li class="analysis-note">Season ${a.airing.join(', ')} ${a.airing.length > 1 ? 'are' : 'is'} still airing, so ${a.airing.length > 1 ? 'they are' : 'it is'} shown but not ranked.</li>`);
  if (a.lowVotes) items.push('<li class="analysis-note">Few votes per episode (a median under 100), so small differences here may be noise.</li>');
  const list = items.filter(Boolean);
  if (list.length === 0) return '';
  const multi = !!a.ranking;
  return `<section class="season-analysis" aria-labelledby="analysis-heading">
      <h2 id="analysis-heading">${multi ? 'Season by season' : 'How the season plays out'}</h2>
      ${multi ? renderSeasonChart(a.seasons) : ''}
      <ul class="analysis-facts">
        ${list.join('\n        ')}
      </ul>
      ${METHOD}
    </section>`;
}

module.exports = { renderAnalysisSection, renderSeasonChart, renderSparkline, trajectoryText };
