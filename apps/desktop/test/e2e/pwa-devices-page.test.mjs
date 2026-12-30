// Settings › Devices on a phone and on a wide page (2.1.163, CEO 22.12.2026: "list the users and below each their devices"): one
// device and twelve of three people – two phones of one model, a PC inside a phone, a browser of nobody. The person using the
// page stands first and open; everyone else is in the list "Other users", closed until it is opened and gone where there is
// nobody else (23.12.2026). "This phone" is marked once and is the first row, each "…" stays beside its row, nothing scrolls
// sideways; with the connection gone the same persons stay and no other device claims to be connected.
// A test runtime has one device, so the answers for devices.list, people.list and session.info's `device` are made up on the way.
// Uses an installed Chrome or Edge through playwright-core (never downloads one), or AUTARK_TEST_CHROMIUM; skipped without.
// SCREENSHOTS=<folder> keeps the screenshots (360 and 1280 px, light and dark).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const executablePath = process.env.AUTARK_TEST_CHROMIUM;
const channel = executablePath ? undefined : process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.SCREENSHOTS;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ago = (ms) => Date.now() - ms;
const device = (n, id, name, kind, user, userName, extra = {}) => ({
  id, n, user, userName, name, kind, role: kind === 'pc' ? 'home' : 'client', fingerprint: String(n).padEnd(64, '0'), addresses: [],
  caps: kind === 'pc' ? { version: '0.3.76' } : {}, status: 'offline', self: false, pairedAt: ago(n * DAY), ...extra,
});
const IN_HAND = 'dev_phone_new';
const MODEL = 'Samsung Galaxy S23 Ultra';
const one = () => [device(1, IN_HAND, MODEL, 'phone', 1, 'Alex Example', { lastSeenAt: ago(9 * MIN) })];
const twelve = () => [
  device(1, 'dev_office', 'Office PC', 'pc', 1, 'Alex Example', { self: true, status: 'online', security: { mode: 'trust' } }),
  device(2, 'dev_laptop', 'Laptop', 'pc', 1, 'Alex Example', { status: 'online', via: 'direct', security: { mode: 'trust' } }),
  device(3, 'dev_workshop', 'Workshop', 'pc', 1, 'Alex Example', { lastSeenAt: ago(3 * DAY), away: { reason: 'quit', at: ago(3 * DAY) } }),
  device(4, 'dev_phone_old', MODEL, 'phone', 1, 'Alex Example', { lastSeenAt: ago(20 * DAY), status: 'online' }),
  device(9, IN_HAND, MODEL, 'phone', 1, 'Alex Example', { lastSeenAt: ago(9 * MIN) }),
  device(10, 'dev_inside', 'Linux on Galaxy', 'pc', 1, 'Alex Example', { status: 'online', via: 'tunnel', caps: { version: '0.3.76', onPhone: IN_HAND } }),
  device(5, 'dev_anna_pc', 'Reception', 'pc', 2, 'Anna Berger', { status: 'online', via: 'tunnel', member: true, personId: 'per_anna00001' }),
  device(6, 'dev_anna_phone', 'Pixel 8', 'phone', 2, 'Anna Berger', { lastSeenAt: ago(2 * MIN), commOnly: true }),
  device(7, 'dev_noah_pc', 'Studio Mac with a rather long name of its own', 'pc', 3, 'Noah Lindner', { lastSeenAt: ago(5 * 60 * MIN), member: true, personId: 'per_noah00001' }),
  device(8, 'dev_noah_phone', 'iPhone 15', 'phone', 3, 'Noah Lindner', { lastSeenAt: ago(DAY) }),
  device(11, 'dev_noah_web', 'Chrome on Windows', 'browser', 3, 'Noah Lindner', { lastSeenAt: ago(6 * DAY) }),
  { ...device(12, 'dev_nobody', 'Edge on Windows', 'browser', undefined, undefined, { lastSeenAt: ago(40 * DAY) }), user: undefined },
];
const colleague = (id, name, value, color) => ({
  id, name, title: '', avatar: { kind: 'initials', value, color }, status: 'active', owner: false, role: 'member',
  scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 1, updatedAt: 1, joinedAt: 1,
});

