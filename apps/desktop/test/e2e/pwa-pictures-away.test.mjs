// Stanislaus 22.12.2026: a phone that has shown his picture, the company's and an agent's draws them at its next start with
// no PC reachable, and the plans and the people stay (ui/pwa/kept-pictures.ts, device-copy.ts). A phone-width page of a
// test company: connected, the connection lost, started again without it; a removed picture does not come back.
// The test engine has no plan logins, so the page's answers for usage.list and accounts.list are made up on the way.
// Uses an installed Chrome or Edge through playwright-core (never downloads one), or AUTARK_TEST_CHROMIUM; skipped without.
// SCREENSHOTS=<folder> keeps the screenshots (360 px).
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

const H = 3_600_000;
const limits = (five, week) => ({ readAt: Date.now(), stale: false, windows: [
  { name: '5h', windowMinutes: 300, usedPercent: five, resetsAt: Date.now() + 2 * H },
  { name: 'weekly', windowMinutes: 10_080, usedPercent: week, resetsAt: Date.now() + 72 * H }] });
const PLANS = [['acc-1', 'claude', 'studio', 38, 24], ['acc-2', 'codex', 'labor', 20, 65]];
const FAKED = {
  'usage.list': () => PLANS.map(([accountId, provider, label, five, week], at) => ({ accountId, provider, label, name: label, active: at === 0,
    weeklyRemainingPercent: 100 - week, weeklyResetsAt: Date.now() + 72 * H, limits: limits(five, week) })),
  'accounts.list': () => PLANS.map(([id, provider, label, five, week], at) => ({ id, provider, label, auth: 'cli', state: 'ok', priority: at, enabled: true,
    detected: false, createdAt: at + 1, email: `${label}@example.org`, limits: limits(five, week) })),
};

/** A drawn picture as PNG base64: a coloured ground with a sign on it. */
const draw = (page, ground, sign) => page.evaluate(([fill, text]) => {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 256;
  const pen = canvas.getContext('2d');
  pen.fillStyle = fill; pen.fillRect(0, 0, 256, 256);
  pen.fillStyle = '#fff'; pen.font = 'bold 170px sans-serif'; pen.textAlign = 'center'; pen.textBaseline = 'middle';
  pen.fillText(text, 128, 138);
  return canvas.toDataURL('image/png').split(',')[1];
}, [ground, sign]);

/** Every avatar on the page: its name, and whether a picture is really drawn in it. */
const faces = (page) => page.evaluate(() => [...document.querySelectorAll('.avatar')].filter((el) => el.getBoundingClientRect().width > 0)
  .map((el) => ({ name: el.getAttribute('aria-label'), drawn: Boolean(el.querySelector('img')?.naturalWidth), text: el.textContent })));

