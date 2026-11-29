'use strict';

// Every Rising Shows surface that shows IMDb or TMDB data credits both. IMDb's
// non-commercial dataset conditions require one exact statement ("You must
// acknowledge the source of the data by including the following statement:
// Information courtesy of IMDb (https://www.imdb.com). Used with permission."),
// so it is pinned verbatim (FINDINGS "Licensing", 2026-11-29).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderMoreFooter } = require('../scripts/render-footer.js');

const APP = path.join(__dirname, '..');
const surfaces = {
  'generated pages (render-footer.js)': renderMoreFooter([]),
  'the Show Finder (index.html)': fs.readFileSync(path.join(APP, 'index.html'), 'utf8'),
  'the Kometa builder (kometa/index.html)': fs.readFileSync(path.join(APP, 'kometa', 'index.html'), 'utf8'),
};

for (const [name, html] of Object.entries(surfaces)) {
  test(`${name} credits TMDB, and IMDb in the exact words its conditions require`, () => {
    const block = (html.match(/<div class="data-attribution">[\s\S]*?<\/div>/) || [''])[0];
    assert.match(block, /<img class="tmdb-logo"/, 'TMDB terms: the logo');
    assert.match(block, /This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB\./);
    const text = block.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    assert.match(text, /Information courtesy of IMDb \(https:\/\/www\.imdb\.com\)\. Used with permission\./);
  });
}

test('pages that show streaming providers credit JustWatch', () => {
  for (const name of ['generated pages (render-footer.js)', 'the Show Finder (index.html)']) {
    assert.match(surfaces[name], /Streaming data powered by <a href="https:\/\/www\.justwatch\.com\/"/, name);
  }
});

// Owner decision 2026-11-29: describe the app accurately, and claim nothing
// about ownership, liability or authorization. No ad, payment or affiliate
// code exists in the app (checked when this line was written).
test('every surface says what the app is: a free personal hobby project with no revenue', () => {
  for (const [name, html] of Object.entries(surfaces)) {
    const block = (html.match(/<div class="data-attribution">[\s\S]*?<\/div>/) || [''])[0];
    assert.match(block, /<p class="hobby-note">Rising Shows is a free personal hobby project, with no advertising, subscriptions or direct revenue\.<\/p>/, name);
  }
});

test('the app carries no advertising, payment or affiliate code that would make that line untrue', () => {
  const files = ['js/app.js', 'js/kometa.js', 'index.html', 'kometa/index.html', 'scripts/render-show-page.js', 'scripts/render-footer.js'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(APP, f), 'utf8');
    assert.doesNotMatch(src, /adsbygoogle|googlesyndication|doubleclick\.net|stripe\.com|paypal\.com|[?&](tag|ref|aff)=/i, f);
  }
});
