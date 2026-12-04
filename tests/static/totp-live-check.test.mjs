// tests/totp-live/run.mjs computes real TOTP codes for the disposable-project
// check. Its generator is checked here against RFC 6238's published vectors
// (Appendix B, SHA-1), and its refusal to touch production is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totp, base32Decode, refuseProduction, PRODUCTION_API_KEY } from '../totp-live/run.mjs';

const RFC_KEY = Buffer.from('12345678901234567890', 'ascii');

test('the generator reproduces RFC 6238 Appendix B (SHA-1, 8 digits)', () => {
  for (const [seconds, expected] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037']]) {
    assert.equal(totp(RFC_KEY, { atMs: seconds * 1000, digits: 8 }), expected, `T=${seconds}`);
  }
});

test('step moves exactly one 30-second window', () => {
  assert.equal(totp(RFC_KEY, { atMs: 1111111111 * 1000, digits: 8, step: -1 }), totp(RFC_KEY, { atMs: (1111111111 - 30) * 1000, digits: 8 }));
});

test('base32 decodes the RFC 4648 alphabet, ignoring spaces and padding', () => {
  assert.deepEqual(base32Decode('JBSW Y3DP EHPK 3PXP'), Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef]));
  assert.deepEqual(base32Decode('MZXW6==='), Buffer.from('foo'));
  assert.throws(() => base32Decode('ABC1'));
});

test('it refuses the production project and the production API key', () => {
  assert.match(refuseProduction({ project: 'shevato-site', apiKey: 'k' }), /refusing shevato-site/);
  assert.match(PRODUCTION_API_KEY, /^AIza/);
  assert.match(refuseProduction({ project: 'some-test', apiKey: PRODUCTION_API_KEY }), /production API key/);
  assert.match(refuseProduction({ project: 'some-test' }), /required/);
  assert.equal(refuseProduction({ project: 'shevato-totp-check', apiKey: 'AIzaTestKey' }), null);
});