test('pictures and plans stay on a phone that starts without its PC', { timeout: 240_000, skip: !channel && !executablePath }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  const blank = await context.newPage();
  const upload = async (name, ground, sign) => (await runtime.client.call('files.upload', { name, mime: 'image/png', dataBase64: await draw(blank, ground, sign) })).id;
  const own = await upload('own.png', '#1f7a4d', '☺');
  const logo = await upload('logo.png', '#7a1f5c', '◆');
  const agentPicture = await upload('agent.png', '#1f4d7a', '★');
  await blank.close();
  await runtime.client.call('settings.update', { profile: { name: 'Alex Example', company: 'Demo Workshop', avatarFileId: own, logoFileId: logo } });
  const [agent] = await runtime.client.call('agents.list');
  await runtime.client.call('agents.update', { id: agent.id, patch: { avatar: { kind: 'image', value: agentPicture } } });

  let away = false;
  const sockets = new Set();
  await context.routeWebSocket(/\/ws$/, (ws) => {
    if (away) { ws.close(); return; }
    const server = ws.connectToServer();
    sockets.add(ws);
    ws.onMessage((raw) => {
      let frame;
      try { frame = JSON.parse(String(raw)); } catch { /* passed on */ }
      const answer = FAKED[frame?.method];
      if (answer) ws.send(JSON.stringify({ id: frame.id, result: answer() }));
      else server.send(raw);
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const go = async (hash) => { await page.evaluate((to) => { location.hash = to; }, hash); await page.waitForTimeout(900); };
  const menu = page.locator('.profile-menu');
  /** The screens he looks at, one picture each; answers what the profile menu shows. */
  const round = async (state) => {
    await go('#/chats'); await shot(`${state}-1-chats`);
    const chats = await faces(page);
    await page.getByRole('button', { name: 'Profile menu' }).first().click();
    await menu.waitFor();
    await page.waitForTimeout(500);
    await shot(`${state}-2-menu`);
    const seen = { chats, menu: (await faces(page)), rings: 0, settings: [], team: [] };
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    // the plans: behind the rings in the top row
    await page.getByRole('button', { name: /^Plans:/ }).click();
    const rows = page.locator('.plan-list .plan-row');
    await rows.first().waitFor();
    seen.rings = await rows.filter({ hasText: /\d+%/ }).count();
    await page.keyboard.press('Escape');
    await rows.first().waitFor({ state: 'detached' });
    for (const [at, hash] of [[3, '#/settings/models'], [4, '#/tasks'], [5, '#/settings'], [6, '#/team']]) {
      await go(hash);
      await shot(`${state}-${at}-${hash.split('/').at(-1)}`);
      if (hash === '#/settings') seen.settings = await faces(page); // the company stands on top of Settings (settings/CompanyHead.tsx)
    }
    seen.team = (await faces(page)).filter((face) => face.name === 'Alex Example');
    return seen;
  };
  const hasPictures = (seen, state) => {
    // the person in the profile menu, the company's logo on top of Settings (the menu no longer names the company, 23.12.2026)
    for (const [name, where] of [['Alex Example', seen.menu], ['Demo Workshop', seen.settings]]) {
      const found = where.filter((face) => face.name === name);
      assert.ok(found.length > 0 && found.every((face) => face.drawn), `${state}: ${name} has its picture: ${JSON.stringify(where)}`);
    }
    const agents = seen.chats.filter((face) => face.name === agent.name);
    assert.ok(agents.length > 0 && agents.every((face) => face.drawn), `${state}: ${agent.name} has its picture: ${JSON.stringify(seen.chats)}`);
    // the top row's own button and the person's row in the team
    assert.ok(seen.team.length >= 2 && seen.team.every((face) => face.drawn), `${state}: the person stands in the team: ${JSON.stringify(seen.team)}`);
    assert.equal(seen.rings, PLANS.length, `${state}: every plan shows its reading`);
  };

  await page.goto(ownPageUrl(runtime));
  await page.locator('.mobile-shell').waitFor();
  await page.waitForFunction(() => Boolean(localStorage.getItem('wf.token')), null, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  hasPictures(await round('connected'), 'connected');

  away = true;
  for (const ws of sockets) await ws.close().catch(() => undefined);
  const line = page.locator('.status-note[data-notice="connection"]');
  await line.waitFor({ timeout: 15_000 });
  hasPictures(await round('offline'), 'offline');

  // the app is closed and started again, the PC still away
  await page.reload();
  await page.locator('.mobile-shell').waitFor();
  await line.waitFor({ timeout: 15_000 });
  hasPictures(await round('restarted'), 'started again without the PC');
  // past the wait after which a picture that does not come gives way to initials
  await page.waitForTimeout(6500);
  assert.ok((await faces(page)).every((face) => face.drawn || !['Alex Example', 'Demo Workshop'].includes(face.name)), 'they stay');

  // his picture is removed on another device while this phone is away: back in the company it goes, also from the device
  await runtime.client.call('settings.update', { profile: { avatarFileId: null } });
  away = false;
  await line.waitFor({ state: 'detached', timeout: 30_000 });
  await page.waitForTimeout(2500);
  const kept = await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('workforce-pwa');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { const keys = open.result.transaction('kv').objectStore('kv').getAllKeys(); keys.onsuccess = () => resolve(keys.result.map(String)); };
  }));
  assert.ok(!kept.includes(`picture:${own}`), 'the removed picture left the device');
  assert.ok(kept.includes(`picture:${logo}`), 'the logo is still kept');
  assert.deepEqual(errors, []);
});