/** What the page says: per person the heading, "You", and each row's name, mark and state. */
const read = (page) => page.evaluate(() => [...document.querySelectorAll('#settings-devices .device-person')].map((person) => ({
  name: person.querySelector('h4')?.textContent ?? '', you: Boolean(person.querySelector('.device-you')), face: Boolean(person.querySelector('.device-person-head .avatar')),
  rows: [...person.querySelectorAll('.device-row')].map((row) => ({
    name: row.querySelector('.device-name')?.textContent, here: row.querySelector('.device-here')?.textContent, under: row.classList.contains('under'),
    state: row.querySelector('.device-state > span:last-child')?.textContent, facts: row.querySelector('.device-facts')?.textContent,
    beside: (() => { const more = row.querySelector('.device-more'); return !more || more.getBoundingClientRect().top < row.querySelector('.set-row-hint').getBoundingClientRect().bottom; })(),
  })),
})));

/** The closed list of everyone else: its words and whether it is open. Undefined: there is none. */
const others = (page) => page.evaluate(() => {
  const button = document.querySelector('#settings-devices .device-others .fold-head button');
  return button ? [button.textContent.trim(), button.getAttribute('aria-expanded')] : undefined;
});

test('Settings › Devices lists each person with their devices, the phone in the hand first', { timeout: 240_000, skip: !channel && !executablePath }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  await runtime.client.call('settings.update', { profile: { name: 'Alex Example', company: 'Demo Workshop' } });
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const errors = [];

  /** The page at one size with a list of its own; `away()` cuts its connection. */
  const open = async (size, list) => {
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: size.width < 600 ? 2 : 1, ...(size.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
    let gone = false;
    const sockets = new Set();
    await context.routeWebSocket(/\/ws$/, (ws) => {
      if (gone) { ws.close(); return; }
      const server = ws.connectToServer();
      sockets.add(ws);
      const asked = new Map();
      ws.onMessage((raw) => {
        try { const frame = JSON.parse(String(raw)); if (frame.method) asked.set(frame.id, frame.method); } catch { /* passed on */ }
        server.send(raw);
      });
      server.onMessage((raw) => {
        let frame;
        try { frame = JSON.parse(String(raw)); } catch { ws.send(raw); return; }
        if (frame.event === 'device.upserted') return; // the test runtime's own PC, not of this list
        const method = frame.result === undefined ? undefined : asked.get(frame.id);
        if (method === 'devices.list') frame.result = list();
        else if (method === 'session.info') frame.result = { ...frame.result, device: IN_HAND };
        else if (method === 'people.list') frame.result = [...frame.result, colleague('per_anna00001', 'Anna Berger', 'AB', '#7a1f5c'), colleague('per_noah00001', 'Noah Lindner', 'NL', '#1f4d7a')];
        else { ws.send(raw); return; }
        ws.send(JSON.stringify(frame));
      });
    });
    const page = await context.newPage();
    const asked = new Map(); // icon -> when it was asked for, how it ended and how long it took
    const iconOf = (request) => /\/icons\/([\w-]+)\.svg/.exec(request.url())?.[1];
    page.on('request', (request) => { const name = iconOf(request); if (name && !asked.get(name)?.done) asked.set(name, { at: Date.now() }); });
    const ended = (how) => (request) => { const name = iconOf(request); if (name) asked.set(name, { ...asked.get(name), done: how, ms: Date.now() - (asked.get(name)?.at ?? Date.now()) }); };
    page.on('requestfinished', ended('loaded'));
    page.on('requestfailed', ended('failed'));
    /** Each row's icon is a file of its own: a picture taken before it came shows a gap. */
    const icons = async () => {
      const names = await page.evaluate(() => [...new Set([...document.querySelectorAll('.device-icon')].map((icon) => /icons\/([\w-]+)\.svg/.exec(icon.style.getPropertyValue('--icon'))?.[1]))]);
      const until = Date.now() + 20_000;
      while (names.some((name) => asked.get(name)?.done !== 'loaded') && Date.now() < until) await page.waitForTimeout(50);
      const seen = names.map((name) => [name, asked.get(name)?.done ?? 'not asked for', asked.get(name)?.ms]);
      t.diagnostic(`icons at ${size.width}px: ${JSON.stringify(seen)}`);
      assert.ok(seen.every(([, how]) => how === 'loaded'), `every icon loads: ${JSON.stringify(seen)}`);
      await page.waitForTimeout(200);
    };
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(ownPageUrl(runtime));
    await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')), null, { timeout: 30_000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => { location.hash = '#/settings/devices'; });
    await page.locator('#settings-devices .device-row').first().waitFor({ timeout: 15_000 });
    await icons();
    return { page, context, icons, away: async () => { gone = true; for (const ws of sockets) await ws.close().catch(() => undefined); } };
  };
  /** The whole list as one picture: the screen's height grows for it. */
  const shoot = async (page, size, name) => {
    if (!shots) return;
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize(size);
      await page.locator('#settings-devices').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`) });
      await page.setViewportSize({ width: size.width, height: 2600 });
      await page.waitForTimeout(400);
      await page.locator('#settings-devices').screenshot({ path: path.join(shots, `${name}-whole-${colorScheme}.png`) });
    }
    await page.setViewportSize(size);
  };

  for (const [label, size] of [['phone', { width: 360, height: 740 }], ['desktop', { width: 1280, height: 820 }]]) {
    const single = await open(size, one);
    const alone = await read(single.page);
    assert.deepEqual(alone.map(({ name, you, rows }) => [name, you, rows.map((row) => [row.name, row.here, row.state])]), [['Alex Example', true, [[MODEL, 'This phone', 'Connected now']]]], label);
    assert.equal(await others(single.page), undefined, 'nobody else, no list of others');
    await shoot(single.page, size, `${label}-1`);
    await single.context.close();

    const many = await open(size, twelve);
    assert.deepEqual((await read(many.page)).map((person) => [person.name, person.rows.length]), [['Alex Example', 6]], `${label}: only the person's own stand open`);
    assert.deepEqual(await others(many.page), ['Other users6 devices', 'false']);
    await shoot(many.page, size, `${label}-12-closed`);
    await many.page.locator('#settings-devices .device-others .fold-head button').click();
    assert.deepEqual(await others(many.page), ['Other users6 devices', 'true']);
    await many.icons();
    const seen = await read(many.page);
    await shoot(many.page, size, `${label}-12`);
    assert.deepEqual(seen.map(({ name, you, face }) => [name, you, face]), [['Alex Example', true, true], ['Anna Berger', false, true], ['Noah Lindner', false, true], ['Other devices', false, false]], label);
    const rows = seen.flatMap((person) => person.rows);
    assert.equal(rows.length, 12, 'every device once');
    assert.deepEqual(rows.filter((row) => row.here).map((row) => row.name), [MODEL], 'one mark');
    assert.deepEqual([rows[0].here, rows[0].state, rows[1].name, rows[1].under], ['This phone', 'Connected now', 'Linux on Galaxy', true], 'the phone in the hand first, its PC under it');
    assert.ok(await many.page.evaluate(() => document.querySelector('#settings-devices').compareDocumentPosition(document.querySelector('#settings-add-device')) & Node.DOCUMENT_POSITION_FOLLOWING), 'the devices before the way to add one');
    assert.match(rows[1].facts, /^Linux inside this phone.s Autark app, no screen or browser · /);
    assert.equal(rows.find((row) => row.name === 'iPhone 15').state, 'Last seen yesterday');
    const twins = rows.filter((row) => row.name === MODEL);
    assert.ok(twins.length === 2 && twins.every((row) => /Added /.test(row.facts)) && twins[0].facts !== twins[1].facts, 'two of one model differ');
    assert.match(twins[1].state, /^Last seen /, 'a stored "online" of a phone is not believed');
    assert.ok(rows.every((row) => row.beside), `${label}: "…" beside its row: ${JSON.stringify(rows.filter((row) => !row.beside))}`);
    const overflow = await many.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${label}: no sideways scroll (${overflow}px)`);

    if (label === 'phone') {
      await many.away();
      await many.page.locator('.device-here').filter({ visible: true }).first().waitFor();
      await many.page.locator('.device-row').first().filter({ hasText: 'No PC is answering' }).waitFor({ timeout: 15_000 });
      const offline = await read(many.page);
      await shoot(many.page, size, 'phone-12-offline');
      assert.deepEqual(offline.map((person) => person.name), seen.map((person) => person.name), 'the same persons without a PC');
      assert.deepEqual(offline.map((person) => person.rows.map((row) => row.name)), seen.map((person) => person.rows.map((row) => row.name)), 'in the same order');
      assert.equal(offline[0].rows[0].here, 'This phone');
      assert.ok(offline.flatMap((person) => person.rows).every((row) => !/^Connected now/.test(row.state)), JSON.stringify(offline));
    }
    await many.context.close();
  }
  assert.deepEqual(errors, []);
});
