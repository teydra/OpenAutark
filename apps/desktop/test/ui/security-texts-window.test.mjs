// Electron window check of the texts on Settings › Security (task 2.1.91, 21.12.2026: on the PC and on the phone every
// Trust AI rule and Secure-mode switch text stood as an empty "(optional)" field – no default shipped since 19.12.2026).
// Demo engine, isolated profile, nothing written by hand:
//   * Trust AI: every topic with a default shows that text in full in its field, no "{{name}}" left;
//   * an edit saves when the field is left, "Reset to default" brings the default back;
//   * money (a critical topic) is read-only until Edit and "Yes, change it", then the full text is editable; Escape
//     leaves it unsaved;
//   * Secure mode: every switch text with a default shows in full and saves, and saving a text leaves the switches (the
//     whole `security` section of the settings) as they were; also at phone width (390×844);
//   * every field is as tall as its text – nothing scrolls inside a field – in both modes at 1280 px and at 390 px, and
//     a field grows while its text is typed longer (review of PR 920); a text's label keeps to two lines at 390 px.
// SCREENSHOTS=<dir> keeps the screenshots.
// Run: node --test test/ui/security-texts-window.test.mjs (needs a fresh build of main, preload, runtime and ui).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { switchToSecure } from './lib/secure-mode.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const ADDED = ' A line added in the window test.';

