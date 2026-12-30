// What stands on both devices while one joins by four digits, a QR code or a join code (ui/settings/join-text.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RemoteOutgoing } from '../../../src/shared/model/remote.ts';
import { qrText } from '../../../src/shared/link/find/links.ts';
import { CUT_LINK } from '../../../src/shared/company/index.ts';
import { joinLine, readCode, typedCode, wholeCode } from '../../../src/ui/settings/connect-text.ts';
import { digitsHint, olderAsks } from '../../../src/ui/settings/join-text.ts';

const out = (extra: Partial<RemoteOutgoing> = {}): RemoteOutgoing => ({
  id: 'r', typed: '811926419', kind: 'company', deviceId: '', fingerprint: '', code: '4536', types: true, status: 'waiting', expiresAt: 0, ...extra,
});
const DIGITS = { title: 'Type these digits on a device of the company', hint: 'There, open Settings › Devices: “Somebody wants to join”', code: '4536', act: 'cancel' };

test('the four digits, and below them what an older version there asks for or shows', () => {
  assert.deepEqual(joinLine(out()), DIGITS);
  assert.deepEqual(joinLine(out({ older: '81274536' })), { ...DIGITS, older: '81274536' });
  assert.equal(olderAsks('81274536'), 'Older version? It asks for eight digits: 8127 4536');
  assert.deepEqual(joinLine(out({ check: { left: 3 } })), { ...DIGITS, check: true });
});

test('typed right, or asked with the QR code: only Accept is left, and nothing to type', () => {
  assert.deepEqual(joinLine(out({ right: true, name: 'Tower' })), { title: 'The digits are right', hint: 'Now press Accept on Tower: Settings › Devices', act: 'cancel' });
  assert.deepEqual(joinLine(out({ right: true, qr: true, code: '', types: undefined })), { title: 'The QR code fits', hint: 'Now press Accept on a device of the company: Settings › Devices', act: 'cancel' });
});

test('before a device answered, with a join code and once it ended', () => {
  const asks = out({ code: '', types: undefined, qr: true });
  assert.deepEqual(joinLine(asks), { title: 'Joining the company', hint: 'Asking a device of the company…', act: 'cancel' });
  assert.equal(joinLine({ ...asks, qr: undefined, invite: true }).hint, 'Joining with a join code – nobody needs to accept');
  assert.equal(joinLine(out({ status: 'declined', reason: 'The other device declined.' })).title, 'Not accepted');
  const gone = joinLine(out({ status: 'failed', reason: 'Nothing answered. Ask someone in the company to open Autark and check the number.' }));
  assert.deepEqual([gone.title, gone.hint], ['Could not join: Nothing answered', 'Ask someone in the company to open Autark and check the number.']);
});

test('the field takes the QR code of a company as it is, and no other', () => {
  const qr = (want: 'device' | 'person' | 'company') => qrText({ want, fingerprint: new Uint8Array(32).fill(7), value: new Uint8Array(16).fill(9), at: [] });
  assert.deepEqual(readCode(` ${qr('company')}\n`), { code: qr('company') });
  assert.equal(typedCode(qr('company')), qr('company'));
  assert.deepEqual(readCode(qr('device')), { problem: 'This code belongs to a My ID.' });
  assert.deepEqual(readCode(qr('person'), true), { problem: 'This is not the code of a company' });
  assert.deepEqual(readCode(qr('company').slice(0, -4)), { problem: CUT_LINK });
});

test('on a device of the company: who asks stands there only after the digits', () => {
  assert.equal(digitsHint({ deviceKind: 'pc' }), 'Type the four digits the new device shows');
  assert.equal(digitsHint({ deviceKind: 'phone', via: { deviceId: 'd', name: 'Tower' } }), 'Type the four digits the new phone shows · waits on Tower');
  assert.deepEqual([2, 1].map((left) => digitsHint({ deviceKind: 'pc', left })), ['These are not the digits it shows. 2 tries left.', 'These are not the digits it shows. One try left.']);
  assert.deepEqual([wholeCode({ typed: 'accept' }, ''), wholeCode({}, '')], [true, false]);
});
