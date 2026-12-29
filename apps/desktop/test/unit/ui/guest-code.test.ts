// The short code behind the # of a guest link (ui/meeting/guest-code.ts): it says everything needed and nothing more, a
// slip in it is noticed, and the meeting server's answer counts only when its key is the one the code names.
// Owns: these assertions. Never: what the host does with the word in it (guest-link.test.ts).

import assert from 'node:assert/strict';
import test from 'node:test';
import { b64url, fromB64url, random, utf8 } from '../../../src/shared/bytes.ts';
import { companyIdOf } from '../../../src/shared/company/codes.ts';
import { fingerprint, newDeviceKey, sign } from '../../../src/shared/link/crypto.ts';
import { boxText, newBox } from '../../../src/shared/link/seal.ts';
import { guestCode, guestInvitation, guestLink, guestNumber, hostOf, newToken, readGuestCode } from '../../../src/ui/meeting/guest-code.ts';

async function host() {
  const device = await newDeviceKey();
  const box = await newBox();
  return { device, entry: { pub: b64url(device.pub), box: box.pub, boxSig: b64url(await sign(device.privateKey, utf8(boxText(box.pub)))) } };
}

test('23 letters and digits carry the host\'s number, its key\'s hash and the word that opens the door', async () => {
  for (let round = 0; round < 40; round++) {
    const { device, entry } = await host();
    const token = newToken();
    const code = await guestCode(device.pub, token);
    assert.match(code, /^[1-9A-HJ-NP-Za-km-z]{23}$/);
    const read = readGuestCode(code)!;
    assert.deepEqual([read.token, read.number], [token, await companyIdOf(entry.pub)], 'the number the meeting server lists this key under');
    assert.deepEqual(await hostOf(read, [entry]), { pub: device.pub, box: entry.box });
  }
});

test('the same key and word make the same code: links that are out stay good', async () => {
  const code = await guestCode(new Uint8Array(32).fill(7), b64url(Uint8Array.of(0, 1, 2, 3, 4, 5)));
  assert.equal(code, 'RgjWGAYHFjRYzpeeTPMCnTN');
  assert.equal(readGuestCode(code)!.token, b64url(Uint8Array.of(0, 1, 2, 3, 4, 5)));
});

test('a link says before its code that the host connects directly; the code is the same without the mark', () => {
  const code = 'RgjWGAYHFjRYzpeeTPMCnTN';
  const link = new URL(guestLink(code));
  assert.equal(link.href, 'https://openautark.com/meet/#2-' + code, 'the path stays: Autark from Google Play opens no other');
  assert.deepEqual(guestInvitation(link.hash.slice(1)), readGuestCode(code));
  assert.deepEqual(guestInvitation(code), readGuestCode(code));
  for (const wrong of ['2-', '2-2-' + code, '1-' + code, '2' + code]) assert.equal(guestInvitation(wrong), undefined, wrong);
});

test('what is no code is none: too short, too long, a letter never used, a number no code reaches', async () => {
  const { device } = await host();
  const code = await guestCode(device.pub, newToken());
  for (const wrong of ['', code.slice(1), `${code}1`, `0${code.slice(1)}`, `l${code.slice(1)}`, ` ${code.slice(1)}`, 'z'.repeat(23)]) assert.equal(readGuestCode(wrong), undefined, wrong);
});

test('only the key the code names is the host, whatever the meeting server answers', async () => {
  const [mine, other] = [await host(), await host()];
  const code = readGuestCode(await guestCode(mine.device.pub, newToken()))!;
  const swapped = { ...mine.entry, box: other.entry.box }; // the right key with somebody else's box: not signed by it
  assert.equal(await hostOf(code, [other.entry, swapped, { ...swapped, boxSig: other.entry.boxSig }, null, {}, { pub: '*', box: 1 }]), undefined);
  assert.equal(await hostOf({ ...code, who: other.entry.pub }, [mine.entry]), undefined);
  assert.equal(await hostOf(code, 'nothing'), undefined);
  assert.deepEqual((await hostOf(code, [other.entry, mine.entry]))?.pub, fromB64url(mine.entry.pub), 'another key under the same digits is passed over');
});

test('long links find by the same digits but require the full host fingerprint and the original signed box', async () => {
  const { device, entry } = await host();
  const other = await host();
  const fp = await fingerprint(device.pub);
  const token = b64url(random(32));
  const fragment = [fp, entry.box, token].join('.');
  const invitation = guestInvitation(fragment)!;
  assert.deepEqual(invitation, { host: fp, boxKey: entry.box, token });
  assert.equal(await guestNumber(invitation), await companyIdOf(entry.pub));
  for (const bad of [fragment + '.more', fragment.slice(1), fragment.slice(0, -1), fragment.replace(entry.box, '*'.repeat(43))]) {
    assert.equal(guestInvitation(bad), undefined);
  }
  const changedBox = { ...entry, box: other.entry.box, boxSig: b64url(await sign(device.privateKey, utf8(boxText(other.entry.box)))) };
  const changedKey = { ...other.entry, box: entry.box, boxSig: b64url(await sign(other.device.privateKey, utf8(boxText(entry.box)))) };
  assert.equal(await hostOf(invitation, [changedBox, changedKey, { ...entry, boxSig: other.entry.boxSig }]), undefined);
  assert.deepEqual(await hostOf(invitation, [other.entry, entry]), { pub: device.pub, box: entry.box });
});
