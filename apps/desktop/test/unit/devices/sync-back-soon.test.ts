// Gone briefly and back is not a new PC (devices/sync/back-soon.ts and its use in service.ts linkUps, Einfach-Runde 2,
// point 7; live 30.11.: company-4's linked PC flapped every 101 s – 11 s gone, 90 s back – and each time every folder was
// rescanned, every login read and the readings asked again). A link that comes up within BACK_SOON_MS of a complete
// catch-up of this process runs as one that stayed up; an incomplete run, a cursor from before this start, a longer
// break or a goodbye of that PC (quit, update) brings the full catch-up. Real stamps on a memory database, fake parts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { DevicesRepo, publicDevice } from '../../../src/runtime/devices/repo.ts';
import { BACK_SOON_MS, backSoon } from '../../../src/runtime/devices/sync/back-soon.ts';
import { linkUps, type LinkUpParts } from '../../../src/runtime/devices/sync/service.ts';
import { Stamps } from '../../../src/runtime/devices/sync/stamps.ts';
import { ManualClock, memoryDb, recordingBus } from './fakes.ts';
import { record } from './sync-net.ts';

const START = 1_000_000;

function fixture() {
  const clock = new ManualClock(START);
  const db = memoryDb();
  const repo = new DevicesRepo(db);
  repo.upsert(record('dev_b', { caps: { version: '0.3.23' } }));
  const { bus } = recordingBus();
  const stamps = new Stamps(db, clock, '0.3.23');
  const back = backSoon({ bus, clock }, stamps);
  const flags: Array<{ step: string; again?: boolean; scan?: boolean }> = [];
  let filesDone: boolean | number = true;
  const parts: LinkUpParts = {
    roster: { linkUp: async (_peer, again) => { flags.push({ step: 'roster', again }); } },
    tabs: { catchUp: async () => true },
    rows: { catchUp: async () => true, resume: () => undefined },
    ledger: { catchUp: async () => { flags.push({ step: 'ledger' }); return true; } },
    secrets: { catchUp: async () => true },
    logins: { catchUp: async (_peer, again) => { flags.push({ step: 'logins', again }); return true; } },
    readings: { catchUp: async (_peer, again) => { flags.push({ step: 'readings', again }); return true; } },
    share: { catchUp: async (_peer, again) => { flags.push({ step: 'share', again }); } },
    files: { catchUp: async (_peer, _since, options) => { flags.push({ step: 'files', scan: options?.scan }); return filesDone; } },
  };
  const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };
  const run = linkUps({ clock, log: silent }, stamps, parts, () => true, back.soon);
  /** One link-up of dev_b; what the steps were told. */
  const linkUp = async () => {
    flags.length = 0;
    run('dev_b');
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    return {
      again: flags.find((flag) => flag.step === 'logins')?.again,
      scan: flags.find((flag) => flag.step === 'files')?.scan,
      ledger: flags.some((flag) => flag.step === 'ledger'),
    };
  };
  return { clock, db, repo, bus, stamps, back, run, linkUp, setFiles: (done: boolean | number) => { filesDone = done; } };
}

test('point 7: the first link-up of this process is the full catch-up; back 11 s later it runs as a link that stayed up', async () => {
  const f = fixture();
  assert.deepEqual(await f.linkUp(), { again: false, scan: true, ledger: true }, 'nothing known yet: everything whole, the files rescanned');
  f.clock.advance(90_000 + 11_000); // the 101-s cycle of company-4: 90 s up, 11 s gone
  assert.deepEqual(await f.linkUp(), { again: true, scan: false, ledger: false }, 'only since the cursors: no rescan, no login reread, no readings asked again');
  f.clock.advance(60_000);
  assert.deepEqual(await f.linkUp(), { again: true, scan: false, ledger: false }, 'and again: its run of a minute ago was complete too');
});

test('point 7: a break longer than BACK_SOON_MS, or a cursor from before this start, brings the full catch-up', async () => {
  const f = fixture();
  await f.linkUp();
  f.clock.advance(BACK_SOON_MS);
  assert.equal((await f.linkUp()).again, false, 'gone for minutes: a new link');

  const g = fixture();
  g.stamps.setCursor('dev_b', START - 1, 'rows');
  g.stamps.setCursor('dev_b', START - 1, 'files');
  assert.equal(g.back.soon('dev_b'), false, 'a complete run of the process before this start: what this PC missed meanwhile is unknown');
});

test('point 7: when the files of the last run did not all arrive, the next link-up is the full one', async () => {
  const f = fixture();
  f.setFiles(false);
  await f.linkUp();
  f.setFiles(true);
  f.clock.advance(11_000);
  assert.deepEqual(await f.linkUp(), { again: false, scan: true, ledger: true }, 'the files cursor stayed behind the rows cursor');
  f.clock.advance(11_000);
  assert.equal((await f.linkUp()).again, true, 'that one completed: the next short break is a short break');
});

test('point 7: a goodbye of that PC (an update, a quit) since the last run brings the full catch-up once', async () => {
  const f = fixture();
  await f.linkUp();
  f.clock.advance(30_000);
  const away = f.repo.patch('dev_b', { status: 'offline', away: { reason: 'update', at: f.clock.now() } })!;
  f.bus.emit('device.upserted', publicDevice(away));
  f.clock.advance(30_000);
  assert.deepEqual(await f.linkUp(), { again: false, scan: true, ledger: true }, 'it restarted: everything whole again');
  f.clock.advance(11_000);
  assert.equal((await f.linkUp()).again, true, 'the goodbye counts once');
  f.back.stop();
});
