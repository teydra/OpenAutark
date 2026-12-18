// Electron window check of providers as a file (B-066 G) with the demo engine in an isolated test profile:
//   * settings.json shows the comment above `providers` (every known service, the protocols) with no connection yet;
//   * an entry written into the file on disk becomes an account within a second; its row appears in Settings › Models;
//   * the add form: one "Other" with a Protocol select that only "Other" can change; Add writes an entry with a handle, never the key;
//   * a decision connection is used for decisions; removing a connection removes its entry;
//   * screenshots light, dark and 640×480; no horizontal scroll; no renderer errors. No network call leaves this PC.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('settings: providers as a file, free model names, protocols', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-providers-file-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 120_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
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
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 900);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const until = async (what, check) => {
    for (let i = 0; i < 100; i += 1) { const value = await check(); if (value) return value; await page.waitForTimeout(150); }
    assert.fail(`waited for ${what}`);
  };
  const choose = async (scope, label, option) => {
    await scope.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option }).first().click();
  };

  // The file before any connection: what the AI sees when it opens it.
  const file = path.join(profile, 'settings.json');
  const before = await readFile(file, 'utf8');
  for (const words of ['Known services (id | url | protocol | key page):', 'deepinfra | https://api.deepinfra.com/v1/openai | openai-chat | https://deepinfra.com/dash/api_keys', 'ollama | http://127.0.0.1:11434/v1 | openai-chat', '  decision: POST <url>/systemone']) {
    assert.ok(before.includes(words), `the comment names: ${words}`);
  }
  assert.ok(before.includes('"providers": {}'), 'no connection yet');

  // An entry written on disk becomes an account.
  const entry = '"providers": {\n    "mine": { "name": "My server", "protocol": "openai-chat", "url": "https://llm.example.test/v1", "models": ["my-chat", { "id": "x-vec-2", "uses": ["embeddings"] }] }\n  }';
  await writeFile(file, before.replace('"providers": {}', entry));
  const mine = await until('the account of the entry', async () => (await rpc.call('accounts.list')).find((account) => account.id === 'mine'));
  assert.deepEqual([mine.provider, mine.label, mine.baseUrl], ['compatible', 'My server', 'https://llm.example.test/v1']);

  await page.evaluate(() => { location.hash = '#/settings/models'; });
  await page.locator('#settings-models').getByText('My server', { exact: true }).first().waitFor({ timeout: 15_000 });

  // The add form: one Other, a Protocol select; a named service shows its protocol read-only.
  await page.getByRole('button', { name: 'API key', exact: true }).click();
  const form = page.locator('.add-account');
  await form.waitFor();
  const protocol = form.getByRole('combobox', { name: 'Protocol', exact: true });
  assert.equal(await protocol.isDisabled(), true, 'OpenAI\'s is fixed');
  await form.getByRole('combobox', { name: 'Provider', exact: true }).click();
  const options = await page.getByRole('option').locator('.select-option-label').allTextContents();
  assert.deepEqual(options.filter((name) => name.startsWith('Other')), ['Other']);
  await page.getByRole('option', { name: 'Other' }).click();
  assert.equal(await protocol.isDisabled(), false);
  await shot('providers-form-other-light');
  await choose(form, 'Protocol', 'Anthropic messages');
  await form.locator('input[type=url]').fill('https://claude.example.test/v1');
  const add = form.getByRole('button', { name: 'Add', exact: true });
  assert.equal(await add.isDisabled(), true, 'Anthropic\'s protocol needs its key');
  await form.locator('input[type=password]').fill('sk-test-window-0000000000');
  await add.click();
  const added = await until('the entry of the form', async () => (await rpc.call('settings.get')).providers?.['claude-example-test']);
  assert.equal(added.protocol, 'anthropic');
  assert.match(added.key, /^secret:\/\//, 'a handle');
  assert.ok(!(await readFile(file, 'utf8')).includes('sk-test-window'), 'the key never reaches the file');
  assert.equal((await rpc.call('accounts.list')).find((account) => account.id === 'claude-example-test').provider, 'anthropic');
  await form.waitFor({ state: 'detached' });

  // A decision connection decides. Its address is this PC's closed port.
  await rpc.call('settings.update', { providers: { typesafe: { name: 'Decision server', protocol: 'decision', url: 'http://127.0.0.1:9/v1', models: ['jev-latest'] } } });
  await until('its account', async () => (await rpc.call('accounts.list')).find((account) => account.id === 'typesafe'));
  await until('models.uses: the connection decides', async () => (await rpc.call('models.uses')).find((entry) => entry.use === 'decision').modelId === 'typesafe:jev-latest');

  // Both models are the app's own pick (owner 18.12.2026): the page has no select for them.
  await page.locator('#settings-capabilities .use-row').first().waitFor({ timeout: 15_000 });
  for (const label of ['Work', 'Decisions']) assert.equal(await page.locator('.use-row').getByText(label, { exact: true }).count(), 0, `${label}: no row`);

  await shot('providers-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('providers-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(640, 480);
  await page.waitForTimeout(500);
  await shot('providers-640x480');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal page scroll (${overflow}px)`);
  await size(1280, 900);

  // Removing a connection removes its entry; the file reads the same again.
  await rpc.call('accounts.remove', { id: 'claude-example-test' });
  assert.equal((await rpc.call('settings.get')).providers?.['claude-example-test'], undefined);
  assert.equal((await rpc.call('accounts.list')).some((account) => account.id === 'claude-example-test'), false);
  assert.ok(!(await readFile(file, 'utf8')).includes('claude-example-test'));

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
