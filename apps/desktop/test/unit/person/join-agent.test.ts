// What an agent enters for the person (person/join-tool.ts): what she said counts for what asked before she said it, and for one
// try; after a wrong entry it is her turn at the screen. Whole devices join.

import { before, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetDriven } from '../../../src/runtime/chat/driven-input.ts';
import { useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import { ASK } from '../../../src/runtime/person/join-tool.ts';
import { asked, says, talking, text, wrong } from './agent-rig.ts';
import { press, until, type Home } from './homes.ts';
import { Air } from './joining-air.ts';
import { digitsOf, firstHome, isIn, joiningOf, LIMITS, names, newcomer, numberOf, rings, stopOf } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';

const outside = mkdtempSync(path.join(os.tmpdir(), 'wf-agent-'));
before((t) => { (t as TestContext).after(() => rmSync(outside, { recursive: true, force: true })); });
let round = 0;
beforeEach(() => { useOutsideFolder(path.join(outside, String(++round))); resetDriven(); });

const TYPES = /types the numbers on this PC/;
/** "New numbers" on the new device. */
async function anew(phone: Home, office: Home): Promise<string> {
  await stopOf(phone);
  await phone.service.joinAgain(press());
  const digits = await digitsOf(phone);
  await rings(office);
  return digits;
}

test('what the person said before the device asked is no word about that device', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, phone] = [await firstHome(t, 'Office', at), await newcomer(t, 'Phone', at)];
  const { add, says: person } = await talking(t, office);
  // "Remind me in 15 minutes", for each two digits there are: one of them is what the device will show.
  await person(`Remind me in ${Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0')).join(' or ')} minutes`);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  assert.ok(text(await add({ digits })).includes(ASK), 'as if nothing had been said');
  assert.equal(await names(office), 'Office');
  assert.equal((await joiningOf(phone))?.digits, digits, 'and nothing was tried');
  await person(digits);
  assert.equal(says(await add({ digits })).ok, true);
  await isIn(phone);
});

test('one line is good for one try: the second device needs a line of its own', async (t) => {
  const [at, air] = [await meetingServer(t, { limits: LIMITS }), new Air(t)]; // the phone asks without that server, the tablet is an older version
  const [office, phone, tablet] = [await firstHome(t, 'Office', at, air.on('Office')), await newcomer(t, 'Phone', undefined, air.on('Phone')), await newcomer(t, 'Tablet', at)];
  const { add, says: person } = await talking(t, office);
  await phone.service.join({ number: await numberOf(office) }, {}, press());
  const digits = await digitsOf(phone);
  await rings(office);
  await tablet.service.join({ number: await numberOf(office) }, {}, press());
  const second = await digitsOf(tablet);
  assert.match(`${digits} ${second}`, /^[0-9]{4} [0-9]{2}$/);
  await person(`One shows ${digits}, the other ${second}`);
  assert.equal(says(await add({ digits })).device, 'Phone');
  await rings(office);
  assert.ok(text(await add({ digits: second })).includes(ASK));
  assert.equal(await names(office), 'Office,Phone');
  assert.equal((await joiningOf(tablet))?.digits, second, 'and nothing was tried');
  await person(second);
  assert.equal(says(await add({ digits: second })).ok, true);
  await isIn(tablet);
});

test('after a wrong entry no agent of this PC enters, also after a restart, until the person has typed two digits herself', async (t) => {
  const at = await meetingServer(t, { limits: LIMITS });
  const { office, phone, digits: shown, add, says: person } = await asked(t, at);
  await person(wrong(shown));
  const answer = says(await add({ digits: wrong(shown) }));
  assert.match(answer.note!, /did not match/);
  assert.match(answer.note!, TYPES);
  const refused = async (talk: Pick<Awaited<ReturnType<typeof talking>>, 'add' | 'says'>, digits: string) => {
    const unsaid = await talk.add({ digits });
    await talk.says(digits);
    for (const one of [unsaid, await talk.add({ digits }), await talk.add()]) assert.match(says(one).note!, TYPES);
    assert.equal(await names(office), 'Office');
    assert.equal((await joiningOf(phone))?.digits, digits, 'nothing was tried');
  };
  await refused({ add, says: person }, await anew(phone, office));
  await office.restart();
  const later = await talking(t, office);
  const digits = await anew(phone, office);
  await refused(later, digits);
  assert.ok('ok' in await office.service.enter(digits, press()), 'the person types them');
  await isIn(phone);
  const tablet = await newcomer(t, 'Tablet', at);
  await tablet.service.join({ number: await numberOf(office) }, {}, press());
  const next = await digitsOf(tablet);
  await rings(office);
  await later.says(next);
  assert.equal(says(await later.add({ digits: next })).device, 'Tablet', 'and the agent may enter again');
});