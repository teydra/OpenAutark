// Electron window check of people of the organisation (F-52; Umbau Einfachheit: the org lives in the Team sidebar, a
// person's actions are the row's right-click menu) with the demo engine in an isolated profile:
//   * Team's Add › Person opens the Add person page (F13: a page, no pop-up) – identity-sync P5 (30.11.2026): a plain form
//     (name, title, reports to; the role for the owner) whose Add makes the person (people.save) and opens their page; no
//     code, QR, link or request rows there, and no "Invite a device" in her menu – a device joins with a code in Settings ›
//     Devices, and Accept names whose it is (devices-window.test.mjs covers that);
//   * she sits under Invited until a device of hers joins; Devices and chats says she has none yet;
//   * rights (Edit): "Works with your agents" takes every agent away and gives it back; "Starts chats and groups" and
//     "Gives tasks to agents" are saved;
//   * Remove (she never joined): confirm → she leaves the team;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// Not covered here any more (it needed the browser pairing that is gone): her own app with a person token, a chat and a
// task with her as an active member, her device's removal – they come back once a test rig pairs a person's device by code.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { randomBytes } from 'node:crypto';
import { runtimeInfo } from './lib/runtime-info.mjs';

const PERSON_TOKEN = randomBytes(24).toString('hex'); // FX1: a test profile hands main the person token (main/runtime-link.ts personTokenOf)

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('Team › People: add as a plain form, no invite, rights, remove one who never joined', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-people-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_PERSON_TOKEN: PERSON_TOKEN, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const mainWindow = await app.browserWindow(page);
  const size = (width, height) => mainWindow.evaluate((win, [w, h]) => { win.setSize(w, h); }, [width, height]);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const noOverflow = async (what) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll ${what} (${overflow}px)`);
  };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, PERSON_TOKEN, 'cli'); // FX1: the person's own token (runtime.json's launch token is no person)
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const contextMenu = page.locator('.menu[aria-label="Context menu"]');
  await size(1280, 820);

  // 1. Team: Add › Person (one Add cell in the Team side header) opens the Add person page – a plain form; Add makes her.
  await page.evaluate(() => { location.hash = '#/team'; });
  const add = page.locator('.sidebar [data-cell="add"]');
  await add.waitFor({ timeout: 15_000 });
  await add.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Person', exact: true }).click();
  const form = page.locator('.person-new');
  await form.locator('#person-new-name').fill('Anna Berg');
  await form.locator('#person-new-title').fill('Designer');
  assert.equal(await page.locator('dialog[open]').count(), 0, 'no modal');
  assert.equal(await page.locator('.remote-qr, .remote-request, .person-join-card').count(), 0, 'no code, QR or request rows on Add person');
  await shot('people-01-add-light');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('.person-view .profile-identity h1', { hasText: 'Anna Berg' }).waitFor({ timeout: 15_000 }); // her page opens
  const anna = (await rpc.call('people.list')).find((person) => person.name === 'Anna Berg');
  assert.ok(anna, 'Add made her');
  assert.equal(anna.status, 'invited', 'no device of hers yet');
  assert.equal(anna.title, 'Designer');
  assert.equal(anna.managerId, 'human', 'reports to you by default');
  await shot('people-02-her-page-light');

  // 2. Her row under Invited; her menu offers no invite – a device joins with a code (Settings › Devices).
  await page.evaluate(() => { location.hash = '#/team'; });
  const invited = page.locator('.team-nav .team-invited');
  await invited.getByRole('button', { name: 'Invited (1)' }).click();
  const row = invited.locator('.team-row.person');
  await row.waitFor({ timeout: 15_000 });
  const personMenu = async (item) => {
    await row.click({ button: 'right' });
    await contextMenu.getByRole('menuitem', { name: item, exact: true }).click();
  };
  await row.click({ button: 'right' });
  assert.equal(await contextMenu.getByRole('menuitem', { name: 'Invite a device', exact: true }).count(), 0, 'no invite any more');
  assert.equal(await contextMenu.getByRole('menuitem', { name: 'Remove', exact: true }).count(), 1, 'one who never joined: Remove');
  await page.keyboard.press('Escape');
  await personMenu('Devices and chats');
  const details = page.locator('.person-details');
  await details.getByText('No device yet.').waitFor({ timeout: 15_000 });
  await shot('people-03-details-light');
  await details.getByRole('button', { name: 'Done' }).click();

  // 3. Rights (Edit › Works with your agents / Starts chats / Gives tasks).
  let edits = 0;
  const rights = async (change) => {
    await personMenu('Edit');
    const edit = page.locator('dialog[open].person-dialog');
    await edit.waitFor({ timeout: 10_000 });
    await change(edit);
    await shot(`people-04-rights-${++edits}-light`);
    await edit.getByRole('button', { name: 'Save' }).click();
    await edit.waitFor({ state: 'detached', timeout: 10_000 });
  };
  const scopesOf = async () => (await rpc.call('people.list')).find((person) => person.id === anna.id).scopes;
  assert.doesNotMatch((await row.textContent()) ?? '', /spaces|Starts chats|tasks for agents/, 'no permission jargon on the row');
  // the dialog may close before the PC has the change: wait for the PC's own answer
  const saved = async (want) => {
    for (const until = Date.now() + 10_000; !isDeepStrictEqual(await scopesOf(), want) && Date.now() < until;) await page.waitForTimeout(50);
    assert.deepEqual(await scopesOf(), want);
  };
  assert.deepEqual(await scopesOf(), { spaces: 'all', startChats: true, assignAgents: true }, 'a new person works with every agent');
  // the first change comes the moment the dialog stands (a quick hand): the form is filled before it can be touched
  await page.evaluate(() => {
    new MutationObserver((_, watch) => {
      const check = [...document.querySelectorAll('dialog[open].person-dialog .check-row')].find((el) => el.textContent.trim() === 'Works with your agents');
      if (check) { watch.disconnect(); check.querySelector('input').click(); }
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await rights((edit) => edit.getByRole('checkbox', { name: 'Works with your agents', checked: false }).waitFor({ timeout: 5_000 }));
  await saved({ spaces: [], startChats: true, assignAgents: true });
  await rights((edit) => edit.getByRole('checkbox', { name: 'Works with your agents' }).check());
  await saved({ spaces: 'all', startChats: true, assignAgents: true });
  await rights(async (edit) => {
    await edit.getByRole('checkbox', { name: 'Starts chats and groups' }).uncheck();
    await edit.getByRole('checkbox', { name: 'Gives tasks to agents' }).uncheck();
  });
  await saved({ spaces: 'all', startChats: false, assignAgents: false });

  // 4. 640×480 and phone width of the owner's Team view.
  await size(640, 480);
  await page.waitForTimeout(600);
  await shot('people-05-team-640x480');
  await noOverflow('at 640 px');
  await size(390, 844);
  await page.waitForTimeout(600);
  await shot('people-06-team-phone');
  await noOverflow('at phone width');
  await size(1280, 820);
  await page.waitForTimeout(600);
  await row.waitFor({ timeout: 5_000 });
  assert.equal(await invited.getByRole('button', { name: 'Invited (1)' }).getAttribute('aria-expanded'), 'true', 'Invited, opened by hand, stays open across the phone width and back');

  // 5. Remove (she never joined): she leaves the team.
  await personMenu('Remove');
  const confirmRemove = page.locator('dialog[open]');
  assert.match((await confirmRemove.textContent()) ?? '', /Remove Anna Berg\?/);
  await confirmRemove.locator('.dialog-actions button', { hasText: /^Remove$/ }).click();
  for (let i = 0; i < 50 && (await rpc.call('people.list')).some((person) => person.id === anna.id); i += 1) await page.waitForTimeout(100);
  assert.ok(!(await rpc.call('people.list')).some((person) => person.id === anna.id), 'she left the team');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((entry) => !/Autofill|DevTools|Electron Security Warning|ERR_CONNECTION_REFUSED/i.test(entry));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
