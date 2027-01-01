// A guest and a member who is not the host: two linked companies' PCs on this machine (Kim's and Momo's), both windows in the
// same meeting, a guest from a browser through Kim's link. Momo's window has no guest link of its own; it and the
// guest must hear and see each other all the same, and the live chat reaches both.
// One thing is the test's own: the app takes calls.peers and calls.signal only from its desktop window (rpc/call-signal.ts),
// never from a browser page, so the test answers these two for both pages and carries the signals between them. The way of
// the signals through the runtimes has its own tests (unit/rpc/call-signal, unit/calls/call-room-peer).
// Needs the built app and an installed Chrome or Edge; alone, like every test that links devices over loopback.
// Run: npm run build && node --test test/e2e/meeting-guest-member.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { acceptOn, ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { asWindow, channel, guestBrowser, hearsAndSees, onlyRelays, openGuest, until, waitingForAdmission, watchPeers } from './lib/guest-rig.mjs';
import { localRelays } from './lib/local-relays.mjs';

const shots = process.env.WORKFORCE_SHOTS || process.env.SCREENSHOTS;

for (const access of ['company', 'restricted', 'legacy']) {
  test(access + ': a guest and a second member hear, see and read each other', { timeout: 300_000, skip: !channel }, (t) => meetingWithGuest(t, access));
}

