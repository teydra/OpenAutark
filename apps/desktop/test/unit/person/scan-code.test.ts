// The code a new device scans: written and read alike on every device, and no other reader takes it for a company's code.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readScan, SCAN_START, scanText, type ScanCode } from '../../../src/shared/person/index.ts';
import { readPairCode } from '../../../src/shared/company/codes.ts';
import { readCode, typedCode } from '../../../src/ui/settings/connect-text.ts';

const code: ScanCode = {
  number: '012345679',
  device: Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(''),
  value: Uint8Array.from({ length: 16 }, (_, i) => 0xf0 + i),
  at: ['192.168.1.20:47815', '10.0.0.7:1024'],
};
/** The phones write and read exactly this (line.md). */
const TEXT = 'https://openautark.com/my-id/#id1.AQC8YU8AAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eH_Dx8vP09fb3-Pn6-_z9_v_AqAEUuscKAAAHBAA.id';

const inside = (text: string): Buffer => Buffer.from(text.slice(SCAN_START.length, -3), 'base64url');
const outside = (bytes: Buffer): string => `${SCAN_START}${bytes.toString('base64url')}.id`;

test('the code reads as it was written, byte for byte, with as many places as it names', () => {
  assert.equal(scanText(code), TEXT);
  assert.deepEqual(readScan(TEXT), code);
  for (const at of [[], code.at.slice(0, 1), [...code.at, '172.16.0.1:65535']]) assert.deepEqual(readScan(scanText({ ...code, at })), { ...code, at });
  assert.equal(readScan(scanText({ ...code, at: [...code.at, '172.16.0.1:65535', '192.168.1.21:47815'] }))!.at.length, 3);
  assert.deepEqual(readScan(scanText({ ...code, at: ['fe80::1:4000', '192.168.1.20:80', '300.1.1.1:4000'] }))!.at, [], 'a place nobody could dial is left out');
});

test('anything else is no code, and it says so instead of breaking', () => {
  const bytes = inside(TEXT);
  const but = (at: number, byte: number) => { const copy = Buffer.from(bytes); copy[at] = byte; return outside(copy); };
  const wrong: unknown[] = [
    undefined, null, 7, {}, '', 'https://openautark.com/pair/#012345679', '012345679', TEXT.slice(0, -1), ` ${TEXT}`, `${TEXT}\n`, TEXT.replace('https', 'http'),
    TEXT.replace('openautark.com', 'openautark.com.evil.example'), TEXT.replace('id1.', 'id2.'),
    but(0, 2), but(4, 0x4b), but(1, 0xff), // another version; a wrong check digit; more than nine digits
    but(57, 3), // a port below 1024 (0x03xx)
    outside(bytes.subarray(0, 52)), outside(bytes.subarray(0, 58)), outside(Buffer.concat([bytes, Buffer.alloc(12, 200)])),
    `${SCAN_START}${'A'.repeat(5_000)}.id`, `${SCAN_START}${'*'.repeat(80)}.id`,
  ];
  for (const text of wrong) assert.equal(readScan(text), undefined, String(text).slice(0, 60));
  // The last sign of 53 bytes has bits to spare: only one way of writing it counts, so one code is one text.
  const alone = scanText({ ...code, at: [] });
  const last = alone.at(-4)!;
  assert.equal(readScan(`${alone.slice(0, -4)}${String.fromCharCode(last.charCodeAt(0) + 1)}.id`), undefined);
});

test('what cannot be a code is not written', () => {
  for (const no of [{ number: '012345675' }, { number: '12345674' }, { device: 'ab' }, { device: code.device.toUpperCase().replace('0A', 'AG') }, { value: new Uint8Array(15) }]) {
    assert.throws(() => scanText({ ...code, ...no }));
  }
});

test('the field for a company\'s code and installed apps do not take it for one', () => {
  for (let i = 0; i < 200; i++) {
    const value = crypto.getRandomValues(new Uint8Array(16));
    const text = scanText({ ...code, value });
    assert.deepEqual(readCode(i % 2 ? text : ` ${text}\n`), { problem: 'This code belongs to a My ID.' });
    assert.throws(() => readPairCode(text), /9-digit/, 'the reader of typed codes, links and invitations');
    assert.equal(typedCode(text), text);
    // As installed phones read it: a pair link they know, or nine digits after the last "#" once spaces and dashes are gone.
    assert.ok(!/\/pair\/?#/.test(text));
    assert.doesNotMatch(text.slice(text.lastIndexOf('#') + 1).replace(/[\s-]/g, ''), /^\d+$/);
    assert.doesNotMatch(text, /\d{9}$/);
  }
});
