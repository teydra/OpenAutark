// 2.1.83, review of PR 903: a member's PC whose own change of its row (a rename) has the higher logical time still ends on
// the security a CEO set for it, and so does the CEO's devices list – the CEO's word is final and nothing goes back and
// forth for ever. The sync runs for real between the two devices (sync-net.ts: DeviceSync, versions, access.ts, apply.ts,
// kinds/numbers.ts); the numbers islands are FakeNumbers.
// Owns: these assertions only. Never: a real network or settings file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, makePc, Net, settle, unitCalls, type Pc } from './sync-net.ts';
import { securityDefaults, type PcSecurity } from '../../../src/shared/model/security-settings.ts';

const { pcUse: _pcUse, ...defaults } = securityDefaults('secure');
/** What Lukas's PC said of itself once, while its row held none (security/pc-security.ts). */
const SAID: PcSecurity = { ...defaults, mode: 'secure' };
/** What the CEO set for it later on their own PC (devices.setSecurity). */
const WORD: PcSecurity = { ...defaults, mode: 'trust' };

/** A CEO's PC and Lukas's PC, which joined as a member and said its section once – both hold it. */
async function company(): Promise<{ net: Net; ceo: Pc; lukas: Pc; n: number }> {
  const net = new Net();
  const ceo = makePc(net, 'dev_ceo');
  const lukas = makePc(net, 'dev_lukas');
  link(ceo, lukas, 'per_lukas');
  await settle();
  const n = lukas.device.n;
  lukas.numbers.setSecurity(n, SAID);
  await settle();
  assert.deepEqual(ceo.numbers.device(n)!.security, SAID, 'its first word reached the CEO\'s devices list');
  return { net, ceo, lukas, n };
}

/** Lukas's PC renames itself `times` times while it is away: each change is a newer logical time on its side. */
async function renamesAway(lukas: Pc, n: number, times: number): Promise<string> {
  let name = '';
  for (let i = 1; i <= times; i++) {
    name = `DESKTOP-LUKAS-${i}`;
    lukas.numbers.put({ list: 'devices', entry: { ...lukas.numbers.device(n)!, name } });
    await settle();
  }
  return name;
}

for (const first of ['ceo', 'lukas'] as const) {
  test(`2.1.83 review: a member's PC that renamed itself with a higher logical time still ends on the CEO's security (${first === 'ceo' ? 'the CEO\'s PC' : 'Lukas\'s PC'} pulls first)`, async () => {
    const { net, ceo, lukas, n } = await company();
    net.part(ceo, lukas);
    ceo.numbers.setSecurity(n, WORD); // devices.setSecurity on the CEO's PC while Lukas's PC is away
    const name = await renamesAway(lukas, n, 3);
    const line = (pc: Pc) => { const { l, at, by, h } = pc.sync.core.feed.get('devices', String(n))!; return { l, at, by, h }; }; // seq is each device's own
    assert.ok(line(lukas).l > line(ceo).l, 'its own change is the newer one by logical time');

    net.together(ceo, lukas);
    const [a, b] = first === 'ceo' ? [ceo, lukas] : [lukas, ceo];
    await a.sync.catchUp(b.id);
    await b.sync.catchUp(a.id);
    await settle();

    assert.equal(ceo.numbers.device(n)!.name, name, 'the CEO\'s list takes its rename');
    assert.deepEqual(ceo.numbers.device(n)!.security, WORD, 'and keeps the CEO\'s security');
    assert.deepEqual(lukas.numbers.device(n)!.security, WORD, 'Lukas\'s PC ends on the CEO\'s security (pc-security.ts takes it into its settings)');
    assert.equal(lukas.numbers.device(n)!.name, name, 'and keeps its name');
    assert.deepEqual(line(lukas), line(ceo), 'both hold the same version of the row: nothing more travels');

    const calls = net.calls.length;
    await ceo.sync.catchUp(lukas.id);
    await lukas.sync.catchUp(ceo.id);
    assert.deepEqual(unitCalls({ calls: net.calls.slice(calls) } as Net, 'devices'), [], 'no loop: a further round brings no devices row');
  });
}

test('2.1.83 review: a member\'s PC that changes its own security after its first word ends on the CEO\'s again', async () => {
  const { ceo, lukas, n } = await company();
  ceo.numbers.setSecurity(n, WORD);
  await settle();
  assert.deepEqual(lukas.numbers.device(n)!.security, WORD, 'the CEO\'s word reached Lukas\'s PC');
  lukas.numbers.setSecurity(n, { ...WORD, mode: 'secure' }); // its own row written by itself (an older app, a hand edit)
  await settle();
  assert.deepEqual(ceo.numbers.device(n)!.security, WORD, 'the CEO\'s list keeps the CEO\'s word');
  assert.deepEqual(lukas.numbers.device(n)!.security, WORD, 'and it goes back to Lukas\'s PC');
});

test('2.1.83 review: while the line held for a member\'s PC is its own, a different security from it is not taken', async () => {
  const { ceo, lukas, n } = await company();
  lukas.numbers.setSecurity(n, WORD); // after its first word: not its to say, and no CEO's device said anything yet
  await settle();
  assert.deepEqual(ceo.numbers.device(n)!.security, SAID, 'the CEO\'s list keeps what it held');
});
