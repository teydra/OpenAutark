// The person's time zone at a join (devices/join-zone.ts, devices/connect.ts joinedCompany): the join's names travel with the
// whole profile and win as the newer change, so a new Linux PC on UTC once made UTC the person's zone on every PC.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { joinedCompany } from '../../../src/runtime/devices/connect.ts';
import { zoneToHand, zoneToTake } from '../../../src/runtime/devices/join-zone.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';
import { link, Net } from './sync-net.ts';
import { edit, settled, withStore, type SettingsPc } from './sync-kinds-rig.ts';

const zoneOf = (pc: SettingsPc) => (pc.store.current.profile as { timezone?: string }).timezone;

/** A: the person's PC, its zone and its system's. B: a new PC on `system` that joins, `pick`: a zone picked there before. */
async function joined(a: { zone: string; system: string }, b: { system: string; pick?: string }) {
  const net = new Net();
  const first = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger', timezone: a.zone } });
  const next = withStore(net, 'dev_b', { profile: { name: '', company: '', timezone: b.system } });
  next.device.addedAt = first.device.addedAt + 1_000; // the accepting PC adds it at the join
  next.h.clock.advance(1);
  if (b.pick) edit(next, { profile: { timezone: b.pick } });
  joinedCompany(next.h.services as unknown as RuntimeServices, 'Berger', undefined, zoneToHand(a.zone, a.system), b.system);
  link(first, next);
  await settled();
  return { first, next };
}

test('a new PC on UTC takes the person\'s zone, and every PC keeps it', async () => {
  const { first, next } = await joined({ zone: 'Europe/Vienna', system: 'Europe/Vienna' }, { system: 'UTC' });
  assert.deepEqual([zoneOf(first), zoneOf(next)], ['Europe/Vienna', 'Europe/Vienna']);
  edit(next, { profile: { timezone: 'Asia/Tokyo' } }, 10); // picked there later: that travels
  await settled();
  assert.deepEqual([zoneOf(first), zoneOf(next)], ['Asia/Tokyo', 'Asia/Tokyo']);
});

test('nor does a new PC on another real zone move the person', async () => {
  const { first, next } = await joined({ zone: 'Europe/Vienna', system: 'Europe/Vienna' }, { system: 'America/New_York' });
  assert.deepEqual([zoneOf(first), zoneOf(next)], ['Europe/Vienna', 'Europe/Vienna']);
});

test('a zone the person picked on the new PC before it joined counts', async () => {
  const { first, next } = await joined({ zone: 'Europe/Vienna', system: 'Europe/Vienna' }, { system: 'UTC', pick: 'Asia/Tokyo' });
  assert.deepEqual([zoneOf(first), zoneOf(next)], ['Asia/Tokyo', 'Asia/Tokyo']);
});

test('a server on its system\'s UTC hands none over: the laptop that joins it brings the person\'s zone', async () => {
  const { first, next } = await joined({ zone: 'UTC', system: 'UTC' }, { system: 'Europe/Vienna' });
  assert.deepEqual([zoneOf(first), zoneOf(next)], ['Europe/Vienna', 'Europe/Vienna']);
});

test('a join that writes no name writes no zone: one the person picks meanwhile on their other PC counts', async () => {
  const net = new Net();
  const first = withStore(net, 'dev_a', { profile: { name: 'Alex', company: '', timezone: 'Europe/Vienna' } });
  const next = withStore(net, 'dev_b', { profile: { name: '', company: '', timezone: 'UTC' } });
  next.device.addedAt = first.device.addedAt + 1_000;
  edit(first, { profile: { timezone: 'Asia/Tokyo' } }, 1);
  next.h.clock.advance(10);
  joinedCompany(next.h.services as unknown as RuntimeServices, '', undefined, 'Europe/Vienna', 'UTC');
  link(first, next);
  await settled();
  assert.deepEqual([zoneOf(first), zoneOf(next)], ['Asia/Tokyo', 'Asia/Tokyo']);
});

test('what is handed over, and what is taken', () => {
  assert.equal(zoneToHand('Europe/Vienna', 'Europe/Vienna'), 'Europe/Vienna');
  assert.equal(zoneToHand('UTC', 'Europe/Vienna'), 'UTC', 'UTC the person picked');
  for (const zone of ['UTC', 'Etc/UTC', 'Etc/UCT', 'GMT', 'GMT0', 'Etc/GMT+0', 'Etc/Greenwich', '+00:00']) assert.equal(zoneToHand(zone, zone), undefined, zone);
  assert.equal(zoneToHand(undefined, 'UTC'), undefined);
  assert.equal(zoneToTake('Europe/Vienna', 'UTC', 'UTC'), 'Europe/Vienna');
  assert.equal(zoneToTake('Europe/Vienna', 'Asia/Tokyo', 'UTC'), undefined, 'picked here');
  for (const bad of [undefined, null, '', 7, {}, 'Mars/Base', 'x'.repeat(65), 'UTC']) assert.equal(zoneToTake(bad, 'UTC', 'UTC'), undefined, String(bad));
});

