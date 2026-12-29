// A PC takes the person's name and picture from another PC of theirs: the rules alone, then two PCs on a real line.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { b64url, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { adoptCard, cardOf, UNDATED, type Card } from '../../../src/runtime/person/companies/profile.ts';
import { digestOf } from '../../../src/runtime/person/companies/rows.ts';
import { PersonCompanies, ROUND_MS } from '../../../src/runtime/person/companies/start.ts';
import { OwnDevices } from '../../../src/runtime/person/own-devices.ts';
import { localProfile, namedAt, renamedElsewhere, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { ANNA, BEN, folder, root } from './app.ts';
import { net, people, site } from './lines-net.ts';

const jpeg = (data: string) => `data:image/jpeg;base64,${data}`;
const [mine, theirs] = [jpeg('QQ=='), jpeg('Qg==')];

/** `name`: the one this PC shows before anybody saved a profile. */
function pc(t: TestContext, name = 'Test') {
  const at = root(t);
  const dataDir = folder(at, null, ANNA);
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
  const app = { dataDir, companies: { dir: at.dir, first: at.first } };
  const shown = () => { const { name, photo } = localProfile(app)!; return [name, photo]; };
  const adopt = (said: Card, picture?: string, gone = false) => adoptCard(app, ANNA, said, picture, gone);
  return { app, shown, adopt, date: () => namedAt(app, ANNA) };
}

test('a blank is filled at once, also by a name without a date; that one replaces nothing', (t) => {
  const { app, shown, adopt, date } = pc(t, '');
  const said = { name: 'Alex', at: UNDATED, digest: digestOf(theirs) };
  assert.equal(adoptCard(app, BEN, said, theirs, false), false);
  assert.deepEqual(shown(), ['', undefined], 'nothing for another person');
  assert.equal(adopt(said), true, 'its picture is still wanted');
  assert.deepEqual(shown(), ['Alex', undefined]);
  assert.equal(adopt(said, theirs), false);
  assert.deepEqual([shown(), date()], [['Alex', theirs], undefined]);
  assert.equal(adopt({ name: 'Sam', at: UNDATED, digest: digestOf(mine) }, mine), false);
  assert.deepEqual(shown(), ['Alex', theirs]);
});

test('the later name wins with its picture; an older one or the same moment changes nothing', (t) => {
  const { app, shown, adopt, date } = pc(t);
  saveProfile(app, 'Alex', mine);
  const at = date()!;
  const said = { name: 'Alex River', digest: digestOf(theirs) };
  for (const old of [at - 1, at, UNDATED]) assert.equal(adopt({ ...said, at: old }, theirs), false);
  assert.deepEqual(shown(), ['Alex', mine]);
  assert.equal(adopt({ ...said, at: at + 5 }), true);
  assert.deepEqual(shown(), ['Alex', mine], 'name and picture come together');
  assert.equal(adopt({ ...said, at: at + 5 }, theirs), false);
  assert.deepEqual([shown(), date()], [['Alex River', theirs], at + 5]);
  assert.equal(adopt({ name: 'Al', at: at + 6, digest: digestOf(mine) }, undefined, true), false);
  assert.deepEqual([shown(), date()], [['Al', theirs], at + 6], 'a picture that does not come holds no name up');
  saveProfile(app, 'Alex');
  assert.ok(date()! > at + 6, 'a name typed here is the later one again');
});

test('the same name brings its date, and a picture only into an empty place nobody emptied', (t) => {
  const { app, shown, adopt, date } = pc(t);
  saveProfile(app, 'Alex');
  const said = { name: 'Alex', at: date()! + 5, digest: digestOf(theirs) };
  assert.equal(adopt(said, theirs), false);
  assert.deepEqual([shown(), date()], [['Alex', theirs], said.at]);
  adopt({ ...said, at: said.at + 5, digest: digestOf(mine) }, mine);
  assert.deepEqual([shown(), date()], [['Alex', theirs], said.at + 5]);
  adopt({ name: 'Alex', at: said.at + 6 });
  assert.deepEqual(shown(), ['Alex', theirs], 'a device without a picture takes none away');
  saveProfile(app, 'Alex', null);
  assert.equal(adopt(said, theirs), false);
  renamedElsewhere(app, 'Alex', 'Alex River');
  assert.equal(adopt({ ...said, name: 'Alex River' }, theirs), false);
  assert.deepEqual(shown(), ['Alex River', undefined], 'the person took it away here');
  saveProfile(app, 'Alex River', mine);
  assert.deepEqual(shown(), ['Alex River', mine]);
});

test('only a word this PC could save is heard', () => {
  const good = { name: 'Alex', at: 5, digest: digestOf(mine) };
  assert.deepEqual(cardOf({ ...good, name: ' Alex ', more: 1 }), good);
  for (const bad of [undefined, null, 'Alex', { ...good, name: ' ' }, { ...good, name: 'A\nB' }, { ...good, name: 'x'.repeat(121) },
    { ...good, at: 0 }, { ...good, at: 1.5 }, { ...good, at: 9e15 }, { ...good, digest: 'x' }]) assert.equal(cardOf(bad), undefined);
});

test('two PCs on their line: the new one takes name and picture, the later name reaches the other, then both are quiet', async (t) => {
  const pcs = await people(t, ['office'], ['laptop', 'office']);
  const wire = net();
  const open = (device: NonNullable<typeof pcs.office>, name: string) => {
    const here = pc(t, name);
    const { store } = device;
    const own = new OwnDevices();
    const { links, on } = site(t, wire, device, own.kinds);
    const timers = wire.time.timers;
    own.attach({ app: here.app, timers, look: () => store.look(), blocks: () => false, kept: () => ({ cards: {} }), links: () => links });
    on.noted = () => own.noted();
    const keys = generateEd25519();
    const publicKey = rawPublic(keys.publicKey);
    const identity = { publicKey, sign: (data: Uint8Array) => signEd25519(keys.privateKey, data), deviceId: 'pc', key: b64url(publicKey) };
    const rows = new PersonCompanies({ own, timers, person: ANNA, app: here.app, store, myId: { links, sign: (data: Uint8Array) => device.speaker.sign(data) }, identity });
    t.after(() => { rows.stop(); own.close(); });
    return { ...here, links };
  };
  const office = open(pcs.office!, 'Test');
  const laptop = open(pcs.laptop!, '');
  saveProfile(office.app, 'Alex', mine);
  office.links.reach();
  laptop.links.reach();
  await wire.pass(10 * ROUND_MS);
  assert.deepEqual([laptop.shown(), laptop.date()], [['Alex', mine], office.date()]);

  saveProfile(laptop.app, 'Alex River', theirs);
  const at = laptop.date();
  await wire.pass(10 * ROUND_MS);
  for (const one of [office, laptop]) assert.deepEqual([one.shown(), one.date()], [['Alex River', theirs], at]);
});
