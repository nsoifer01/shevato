'use strict';

// OWNER REPORT, 2026-12-06. A gym ranking pasted into an item's notes rendered
// as one wall of text: the stored details kept every line break, but the row
// printed them as inline HTML, which collapses them. parseNote gives the row
// the structure the traveller wrote. The fixture is that note, verbatim.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../js/trip-logic.js');

const GYM = fs.readFileSync(path.join(__dirname, 'fixtures', 'note-gym-ranking.txt'), 'utf8');

const textOf = nodes => (nodes || []).map(n => {
  if (n.type === 'text' || n.type === 'label' || n.type === 'code') return n.text;
  if (n.type === 'br') return '\n';
  return textOf(n.children);
}).join('');
const linksOf = nodes => (nodes || []).flatMap(n => (n.type === 'link' ? [n] : linksOf(n.children)));
const blockNodes = b => (b.type === 'list' ? b.items.flatMap(i => i.inline) : (b.inline || []));

test('the gym note keeps its sections, fields and lists', () => {
  const blocks = L.parseNote(GYM);
  const headings = blocks.filter(b => b.type === 'heading').map(b => textOf(b.inline));
  assert.deepEqual(headings.map(h => h.split(' (')[0]), [
    'THE STRINGS BY INTERCONTINENTAL',
    "#1 GOLD'S GYM HAMAMATSUCHO TOKYO",
    "#2 GOLD'S GYM SOUTH TOKYO",
    '#3 THE JEXER TAKANAWA',
    'NOT IN THE TOP 3',
    'Directions:',
  ]);
  const lists = blocks.filter(b => b.type === 'list');
  assert.deepEqual(lists.map(l => l.items.length), [7, 7, 6, 3, 3]);
  // Each field shows its own label.
  const first = lists[0].items.map(i => i.inline[0]);
  assert.deepEqual(first.slice(0, 5).map(n => n.type === 'label' && n.text),
    ['Distance:', 'Quality:', 'Cost:', 'Hours:', 'Sauna:']);
  // A wrapped line belongs to its item, not to a new paragraph.
  assert.match(textOf(lists[0].items[0].inline), /2 min walk from the north exit, ~20 min door to door$/);
});

test('no word of the note is lost', () => {
  const shown = L.parseNote(GYM)
    .map(b => (b.type === 'list' ? b.items.map(i => textOf(i.inline)).join(' ') : textOf(blockNodes(b)))).join(' ');
  // List markers are structure, not words.
  const words = s => s.replace(/https?:\/\/\S+/g, ' ').split(/\s+/).filter(w => w && w !== '-');
  const have = new Set(words(shown));
  const missing = words(GYM).filter(w => !have.has(w));
  assert.deepEqual(missing, [], 'every word outside a URL is on screen');
});

test('a bare URL reads as what it opens, and still opens it', () => {
  const links = L.parseNote(GYM).flatMap(b => linksOf(blockNodes(b)));
  assert.equal(links.length, 3);
  assert.deepEqual(links.map(l => textOf(l.children)), [
    "Directions to Gold's Gym Hamamatsucho Tokyo (transit)",
    "Directions to Gold's Gym South Tokyo (transit)",
    'Directions to THE JEXER TAKANAWA (transit)',
  ]);
  for (const l of links) assert.ok(GYM.includes(l.href), 'the target is the URL as written');
});

test('describeLink names the common link kinds and shortens the rest', () => {
  assert.equal(L.describeLink('https://www.google.com/maps/search/?api=1&query=Growth%20Club%20Ao%20Nang%20Krabi'),
    'Growth Club Ao Nang Krabi on Google Maps');
  assert.equal(L.describeLink('https://www.google.com/maps/place/?q=place_id:ChIJ9S9RKbOVUTARYZ3foplW4Cs'), 'Open in Google Maps');
  assert.equal(L.describeLink('https://www.google.com/maps/dir/Shinagawa+Station/Gold%27s+Gym+Hamamatsucho/'),
    "Directions to Gold's Gym Hamamatsucho");
  assert.equal(L.describeLink('https://maps.app.goo.gl/AbCdEf'), 'Open in Google Maps');
  assert.equal(L.describeLink('https://www.goldsgym.jp/shop/hamamatsucho-tokyo/'), 'goldsgym.jp/shop/hamamatsucho-tokyo');
  const long = L.describeLink('https://example.com/' + 'a'.repeat(80));
  assert.equal(long.length, 48);
  assert.ok(long.endsWith('…'));
  assert.equal(L.describeLink('not a url'), 'not a url');
});

