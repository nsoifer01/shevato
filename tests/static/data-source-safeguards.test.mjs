// Rising Shows data-source safeguards (owner rules, 2026-11-29; CLAUDE.md
// "Third-party data and services"). IMDb's conditions: "The data must be taken
// only from the datasets made available ... You may not use data mining,
// robots, screen scraping". So every automated request to an IMDb host goes to
// datasets.imdbws.com, and nothing else in the build or the site fetches IMDb.
// Links TO imdb.com pages (for people to click) are not requests and are fine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tracked = execFileSync('git', ['ls-files', '--', 'apps', 'scripts', 'netlify', '.github', 'assets/js'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => /\.(m?js|cjs|ya?ml|sh|html)$/.test(f) && !/(^|\/)(tests?|e2e)\//.test(f) && !/vendor\//.test(f));

test('the only IMDb host anything downloads from is datasets.imdbws.com', () => {
  const offenders = [];
  for (const f of tracked) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    for (const line of src.split('\n')) {
      // A request (fetch / curl / wget / http.get) whose target is an IMDb host.
      if (!/\b(fetch|curl|wget|https?\.get|axios)\b/.test(line)) continue;
      const hosts = [...line.matchAll(/https?:\/\/([a-z0-9.-]*imdb(?:ws)?\.com)/gi)].map((m) => m[1].toLowerCase());
      for (const h of hosts) if (h !== 'datasets.imdbws.com') offenders.push(`${f}: ${line.trim().slice(0, 120)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('the refresh workflow downloads exactly the three IMDb dataset files it uses', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/refresh-rising-shows.yml'), 'utf8');
  const urls = [...wf.matchAll(/https:\/\/datasets\.imdbws\.com\/([\w.]+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(urls, ['title.basics.tsv.gz', 'title.episode.tsv.gz', 'title.ratings.tsv.gz']);
});