test('Settings › Security shows every default text in full and saves an edit, in Trust AI and in Secure mode', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-sectexts-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: { ...process.env, WORKFORCE_TEST_DATA: profile, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' },
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 15_000))]);
    try { app.process().kill(); } catch { /* gone already */ }
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 900);
  const until = async (check, what, ms = 30_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await check()) return;
      if (Date.now() > end) assert.fail(`timed out: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  };
  const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  const shot = async (name) => { await page.waitForTimeout(300); await frame(); await page.screenshot({ path: path.join(shots, `${name}.png`), timeout: 15_000 }); };
  // The page scrolls inside the settings pane: one screenshot per screenful, top to bottom.
  const shotAll = async (name) => {
    const pane = await page.locator('.sec-topic-text').first().evaluateHandle((area) => {
      for (let node = area.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
      }
      return document.scrollingElement;
    });
    await pane.evaluate((node) => { node.scrollTop = 0; });
    for (let index = 1; index <= 12; index += 1) {
      await shot(`${name}-${index}`);
      const moved = await pane.evaluate((node) => { const before = node.scrollTop; node.scrollTop += node.clientHeight - 60; return node.scrollTop !== before; });
      if (!moved) break;
    }
    await pane.evaluate((node) => { node.scrollTop = 0; });
  };
  const fields = page.locator('.sec-topic-text');
  const shown = () => fields.evaluateAll((all) => all.map((area) => ({ label: area.getAttribute('aria-label'), value: area.value, readOnly: area.readOnly })));
  const fieldOf = async (text) => {
    const index = (await shown()).findIndex((field) => field.value === text);
    assert.ok(index >= 0, `a field shows ${JSON.stringify(text.slice(0, 60))}…`);
    return fields.nth(index);
  };
  const boxOf = (area) => area.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " sec-topic ")][1]');
  const topicsOf = async (mode) => rpc.call('security.topics', { mode });
  const everyDefaultShows = async (mode) => {
    const defaults = (await topicsOf(mode)).filter((topic) => topic.hasDefault);
    assert.ok(defaults.length >= 4, `${mode} ships its default texts (${defaults.length})`);
    await until(async () => { const values = (await shown()).map((field) => field.value); return defaults.every((topic) => values.includes(topic.text)); },
      `every ${mode} default stands in full in its field`);
    for (const topic of defaults) {
      assert.ok(topic.text.trim().length > 40 && topic.isDefault, `${mode}/${topic.topic} is a whole default text`);
      assert.ok(!topic.text.includes('{{'), `${mode}/${topic.topic} has the name filled`);
      assert.ok(!/(^|[.!?]\s+)the person/.test(topic.text), `${mode}/${topic.topic}: a sentence starts with a capital`);
    }
    return defaults;
  };
  // Each field stands whole: its box is as tall as its text (no inner scrolling), after a refit for a new width.
  const everyFieldFits = async (where) => {
    await until(async () => (await fields.evaluateAll((all) => all.filter((area) => area.scrollHeight > area.clientHeight + 1).length)) === 0,
      `${where}: every text stands whole in its field`, 10_000).catch(async (error) => {
      const cut = await fields.evaluateAll((all) => all.filter((area) => area.scrollHeight > area.clientHeight + 1)
        .map((area) => `${area.getAttribute('aria-label')}: ${area.scrollHeight}px of text in ${area.clientHeight}px`));
      throw new Error(`${error.message} – ${cut.join('; ')}`);
    });
  };
  const atPhoneWidth = async (name) => {
    await size(390, 844);
    await page.waitForTimeout(500);
    await everyFieldFits(`${name} at 390 px`);
    await shotAll(`${name}-phone`);
  };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  await page.evaluate(() => { location.hash = '#/settings/security'; });
  await page.locator('.sec-mode').waitFor({ timeout: 20_000 });

  // Trust AI: the defaults, whole.
  const trust = await everyDefaultShows('trust');
  await everyFieldFits('Trust AI at 1280 px'); // the longest, trust/accounts and "How we decide", among them
  await shotAll('security-trust');
  await atPhoneWidth('security-trust');
  await size(1280, 900);
  await page.waitForTimeout(500);
  await everyFieldFits('Trust AI back at 1280 px');

  // An edit saves when the field is left; Reset brings the default back.
  const write = trust.find((topic) => topic.topic === 'write') ?? trust.find((topic) => !['money', 'general'].includes(topic.topic));
  const field = await fieldOf(write.text);
  assert.equal(await field.evaluate((area) => area.readOnly), false, `${write.topic} is editable at once`);
  await field.click();
  await field.press('Control+End');
  await field.pressSequentially(ADDED);
  await page.locator('.settings-top h2').click(); // leave the field
  await until(async () => (await topicsOf('trust')).find((topic) => topic.topic === write.topic)?.text === write.text + ADDED, `${write.topic}: the edit saved`);
  const box = boxOf(field);
  await shot('security-trust-edited');
  await box.getByRole('button', { name: 'Reset to default' }).click();
  await until(async () => { const now = (await topicsOf('trust')).find((topic) => topic.topic === write.topic); return now?.isDefault === true && now.text === write.text; }, `${write.topic}: back to its default`);
  await until(async () => (await shown()).some((one) => one.value === write.text), `${write.topic}: the field shows the default again`);

  // Money is guarded: read-only until "Edit" and "Yes, change it", then the full text is editable; Escape keeps it unsaved.
  const money = trust.find((topic) => topic.topic === 'money');
  assert.ok(money, 'trust/money has a default');
  const moneyField = await fieldOf(money.text);
  assert.equal(await moneyField.evaluate((area) => area.readOnly), true, 'money is locked first');
  const moneyBox = boxOf(moneyField);
  assert.equal(await moneyBox.getByRole('button', { name: 'Reset to default' }).count(), 0, 'no Reset while it is the default');
  await moneyBox.locator('.sec-lock').click(); // Edit
  await moneyBox.locator('.sec-confirm').waitFor({ timeout: 10_000 });
  await shot('security-trust-money-confirm');
  await moneyBox.locator('.sec-lock').click(); // Yes, change it
  await until(async () => !(await moneyField.evaluate((area) => area.readOnly)), 'money opens after the confirm');
  assert.equal(await moneyField.inputValue(), money.text, 'the full money text stays in the field after the confirm');
  // The field grows while it is typed longer (more lines than its least height of 5 rows) and shrinks back on Escape.
  const tall = () => moneyField.evaluate((area) => area.offsetHeight);
  const whole = await tall();
  await moneyField.press('Control+End');
  for (let line = 0; line < 6; line += 1) await moneyField.press('Enter');
  await moneyField.pressSequentially('Unsaved.');
  await until(async () => (await tall()) > whole + 10, 'money: the field grows with the lines typed into it', 10_000);
  await everyFieldFits('money while typing');
  await shot('security-trust-money-open');
  await moneyField.press('Escape');
  await until(async () => (await moneyField.inputValue()) === money.text, 'Escape takes the edit back');
  await until(async () => Math.abs((await tall()) - whole) <= 1, 'money: the field is its text\'s height again after Escape', 10_000);
  assert.equal((await topicsOf('trust')).find((topic) => topic.topic === 'money')?.isDefault, true, 'money stays its default');

  // Secure mode: every switch text with a default stands in full; saving one leaves the switches as they were.
  await switchToSecure({ page, rpc, until });
  const secure = await everyDefaultShows('secure');
  // The switches are the settings' flat `security` section (mode, read, write, commands, …), compared whole.
  const switches = async () => (await rpc.call('settings.get')).security;
  const before = await switches();
  assert.ok(before && typeof before.read === 'string' && typeof before.commands === 'string', 'the settings carry the switches');
  const computer = secure.find((topic) => topic.topic === 'computer') ?? secure.find((topic) => !['money', 'accounts', 'setup', 'captcha'].includes(topic.topic));
  const secureField = await fieldOf(computer.text);
  assert.equal(await secureField.evaluate((area) => area.readOnly), false, `secure/${computer.topic} is editable at once`);
  await secureField.click();
  await secureField.press('Control+End');
  await secureField.pressSequentially(ADDED);
  await page.locator('.settings-top h2').click();
  await until(async () => (await topicsOf('secure')).find((topic) => topic.topic === computer.topic)?.text === computer.text + ADDED, `secure/${computer.topic}: the edit saved`);
  const after = await switches();
  assert.deepEqual(after, before, 'the switches keep their choices');
  assert.equal(after.mode, 'secure', 'still Secure mode');
  await everyFieldFits('Secure at 1280 px');
  await shotAll('security-secure');
  await atPhoneWidth('security-secure');
  // A text's label keeps to two lines at phone width: its buttons go under it before it breaks further (review of PR 920).
  const labels = await page.locator('.sec-topic-label, .sec-topic-sub').evaluateAll((all) => all.map((label) => {
    const style = getComputedStyle(label);
    const line = style.lineHeight.endsWith('px') ? parseFloat(style.lineHeight) : parseFloat(style.lineHeight) * parseFloat(style.fontSize);
    return { text: label.textContent, lines: Math.round(label.getBoundingClientRect().height / line) };
  }));
  assert.ok(labels.length > 0, 'the Secure texts have labels');
  assert.deepEqual(labels.filter((label) => label.lines > 2), [], 'no label breaks into more than two lines at 390 px');
  await size(1280, 900);

  assert.deepEqual(errors, [], 'no renderer errors');
});
