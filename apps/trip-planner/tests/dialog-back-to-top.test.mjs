// EVERY DIALOG BODY OPTS INTO THE BACK-TO-TOP MODAL MODE (2026-12-09 audit).
// The site's back-to-top button (assets/js/back-to-top.js) follows the WINDOW
// unless a visible container carries `data-back-to-top`. With the page scrolled,
// it stayed in the screen corner over an open dialog, on a phone right on top
// of the footer's Save (item form, Essentials) and Close (Shortcuts), and took
// the tap. Opted in, it follows the dialog's scrolling body instead and sits
// inside it, above the footer. The tap itself is pinned by e2e/ui.mjs block P.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');

test('every dialog body carries data-back-to-top', () => {
  const bodies = html.match(/<div class="m-body"[^>]*>/g) || [];
  assert.ok(bodies.length >= 12, `found ${bodies.length} dialog bodies`);
  assert.deepEqual(bodies.filter(tag => !/\sdata-back-to-top(\s|>|=)/.test(tag)), []);
});