/** Two companies on a new PC whose system runs on UTC: the first is the person's already, the second one joins. */
function twoCompanies(t: TestContext, firstZone?: string) {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const dir = path.join(temp.dir, 'companies');
  const files = { 'company-1': { profile: { name: 'Alex', company: 'One', ...(firstZone ? { timezone: firstZone } : {}) } }, 'company-2': {} };
  for (const [id, file] of Object.entries(files)) {
    mkdirSync(path.join(dir, id), { recursive: true });
    writeFileSync(path.join(dir, id, 'settings.json'), JSON.stringify(file));
  }
  const open = (id: string) => {
    const db = memoryDb();
    const recorder = recordingBus();
    const settings = new SettingsStore({
      db, bus: recorder.bus, clock: clock(), env: { locale: 'en-US', timezone: 'UTC' }, dataDir: path.join(dir, id),
      app: { dataDir: path.join(dir, id), companies: { first: path.join(dir, 'company-1'), dir } },
      sharedWatcher: (root: string) => new RootWatcher({ root, clock: clock(), watch: false }),
    });
    t.after(() => settings.close());
    settings.get();
    return { s: { settings, db } as unknown as RuntimeServices, updates: () => recorder.events.filter((entry) => entry.event === 'settings.updated').length };
  };
  return { one: open('company-1'), two: open('company-2') };
}

test('a zone the person picked in another company of the new PC stays', (t) => {
  const { two } = twoCompanies(t, 'Asia/Tokyo');
  joinedCompany(two.s, 'Two', 'Alex', 'Europe/Vienna', 'UTC');
  const { name, company, timezone } = two.s.settings.get().profile;
  assert.deepEqual([name, company, timezone], ['Alex', 'Two', 'Asia/Tokyo']);
});

test('a zone picked in another company a moment before the join, not handed over yet, stays in both', (t) => {
  const { one, two } = twoCompanies(t, 'UTC');
  two.s.settings.update({ profile: { name: 'Alex' } });
  one.s.settings.update({ profile: { timezone: 'Asia/Tokyo' } });
  joinedCompany(two.s, 'Two', undefined, 'Europe/Vienna', 'UTC');
  for (const { s } of [one, two]) assert.equal(s.settings.latest?.().profile.timezone, 'Asia/Tokyo');
});

test('so does one written into settings.json a moment before', (t) => {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const db = memoryDb();
  const settings = new SettingsStore({ db, bus: recordingBus().bus, clock: clock(), env: { timezone: 'UTC' }, dataDir: temp.dir });
  t.after(() => settings.close());
  settings.get();
  writeFileSync(path.join(temp.dir, 'settings.json'), JSON.stringify({ profile: { timezone: 'Asia/Tokyo' } }));
  joinedCompany({ settings, db }, 'Two', undefined, 'Europe/Vienna', 'UTC');
  assert.equal(settings.get().profile.timezone, 'Asia/Tokyo');
});

test('a name written into settings.json a moment before stays, the proposed one does not replace it', (t) => {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const db = memoryDb();
  const settings = new SettingsStore({ db, bus: recordingBus().bus, clock: clock(), env: { timezone: 'UTC' }, dataDir: temp.dir });
  t.after(() => settings.close());
  settings.get();
  writeFileSync(path.join(temp.dir, 'settings.json'), JSON.stringify({ profile: { name: 'Alex' } }));
  joinedCompany({ settings, db }, 'Two', 'Proposed', 'Europe/Vienna', 'UTC');
  const { name, company, timezone } = settings.get().profile;
  assert.deepEqual([name, company, timezone], ['Alex', 'Two', 'Europe/Vienna']);
});

test('company name and zone are one change; a zone that is none stops nothing', (t) => {
  const { two } = twoCompanies(t);
  joinedCompany(two.s, 'Two', undefined, 'Europe/Vienna', 'UTC');
  assert.equal(two.s.settings.get().profile.timezone, 'Europe/Vienna');
  assert.equal(two.updates(), 2, 'the profile, then the end of the first run');
  const { two: other } = twoCompanies(t);
  joinedCompany(other.s, 'Two', undefined, 'Mars/Base', 'UTC');
  const settings = other.s.settings.get();
  assert.deepEqual([settings.profile.company, settings.profile.timezone, settings.onboarding.step], ['Two', 'UTC', 'done']);
});
