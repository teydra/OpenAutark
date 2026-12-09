// Settings › Scheduled › right-click › "Duplicate…" against a real runtime (demo data, fake engine): the dialog opens as a
// new draft with the message's text, chat, level and rule; Cancel writes nothing; only Schedule adds one message and the
// original stays as it was; a passed one-off and a rule the form cannot repeat keep Schedule off until the person chooses.
// Uses an installed Chrome or Edge through playwright-core (never downloads one); skipped without.
// WORKFORCE_SHOTS=<folder> keeps the screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { ownPageUrl, startRuntime } from './lib/runtime-client.mjs';
import { detectChannel } from '../../src/runtime/browser/channel.ts';

function installedChannel() {
  try { return detectChannel(); } catch { return undefined; }
}
const channel = process.env.WORKFORCE_PWA_CHANNEL || installedChannel();
const shots = process.env.WORKFORCE_SHOTS;
const WEEKLY = 'Weekly check: what did we finish?';
const PASSED = 'Bring the cake today';
const TWICE = 'Stand up and stretch';
const stored = ({ nextRuns, recentRuns, ...schedule }) => schedule; // without the read-only run lists

test('Duplicate… copies a scheduled message into a draft', { timeout: 180_000, skip: !channel }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const owner = runtime.client;
  const manager = (await owner.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await owner.call('chats.create', { title: 'Team news', agentIds: [manager.id] });
  const add = (body, spec, extra = {}) => owner.call('messages.schedule', { conversationId: chat.id, body, spec: { tz: 'Europe/Vienna', catchUp: 'once', ...spec }, ...extra });
  const weekly = await add(WEEKLY, { times: ['09:00'], days: [1, 5] }, { priority: 'important' });
  const passed = await add(PASSED, { at: Date.now() + 3000 });
  await owner.call('schedules.update', { id: passed.id, active: false }); // paused before it runs: its time passes
  await add(TWICE, { times: ['09:00', '17:00'] });
  await sleep(3500);
  const mine = async () => (await owner.call('schedules.list')).filter((schedule) => schedule.ownerId === 'human');
  const before = await mine();

  const browser = await chromium.launch({ channel, headless: true, args: ['--disable-gpu'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 820 }, colorScheme: 'light', timezoneId: 'Europe/Vienna', locale: 'en-GB' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(ownPageUrl(runtime));
  await page.locator('.shell').first().waitFor();
  await page.evaluate(() => { location.hash = '#/settings/scheduled'; });
  const shot = (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`), animations: 'disabled' });
  const dialog = page.getByRole('dialog', { name: 'Duplicate scheduled message' });
  const schedule = dialog.getByRole('button', { name: 'Schedule', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  const duplicate = async (text) => {
    await page.locator('.set-row', { hasText: text }).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Duplicate…' }).click();
    await dialog.waitFor();
  };

  await page.locator('.set-row', { hasText: WEEKLY }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate…' }).waitFor();
  await shot('after-menu');
  await page.keyboard.press('Escape');

  await duplicate(WEEKLY);
  assert.equal(await dialog.locator('#scheduled-text').inputValue(), WEEKLY);
  assert.match(await dialog.innerText(), /Team news/);
  assert.equal(await dialog.locator('.schedule-day[aria-pressed="true"]').count(), 2, 'Monday and Friday');
  assert.equal(await dialog.locator('input[aria-label="Time"]').inputValue(), '09:00');
  await shot('after-draft');
  await cancel.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await mine()).length, before.length, 'Cancel writes nothing');

  await duplicate(PASSED);
  assert.equal(await schedule.isDisabled(), true, 'a passed time cannot be scheduled');
  await dialog.getByText('Pick a time in the future.').waitFor();
  await shot('after-passed');
  await dialog.getByRole('button', { name: 'Tomorrow 09:00' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button, dialog button')].some((b) => b.textContent.trim() === 'Schedule' && !b.disabled));
  await cancel.click();
  await dialog.waitFor({ state: 'hidden' });

  await duplicate(TWICE);
  assert.equal(await schedule.isDisabled(), true, 'a rule the form cannot repeat is not replaced silently');
  await dialog.getByText('cannot be copied exactly, choose a new rule').waitFor();
  await shot('after-choose-rule');
  await cancel.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await mine()).length, before.length);

  await duplicate(WEEKLY);
  await schedule.click();
  await dialog.waitFor({ state: 'hidden' });
  const after = await mine();
  assert.equal(after.length, before.length + 1, 'Schedule adds exactly one');
  const copy = after.find((entry) => !before.some((old) => old.id === entry.id));
  assert.equal(copy.conversationId, chat.id);
  assert.deepEqual(copy.payload, weekly.payload, 'same text and level');
  assert.deepEqual(copy.spec, weekly.spec, 'same rule');
  assert.deepEqual(stored(after.find((entry) => entry.id === weekly.id)), stored(before.find((entry) => entry.id === weekly.id)), 'the original is untouched');
  assert.deepEqual(errors, []);
});