test('a plain sentence stays one paragraph, exactly as typed', () => {
  const t = 'Called off for weather. Operators normally rebook, and this row stays as the reminder to claim that.';
  assert.deepEqual(L.parseNote(t), [{ type: 'paragraph', inline: [{ type: 'text', text: t }] }]);
});

test('the older line-per-field note keeps every line and its blank-line break', () => {
  const t = "GOLD'S GYM SHIBUYA TOKYO (cocoti 9-11F, 1-23-16 Shibuya)\nDistance: 2.4 km (31 min walk)\nSauna: no\nMap: https://www.google.com/maps/dir/?api=1&origin=A&destination=Gold%27s+Gym+Shibuya+Tokyo%2C+cocoti&travelmode=transit\n\nALTERNATIVE: GOLD'S GYM HARAJUKU TOKYO (6-31-17 Jingumae)\nBetter if you want a sauna";
  const blocks = L.parseNote(t);
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'heading', 'paragraph']);
  const fields = blocks[1].inline;
  assert.equal(fields.filter(n => n.type === 'br').length, 2, 'three lines, two breaks');
  assert.deepEqual(fields.filter(n => n.type === 'label').map(n => n.text), ['Distance:', 'Sauna:', 'Map:']);
  assert.equal(textOf(linksOf(fields)[0].children), "Directions to Gold's Gym Shibuya Tokyo (transit)");
});

test('Markdown notes render as Markdown', () => {
  const blocks = L.parseNote('# Day plan\n\n**Bring cash** for the *onsen*.\n\n1. Check in\n2. Gym\n\n[Gold\'s Gym](https://www.goldsgym.jp/shop/)');
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'list', 'paragraph']);
  assert.equal(blocks[1].inline[0].type, 'strong');
  assert.equal(blocks[2].ordered, true);
  const link = linksOf(blocks[3].inline)[0];
  assert.equal(textOf(link.children), "Gold's Gym", 'a written label wins over the described one');
});

test('ordinary lines are not promoted to headings or labels', () => {
  for (const line of ['Bring cash.', 'JR line', 'Meet at 10:30 in the lobby', 'ok', '  INDENTED CAPS LINE HERE']) {
    const blocks = L.parseNote(line);
    assert.equal(blocks.some(b => b.type === 'heading'), false, line);
    assert.equal(blocks.flatMap(blockNodes).some(n => n.type === 'label'), false, line);
  }
  // A time is not a label.
  assert.equal(L.parseNote('10:30: meet the guide').flatMap(blockNodes).some(n => n.type === 'label'), false);
});

test('markup in a note stays text and only http(s) links exist', () => {
  const blocks = L.parseNote('<img src=x onerror=alert(1)>\n[x](javascript:alert(1)) [y](data:text/html,hi) <script>alert(1)</script>');
  const nodes = blocks.flatMap(blockNodes);
  assert.equal(linksOf(nodes).length, 0);
  assert.ok(textOf(nodes).includes('<img src=x onerror=alert(1)>'), 'kept as literal text for the renderer to escape');
  for (const l of L.parseNote('see https://example.com/a?b=1 and [t](https://x.test)').flatMap(b => linksOf(blockNodes(b)))) {
    assert.match(l.href, /^https?:\/\//);
  }
});

test('emphasis never pairs across lines, so a plain note keeps its underscores', () => {
  // Found in the visual check: "window.__xss" on two lines rendered as bold
  // with all four underscores gone.
  const t = 'set window.__xss=1 here\nthen window.__xss again';
  assert.equal(textOf(L.parseNote(t)[0].inline), t);
  assert.equal(L.parseNote('**bold** on one line')[0].inline[0].type, 'strong');
});

test('a note of several short lines is clamped like a long one', () => {
  assert.equal(L.isLongDetails('a\nb\nc\nd'), false);
  assert.equal(L.isLongDetails('a\nb\nc\nd\ne'), true);
  assert.equal(L.isLongDetails(GYM), true);
});