async function meetingWithGuest(t, access) {
  const kim = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3' } });
  t.after(() => kim.stop());
  const momo = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2' }, firstRun: true });
  t.after(() => momo.stop());
  const peer = await until('Kim accepts requests', () => kim.client.call('remote.state').then(() => kim.client.call('system.info')).then((info) => info.peer), (state) => state?.status === 'open', 45_000);
  if (!peer.addresses.length) return t.skip('this machine has no LAN or tailnet address for the peer listener');
  await kim.client.call('settings.update', { profile: { company: 'Dojo', name: 'Kim' } });
  const { companyId } = (await kim.client.call('remote.state')).self;
  const { deviceId } = (await momo.client.call('remote.state')).self;
  await momo.client.call('remote.connect', { code: companyId, name: 'Momo' });
  const [ask] = await until('Momo asks', () => kim.client.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 45_000);
  await acceptOn(kim.client, momo.client, ask.id);
  await until('Momo is online', () => kim.client.call('devices.list').then((list) => list.find((device) => device.id === deviceId)?.status), (status) => status === 'online', 45_000);
  await until('Momo has the company', () => momo.client.call('settings.get').then((settings) => settings.profile.company), (name) => name === 'Dojo', 45_000);
  // a room's people see its call: Kim makes a meeting with Momo in it
  const person = (await kim.client.call('people.list')).find((one) => one.name === 'Momo');
  const title = access === 'company' ? 'Company room' : 'Review room';
  const meeting = await kim.client.call('chats.create', { title, agentIds: [], ...(access === 'legacy' ? { room: true } : { access }), people: [person.id] });

  const relays = await localRelays();
  const browser = await guestBrowser();
  t.after(async () => { await browser.close(); await relays.close(); });
  const pages = [];
  const shot = async (page, name) => { if (shots) await page.screenshot({ mask: [page.getByLabel('Guest link', { exact: true })], path: path.join(shots, access + '-' + name + '.png') }); };
  const seats = new Map([[kim, { name: 'Kim' }], [momo, { name: 'Momo' }]]);
  for (const [runtime, seat] of seats) seat.id = (await runtime.client.call('remote.state')).self.deviceId + '/device:pc';
  /** The page's socket to its runtime, with the two calls only a desktop window may make answered here. */
  const seated = (runtime, side) => (page) => {
    const me = seats.get(runtime);
    const [, other] = [...seats].find(([one]) => one !== runtime);
    me.hear = (data) => page.send(JSON.stringify({ event: 'calls.signal', data }));
    asWindow(side, (frame, send) => {
      if (frame?.method === 'calls.peers') {
        void runtime.client.call('calls.live').then(({ calls }) => {
          const there = calls.find((one) => one.callId === frame.params.callId)?.members?.some((one) => one.name === other.name);
          send({ id: frame.id, result: { me: me.id, audio: true, epoch: 1, peers: there ? [{ id: other.id, name: other.name, audio: true }] : [] } });
        });
        return true;
      }
      if (frame?.method === 'calls.signal') {
        const { conversationId, callId, to, data } = frame.params;
        const sent = to === other.id && !!other.hear;
        if (sent) other.hear({ conversationId, callId, from: me.id, data });
        send({ id: frame.id, result: { sent } });
        return true;
      }
      return false;
    })(page);
  };
  async function member(runtime) {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' })).newPage();
    page.setDefaultTimeout(30_000);
    await page.addInitScript(watchPeers);
    const side = relays.side();
    await onlyRelays(page, side);
    await page.routeWebSocket(`ws://localhost:${runtime.port}/ws`, seated(runtime, side));
    await page.goto(ownPageUrl(runtime));
    // The frame can appear before the socket opens. Let the page read its token before we replace the hash.
    await page.waitForFunction(() => !location.hash.includes('token='));
    pages.push(page);
    return page;
  }
  try {
    const host = await member(kim);
    await host.locator('.app-frame').waitFor();
    await host.evaluate(() => { location.hash = '#/calls'; });
    await host.getByRole('button', { name: 'Invite guests to ' + title, exact: true }).click();
    const field = host.getByLabel('Guest link', { exact: true });
    await until('the link', () => field.inputValue(), (value) => value.startsWith('https://'));
    const link = await field.inputValue();
    await host.getByRole('button', { name: 'Close', exact: true }).first().click();

    const seen = { asked: [], errors: [] };
    const jo = await openGuest(browser, relays.side(), link, { viewport: { width: 1280, height: 800 } }, seen);
    await jo.getByLabel('Your name').fill('Jo');
    await jo.getByRole('button', { name: 'Turn camera on' }).click();
    await jo.locator('.guest-preview video').waitFor();
    await jo.getByRole('button', { name: 'Join', exact: true }).click();
    await jo.getByText('Waiting to be let in').waitFor();
    await waitingForAdmission(jo);
    assert.equal(await jo.locator('.meeting-grid').count(), 0);
    await shot(jo, 'guest-waiting');
    await host.getByRole('group', { name: 'Jo (guest) wants to join' }).getByRole('button', { name: 'Let in' }).click();
    await host.getByRole('button', { name: 'Turn camera on' }).click();
    await until('the guest is in', () => jo.locator('.meeting-tile').count(), (count) => count >= 2);

    await until('Momo\'s PC knows the running meeting', () => momo.client.call('calls.live').then(({ calls }) => calls), (calls) => calls.some((call) => call.conversationId === meeting.id && call.state === 'running'));
    const other = await member(momo);
    await other.locator('.app-frame').waitFor();
    await other.evaluate(() => { location.hash = '#/calls'; });
    if (access === 'restricted') { // a restricted meeting asks first, also a member
      await other.getByRole('button', { name: 'Request ' + title, exact: true }).click();
      await host.getByRole('group', { name: 'Momo wants to join' }).getByRole('button', { name: 'Let in' }).click();
    }
    await other.getByRole('button', { name: 'Join ' + title, exact: true }).click();
    for (const page of [host, other, jo]) await until('three people', () => page.locator('.meeting-tile').count(), (count) => count >= 3);

    await other.getByRole('button', { name: 'Turn camera on' }).click();
    for (const page of [host, other, jo]) await page.getByRole('button', { name: 'Turn camera off' }).waitFor();
    const stats = { host: await hearsAndSees('Kim', host, 2), momo: await hearsAndSees('Momo', other, 2), jo: await hearsAndSees('Jo', jo, 2) };
    assert.match(await other.locator('.meeting-tile[aria-label^="Jo"]').innerText(), /Guest/);
    assert.ok(!/Guest/.test(await jo.locator('.meeting-tile[aria-label^="Momo"]').innerText()), 'Momo is a member');
    await shot(other, 'member-meeting-1280'); await shot(jo, 'guest-with-member-1280');

    await jo.getByRole('button', { name: 'Share screen' }).click();
    for (const page of [host, other]) await until('the guest\'s screen', () => page.locator('.meeting-screen video').evaluateAll((all) => all[0]?.videoWidth ?? 0), (width) => width > 640);
    await jo.getByRole('button', { name: 'Stop sharing' }).click();

    await jo.getByRole('button', { name: 'Chat', exact: true }).click();
    await jo.getByLabel('Message', { exact: true }).fill('Hello from Jo');
    await jo.getByRole('button', { name: 'Send' }).click();
    await other.getByRole('button', { name: 'Chat', exact: true }).click();
    const chat = other.locator('.live-chat');
    await chat.getByText('Hello from Jo').waitFor();
    await chat.getByLabel('Message', { exact: true }).fill('Hello from Momo');
    await chat.getByRole('button', { name: 'Send' }).click();
    await jo.getByText('Hello from Momo').waitFor();
    await shot(other, 'member-chat-1280');

    // the host ends it for the guest; the members' own call goes on
    await host.getByRole('button', { name: 'Leave', exact: true }).click();
    await jo.getByText('The meeting is over').waitFor();
    await until('Jo is gone at Momo\'s', () => other.locator('.meeting-tile[aria-label^="Jo"]').count(), (count) => count === 0);
    t.diagnostic(JSON.stringify(stats));
    assert.deepEqual(seen.errors, [], 'no page error');
  } catch (error) {
    for (const [at, page] of pages.entries()) await shot(page, 'failed-' + at).catch(() => undefined);
    throw error;
  }
}
