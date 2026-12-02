// 2.12.2026 (S9: ten rows of one phone after reinstalls): a phone that pairs again can end its older rows – same name, same
// person, not in use – only when Accept ticked "Replace the old …"; the rows are found again at Accept, a live or a foreign
// row stays, and "not seen for 30 days" takes phones and browsers only (shared/model/device-stale.ts). identity-sync P8: a phone
// has no token – an ended row is a removed row of the devices list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SettingsService } from '../../../src/runtime/contracts.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { oldTwins, PHONE_IN_USE_MS, unseenDevices } from '../../../src/shared/model/device-stale.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { replaceable, replaceText, unseenText } from '../../../src/ui/settings/connect-text.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readDecide } from '../../../src/runtime/remote/shown.ts';
import { ManualClock, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';

const DAY = 24 * 60 * 60_000;

function setup() {
  const settings = { pwa: { enabled: true, bind: 'localhost' as const } };
  const push = new PushService({ db: memoryDb(), clock: new ManualClock(), log: silentLog, vapid: async () => { throw new Error('not in these tests'); } });
  const { bus } = recordingBus();
  const clock = new ManualClock();
  const db = memoryDb();
  const pwa = new PwaService({
    db, clock, bus, log: silentLog, push, port: () => 47811, qr: async () => 'data:image/png;base64,',
    settings: { get: () => settings, update: () => settings } as unknown as SettingsService, interfaces: () => ({}),
    serveStatus: async () => undefined as unknown as string,
  });
  const repo = new DevicesRepo(db);
  const ended = (id: string) => Boolean(repo.get(id)?.revokedAt);
  return { pwa, clock, repo, ended };
}

const key = (byte: number) => Buffer.alloc(32, byte).toString('base64url');
const SM = 'samsung SM-G960U';

test('Accept with "Replace the old …" ends the older rows of the same name, and only those', async () => {
  const { pwa, clock, ended } = setup();
  const first = pwa.pairPhone({ id: 'dev_old000000001', name: SM, publicKey: key(1) });
  const second = pwa.pairPhone({ id: 'dev_old000000002', name: SM, publicKey: key(2) });
  const other = pwa.pairPhone({ id: 'dev_pixel0000001', name: 'Pixel 8', publicKey: key(3) });
  clock.advance(PHONE_IN_USE_MS + 1000);
  assert.deepEqual(pwa.twinsOf(SM).map((row) => row.id).sort(), ['dev_old000000001', 'dev_old000000002'], 'the offer lists both old rows');
  const fresh = pwa.pairPhone({ id: 'dev_new000000001', name: SM, publicKey: key(4), replace: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ended(first.deviceId), true, 'the old row ends (removed, not just hidden)');
  assert.equal(ended(second.deviceId), true);
  assert.equal(ended(other.deviceId), false, 'another phone model stays');
  assert.equal(ended(fresh.deviceId), false);
});

test('without the tick nothing ends, and a row in use or of another person stays even with it', async () => {
  const { pwa, clock, repo, ended } = setup();
  const old = pwa.pairPhone({ id: 'dev_old000000001', name: SM, publicKey: key(1) });
  clock.advance(PHONE_IN_USE_MS + 1000);
  pwa.pairPhone({ id: 'dev_new000000001', name: SM, publicKey: key(2) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ended(old.deviceId), false, 'no tick: both rows stay');
  // the old phone was just in touch: it is in use now, so "Replace" leaves it alone
  repo.upsert({ ...repo.get(old.deviceId)!, lastSeenAt: clock.now() });
  pwa.pairPhone({ id: 'dev_new000000002', name: SM, publicKey: key(3), replace: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ended(old.deviceId), false, 'a row used in the last minutes is not replaced');
  assert.deepEqual(pwa.twinsOf('nobody'), []);
});

test('oldTwins and unseenDevices: the same name and person, offline, never a PC or this installation', () => {
  const now = Date.UTC(2026, 11, 2, 9, 0, 0);
  const row = (over: Partial<Device>): Device => ({
    id: 'dev_x', name: SM, kind: 'phone', role: 'client', fingerprint: 'f', addresses: [], caps: {}, status: 'offline', self: false, lastSeenAt: now - DAY, ...over,
  });
  const rows = [
    row({ id: 'dev_a' }), row({ id: 'dev_inuse', lastSeenAt: now - 60_000 }), row({ id: 'dev_person', personId: 'per_1' }), row({ id: 'dev_pc', kind: 'pc' }),
    row({ id: 'dev_self', self: true }), row({ id: 'dev_gone', revokedAt: now - 1, status: 'revoked' }), row({ id: 'dev_model', name: 'Pixel 8' }),
  ];
  assert.deepEqual(oldTwins(rows, SM, undefined, now, 'dev_new').map((entry) => entry.id), ['dev_a']);
  assert.deepEqual(oldTwins(rows, SM, 'per_1', now).map((entry) => entry.id), ['dev_person']);
  const stale = [
    row({ id: 'dev_30', lastSeenAt: now - 30 * DAY }), row({ id: 'dev_29', lastSeenAt: now - 29 * DAY }), row({ id: 'dev_browser', kind: 'browser', lastSeenAt: now - 40 * DAY }),
    row({ id: 'dev_pc', kind: 'pc', lastSeenAt: now - 90 * DAY }), row({ id: 'dev_self', self: true, lastSeenAt: now - 90 * DAY }),
    row({ id: 'dev_never', lastSeenAt: undefined }), row({ id: 'dev_paired', lastSeenAt: undefined, pairedAt: now - 31 * DAY }),
  ];
  assert.deepEqual(unseenDevices(stale, now).map((entry) => entry.id), ['dev_30', 'dev_browser', 'dev_paired']);
});

test('the Accept row shows the older rows of the picked person, and the confirmation names what goes', () => {
  const replaces = [{ id: 'dev_a', name: SM, lastSeenAt: 1 }, { id: 'dev_b', name: SM, lastSeenAt: 3 }, { id: 'dev_c', name: SM, personId: 'per_1' }];
  assert.deepEqual(replaceable(replaces, '').map((row) => row.id), ['dev_a', 'dev_b'], 'Me: the rows without a person');
  assert.deepEqual(replaceable(replaces, 'per_1').map((row) => row.id), ['dev_c']);
  assert.deepEqual(replaceable(undefined, ''), []);
  const time = (at: number) => `t${at}`;
  assert.equal(replaceText([replaces[0]!], time), `Replace the old ${SM} (last used t1)`);
  assert.equal(replaceText(replaces.slice(0, 2), time), `Replace the 2 old ${SM} (last used t3)`);
  const text = unseenText(Array.from({ length: 8 }, (_, at) => ({ name: `Phone ${at}`, lastSeenAt: at + 1 })), time);
  assert.equal(text.title, 'Remove 8 devices not seen for 30 days?');
  assert.match(text.body, /Phone 0 \(last used t1\), .*Phone 5 \(last used t6\) and 2 more\./);
  assert.equal(unseenText([{ name: 'Browser' }], time).title, 'Remove 1 device not seen for 30 days?');
});

test('the one pairing flow carries the tick: remote.decide takes replace, never on by default', () => {
  const id = 'rr_0123456789abcdef';
  assert.equal(readDecide({ id, accept: true, replace: true }, true).replace, true);
  assert.equal(readDecide({ id, accept: true }, true).replace, undefined);
  assert.equal(readDecide({ id, accept: true, replace: false }, true).replace, undefined);
});