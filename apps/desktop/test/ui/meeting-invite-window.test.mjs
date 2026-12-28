// The organizer's headless runtime and an invited person's Electron app, linked by Company ID.
// Two isolated profiles, loopback discovery and fake engines. The meeting screen stays open
// before Join: no media or demo call. Run after building; SCREENSHOTS keeps each transition.
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { acceptOn, connect, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const executablePath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const minute = 60_000;

async function until(read, ok, label) {
  const end = Date.now() + 40_000;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`Waiting for ${label}: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

test('an invite-only meeting on two linked PCs', { timeout: 480_000 }, async (t) => {
  const office = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.6,127.0.0.5' } });
  t.after(() => office.stop());
  const host = office.client;
  await host.call('settings.update', { profile: { name: 'Kim', company: 'Studio' } });
  const peer = await until(async () => {
    await host.call('remote.state');
    const listener = (await host.call('system.info')).peer;
    return listener?.status === 'open' ? listener.addresses.length : undefined;
  }, Number.isInteger, 'the peer listener');
  if (!peer) return t.skip('no LAN or tailnet address for the peer listener');

  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-invite-'));
  // Same person as the window, not the automation client in runtime.json.
  const person = randomBytes(24).toString('hex');
  const app = await electron.launch({
    executablePath, args: [root], cwd: root, timeout: minute,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: person, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }, { discovery: '127.0.0.5,127.0.0.6' }),
  });
  let guest;
  t.after(async () => {
    guest?.close();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = async (name) => {
    if (!process.env.SCREENSHOTS) return;
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `invite-${name}.png`) });
  };
  await page.waitForSelector('.shell', { timeout: minute });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
  const info = await runtimeInfo(profile);
  guest = await connect(info.port, person);
  await guest.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  const lena = await host.call('people.save', { name: 'Lena' });
  const device = (await guest.call('remote.state')).self.deviceId;
  await guest.call('remote.connect', { code: (await host.call('remote.qr')).companyId.url, name: 'Lena' });
  const request = await until(async () => (await host.call('remote.state')).incoming[0]?.id, Boolean, 'request');
  await acceptOn(host, guest, request);
  await until(async () => (await host.call('devices.list')).find((d) => d.id === device)?.status, (s) => s === 'online', 'employee online');
  const meetings = async () => {
    await page.evaluate(() => { location.hash = '#/calls'; });
    await page.locator('.calls-page').first().waitFor();
  };
  await meetings();
  const title = 'Design review';
  const now = Date.now();
  const slot = (minutes) => ({ start: now + minutes * minute, end: now + (minutes + 30) * minute });
  const first = slot(90);
  const { id } = await host.call('chats.create', { title, access: 'restricted', people: [lena.id], when: first });
  const card = page.locator(`.meeting-card[data-chat="${id}"]`);
  const planned = page.locator('ul[aria-label="Yours"]').locator(card).filter({ hasText: /\d\d:\d\d–/ }); // its card with the time, in the group of the invited
  const read = async (rpc) => {
    const { meetings } = await rpc.call('meetings.upcoming');
    const { events } = await rpc.call('calendar.list', { from: now, to: now + 24 * 60 * minute });
    return {
      upcoming: meetings.filter((m) => m.meetingId === id).map((m) => [m.start, m.end, m.access]),
      calendar: events.filter((e) => e.meetingId === id).map((e) => [e.startAt, e.endAt]),
    };
  };
  const check = async (rpc, when, label) => {
    const expected = when ? { upcoming: [[when.start, when.end, 'restricted']], calendar: [[when.start, when.end]] }
      : { upcoming: [], calendar: [] };
    await until(() => read(rpc), (v) => isDeepStrictEqual(v, expected), label);
  };
  const both = async (when, label) => {
    await check(host, when, label + ' on organizer PC');
    await check(guest, when, label + ' on invited PC');
    for (const rpc of [host, guest]) {
      const { settings } = await rpc.call('chats.get', { id });
      assert.equal(settings.meeting, 'restricted');
      assert.deepEqual(settings.when, when);
    }
    t.diagnostic(label + ': both calendars and both Upcoming lists agree');
  };

  await t.test('both PCs schedule, move and clear the time without a stale row', async () => {
    await both(first, 'scheduled');
    await planned.waitFor();
    const before = await planned.innerText();
    await shot('01-scheduled');
    const moved = slot(180);
    await host.call('chats.update', { id, when: moved });
    await both(moved, 'moved');
    await until(() => planned.innerText(), (v) => v !== before, 'new time on card');
    await shot('02-moved');
    await host.call('chats.update', { id, when: null });
    await both(undefined, 'cleared');
    await planned.waitFor({ state: 'detached' });
    await card.getByText(title, { exact: true }).waitFor();
    await shot('03-cleared');
  });

  const soon = slot(8);
  const notices = () => page.evaluate(() => [...window.meetingNotices]);
  // Count actual notices, not renders of the same status line.
  await page.evaluate(() => {
    window.meetingNotices = new Set();
    new MutationObserver(() => {
      for (const n of document.querySelectorAll('.status-note')) {
        if (n.textContent.includes('Soon: Design review')) window.meetingNotices.add(n.dataset.notice);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const view = page.locator('.meeting-view');
  await t.test('Open on the Soon reminder leads to this meeting', async () => {
    await host.call('chats.update', { id, when: soon });
    const notice = page.locator('.status-note', { hasText: 'Soon: Design review' }).first();
    // Already due when this fresh PC started: allow its first minute for sync (tasks/due.ts SETTLE_MS).
    await notice.waitFor({ timeout: 100_000 });
    assert.equal((await notices()).length, 1);
    await shot('04-soon');
    await notice.getByRole('button', { name: 'Open', exact: true }).click();
    await view.locator('.meeting-join').waitFor();
    assert.equal(await page.evaluate(() => location.hash), `#/meeting/${id}`);
  });

  await t.test('removing the invitation clears the already open meeting without navigation', async () => {
    if (!await view.isVisible()) {
      await meetings();
      await card.locator('.meeting-card-open').click();
    }
    await view.locator('.meeting-join').waitFor();
    await view.getByText(title, { exact: true }).first().waitFor();
    await both(soon, 'invitation before removal');
    await shot('05-open');
    await host.call('chats.members', { id, remove: [lena.id] });
    await check(guest, undefined, 'withdrawal on invited PC');
    await check(host, soon, 'organizer still has the scheduled meeting');
    await view.waitFor({ state: 'detached' });
    await page.waitForFunction(() => location.hash === '#/calls');
    await page.locator('.calls-page').first().waitFor();
    assert.equal(await card.count(), 0);
    assert.equal((await host.call('chats.get', { id })).title, title);
    await page.getByText(title, { exact: false }).first().waitFor({ state: 'hidden' });
    await shot('06-withdrawn');
  });

  await t.test('the invited person’s app can no longer fetch this meeting by id', async () => {
    await assert.rejects(guest.call('chats.get', { id }), { code: 'not_found' });
  });

  await t.test('later edits stay off the removed person’s page while other updates arrive', async () => {
    const changed = 'Revised agenda';
    await host.call('chats.update', { id, title: changed, when: slot(240) });
    assert.equal((await host.call('chats.get', { id })).title, changed);
    // Let another visible change cross the link before checking the page again.
    await meetings();
    const signal = await host.call('chats.create', { title: 'Team check-in', access: 'company' });
    await page.locator(`.meeting-card[data-chat="${signal.id}"]`).waitFor();
    assert.equal(await card.count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /Design review|Revised agenda/);
    assert.deepEqual(await read(guest), { upcoming: [], calendar: [] });
    await assert.rejects(guest.call('chats.get', { id }), { code: 'not_found' });
    await shot('07-later');
    assert.equal((await notices()).length, 1, 'one reminder on the employee desktop');
  });

  await t.test('a stale notification address returns to Meetings without Join', async () => {
    await page.evaluate((id) => {
      window.sawJoin = false;
      new MutationObserver(() => { if (document.querySelector('.meeting-join')) window.sawJoin = true; })
        .observe(document.body, { childList: true, subtree: true });
      location.hash = '#/meeting/' + id;
    }, id);
    await page.waitForFunction(() => location.hash === '#/calls');
    assert.equal(await page.evaluate(() => window.sawJoin), false);
  });
  assert.deepEqual(errors, []);
});
