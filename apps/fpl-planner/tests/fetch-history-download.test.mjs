// The weekly fpl-archive-tests job downloads the season archive from
// raw.githubusercontent.com. One dropped connection or 5xx used to fail it;
// downloads now go through the archive's retrying fetch.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { download } from '../scripts/fetch-history.mjs';

const answer = (status, text = '') => new Response(text, { status });

test('a dropped connection and a 5xx are retried, and the body comes back whole', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) throw new TypeError('fetch failed');
    if (calls === 2) return answer(503);
    return answer(200, 'season,rows');
  };
  const out = await download('https://example.test/s.csv', { fetchImpl, sleep: async () => {} });
  assert.equal(out.status, 200);
  assert.equal(out.body.toString('utf8'), 'season,rows');
  assert.equal(calls, 3);
});

test('a 404 is an answer, returned at once; a lasting outage still fails', async () => {
  let calls = 0;
  const missing = await download('https://example.test/s.csv', { fetchImpl: async () => { calls++; return answer(404); }, sleep: async () => {} });
  assert.deepEqual([missing.status, missing.body, calls], [404, null, 1]);
  calls = 0;
  const down = await download('https://example.test/s.csv', { fetchImpl: async () => { calls++; return answer(502); }, sleep: async () => {} });
  assert.equal(down.status, 502);
  assert.equal(calls, 4);
  await assert.rejects(download('https://example.test/s.csv', { fetchImpl: async () => { throw new TypeError('fetch failed'); }, sleep: async () => {} }), /network error/);
});
