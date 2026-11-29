import test from 'node:test';
import assert from 'node:assert/strict';
import { ageAt, latestDocuments, transitions } from './applications';
import { encodeBase32, totpMatches } from './auth';
import { signature, validSignature } from './payments';

test('eligibility age uses the Philippine calendar', () => {
  const birthday = new Date('2008-11-30T00:00:00Z');
  assert.equal(ageAt(birthday, new Date('2026-11-29T15:59:59Z')), 17);
  assert.equal(ageAt(birthday, new Date('2026-11-29T16:00:00Z')), 18);
});
test('latest replacement controls the requirement status', () => {
  const rows = [
    { requirementId: 'id', status: 'PENDING' },
    { requirementId: 'id', status: 'VERIFIED' },
    { requirementId: 'photo', status: 'CLEAN' },
  ];
  assert.deepEqual(latestDocuments(rows), [rows[0], rows[2]]);
});
test('status graph requires review and preserves terminal states', () => {
  assert(!transitions.DRAFT.includes('APPROVED'));
  assert(transitions.FOR_CORRECTION.includes('SUBMITTED'));
  assert.deepEqual(transitions.REJECTED, []);
  assert.deepEqual(transitions.EXPIRED, []);
});
test('authenticator validates an RFC 6238 SHA-1 vector as six digits', () => {
  const secret = encodeBase32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'); // gitleaks:allow RFC 6238 public test vector
  assert(totpMatches(secret, '287082', 59000));
  assert(!totpMatches(secret, '287081', 59000));
});
test('webhook signature binds the exact raw body and recent timestamp', () => {
  const stamp = '1700000000',
    key = 'example-signing-key',
    body = Buffer.from('{"amount":50000}');
  const sig = signature(body, stamp, key);
  assert(validSignature(body, stamp, sig, key, 1700000000000));
  assert(
    !validSignature(
      Buffer.from('{"amount":5}'),
      stamp,
      sig,
      key,
      1700000000000,
    ),
  );
  assert(!validSignature(body, stamp, sig, key, 1700000400000));
  assert(!validSignature(body, stamp, sig.toUpperCase(), key, 1700000000000));
});
