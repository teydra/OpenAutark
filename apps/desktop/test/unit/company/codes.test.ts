// What "Enter a code" reads (shared/company/codes.ts): nine digits, or the pair link of the QR code – with the company's key
// in front of the digits, or without it from an Autark before 0.3.76. A link that is not whole is never read as its digits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CUT_LINK, codeLink, isCompanyQr, isPairText, pairText, readCode, readPairCode } from '../../../src/shared/company/index.ts';
import { qrText } from '../../../src/shared/link/find/links.ts';
import { KEYS, NUMBER } from './same-number.ts';

const KEY = KEYS[0]!;
const LINK = `https://openautark.com/pair/#${KEY}#${NUMBER}`;
const read = (text: string) => { try { return readPairCode(text); } catch (error) { return (error as Error).message; } };

test('the link names the company, then the digits; read again it is the same', () => {
  assert.equal(codeLink(NUMBER, KEY), LINK);
  assert.deepEqual(readPairCode(LINK), { digits: NUMBER, company: KEY });
  assert.equal(pairText(readPairCode(LINK)), LINK);
  assert.equal(readCode(LINK), NUMBER);
  assert.equal(LINK.slice(LINK.lastIndexOf('#') + 1), NUMBER, 'an app from before the key reads the digits');
});

test('a "#" that was written as %23 on the way is one', () => {
  for (const text of [LINK.replaceAll('#', '%23'), LINK.replace(/#(?=\d{9}$)/, '%23'), ` ${LINK}\n`, LINK.replace('https://openautark.com', 'autark:/')]) {
    assert.deepEqual(read(text), { digits: NUMBER, company: KEY }, text);
  }
});

test('a link without the company and typed digits give the digits alone', () => {
  for (const text of [codeLink(NUMBER), `https://openautark.com/pair#${NUMBER}`, NUMBER, ' 811 926-419 ', `${NUMBER} @ 10.0.0.1`]) {
    assert.deepEqual(read(text), { digits: NUMBER }, text);
  }
  assert.equal(pairText({ digits: NUMBER }), NUMBER);
});

test('only what is written for handing on counts as such: nine digits, or the whole link with the key', () => {
  for (const text of [NUMBER, LINK]) assert.equal(isPairText(text), true, text);
  for (const text of [codeLink(NUMBER), ` ${LINK}`, LINK.replaceAll('#', '%23'), LINK.replace(KEY, KEY.slice(1)), '811 926 419', '811926418', '', undefined, 9]) assert.equal(isPairText(text), false, String(text));
});

test('the QR code of a company may be handed on as it is; the one of a device or a friend, or a cut one, may not', () => {
  const qr = (want: 'device' | 'person' | 'company') => qrText({ want, fingerprint: new Uint8Array(32).fill(7), value: new Uint8Array(16).fill(9), at: [] });
  assert.equal(isCompanyQr(qr('company')), true);
  assert.equal(isPairText(qr('company')), true);
  for (const text of [qr('device'), qr('person'), qr('company').slice(0, -4), LINK, NUMBER, '']) assert.equal(isCompanyQr(text), false, text);
  for (const text of [qr('device'), qr('person'), qr('company').slice(0, -4)]) assert.equal(isPairText(text), false, text);
});

test('a link that is cut or changed is refused, never read as its digits', () => {
  const link = (part: string) => `https://openautark.com/pair/#${part}`;
  for (const part of ['', KEY, `${KEY}#`, `${KEY}#81192641`, `${KEY.slice(0, -1)}#${NUMBER}`, `${KEY.slice(0, -1)}J#${NUMBER}`, `${KEY}A#${NUMBER}`,
    `#${NUMBER}`, `x#${NUMBER}`, `${KEY}#${KEY}#${NUMBER}`, `${KEY}#${NUMBER}#1`, `${KEY}#${NUMBER}1`, '8119']) {
    assert.equal(read(link(part)), CUT_LINK, part);
  }
  assert.equal(CUT_LINK, 'This link is not complete. Scan the QR code again.');
});

test('a typo in the digits is named, typed or in a link', () => {
  for (const text of ['811926418', codeLink('811926418', KEY)]) assert.equal(read(text), 'This code has a typo. Check the digits.');
  assert.equal(read('8119'), 'A code has 9 digits.');
  assert.equal(read(KEY), 'Enter the 9-digit Company ID or My ID.');
});
