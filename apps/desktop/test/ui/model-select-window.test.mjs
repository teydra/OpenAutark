// Electron window check of the model select on an agent's page (wish 2, 19.12.2026): the same model over several plans and keys
// stands there once, the newest version of each family first; the older ones wait behind "Older versions", which unfolds in place
// by a click and by the keyboard, and an older one can be chosen. The demo engine has one model, so models.list is answered from
// a fixed list in the page (as ollama-not-running-window.test.mjs does) and models.setPolicy is only recorded.
// 19.12.2026 (owner, 2.1.33): the profile has ONE row "Model" with the model that runs – no "Start model", no "Auto", no "Last used";
// an agent that has not run yet shows the model its next turn would use. agents.context (the last request) and routing.preview
// are answered from the page too, and the running turn (agent.activity) is pushed into it. Shots at desktop width and at 390 px, light and dark.
// Run: npm run build && node --test test/ui/model-select-window.test.mjs   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

const FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const entry = (id, name) => ({ id, name, provider: id.slice(0, id.indexOf(':')), model: id.slice(id.indexOf(':') + 1), engine: 'compatible', efforts: ['none'], caps: { tools: true }, tier: 'frontier', strengths: {}, available: true, accounts: ['acc-demo'] });
  const list = [
    entry('claude:claude-opus-5-5', 'Claude Opus 5.5'), entry('anthropic:claude-opus-5-5', 'Claude Opus 5.5'), entry('openrouter:anthropic/claude-opus-5.5', 'Claude Opus 5.5'),
    entry('codex:gpt-6.1-sol', 'GPT-6.1 Sol'), entry('openai:gpt-6.1-sol', 'GPT-6.1 Sol'), entry('claude:claude-haiku-5-5', 'Claude Haiku 5.5'),
    entry('claude:claude-opus-4-6', 'Claude Opus 4.6'), entry('openrouter:anthropic/claude-opus-4.6', 'Claude Opus 4.6'), entry('codex:gpt-5.4-sol', 'GPT-5.4 Sol'),
  ];
  const nameOf = (id) => list.find((model) => model.id === id)?.name;
  window.__wfPolicies = [];
  // what the agent ran its last request on (null: it has not run) and what its next turn would use
  window.__wfRunning = { last: 'claude:claude-opus-5-5', next: 'claude:claude-opus-5-5' };
  const answers = {
    'models.list': () => list,
    'models.setPolicy': () => ({ ok: true }),
    'agents.context': () => ({ parts: window.__wfRunning.last ? [{ model: window.__wfRunning.last, modelName: nameOf(window.__wfRunning.last), engine: 'compatible', runId: 'run-' + window.__wfRunning.last, at: 1, boundary: 'http', text: '' }] : [] }),
    'routing.preview': () => ({ modelId: window.__wfRunning.next, engine: 'compatible', accountId: 'acc-demo', effort: 'none', category: 'chat', reason: 'my model', by: 'rules', alternatives: [] }),
  };
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (method) window.__wfEmit = (event, data) => dispatch.call(this, new MessageEvent('message', { data: { event, data } }));
    if (!(method in answers)) return post.call(this, frame, ...rest);
    if (method === 'models.setPolicy') window.__wfPolicies.push(frame.params);
    const noRoute = method === 'routing.preview' && !window.__wfRunning.next; // the model cannot run and nothing may stand in
    const reply = noRoute ? { error: { code: 'unavailable', message: 'No account can run it now' } } : { result: answers[method]() };
    setTimeout(() => dispatch.call(this, new MessageEvent('message', { data: { id: frame.id, ...reply } })), 0);
  };
})();`;

test('the agent page offers each model once; older versions unfold by click and keyboard', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-model-select-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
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
  await size(1280, 860);
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  await page.addInitScript(FAKE);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, manager.id);

  const select = page.locator('.agent-view .profile').getByRole('combobox', { name: 'Model', exact: true });
  const rows = page.getByRole('listbox', { name: 'Model' }).locator('.select-option-label');
  const picked = () => page.evaluate(() => window.__wfPolicies.map((params) => params.policy.pin));
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const current = ['Claude Opus 5.5', 'GPT-6.1 Sol', 'Claude Haiku 5.5', 'Older versions'];
  const older = ['Claude Opus 4.6', 'GPT-5.4 Sol'];
  await select.waitFor({ timeout: 15_000 });

  // ONE row "Model" with the model that runs; nothing of "Start model", "Auto" or "Last used" beside it.
  const row = page.locator('.agent-view .profile .profile-field', { has: page.getByRole('combobox', { name: 'Model', exact: true }) });
  const rowText = async () => (await row.innerText()).split(/\s*\n\s*/).filter(Boolean);
  await row.locator('.select-value:not(.is-empty)').waitFor({ timeout: 15_000 });
  assert.deepEqual(await rowText(), ['Model', 'Claude Opus 5.5'], 'one row: its name and the model that runs');
  assert.doesNotMatch(await page.locator('.agent-view .profile').innerText(), /Start model|Last used|\bAuto\b/);
  assert.equal(await page.locator('.agent-view .profile').getByText('Model', { exact: true }).count(), 1, 'the profile says "Model" once');

  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(`model-row-pc-${scheme}`);
    await select.click();
    await rows.filter({ hasText: 'Older versions' }).waitFor({ timeout: 15_000 });
    assert.deepEqual(await rows.allTextContents(), current, 'each model once, every row a model – no automatic choice');
    await shot(`model-select-${scheme}`);
    await rows.filter({ hasText: 'Older versions' }).click();
    assert.deepEqual(await rows.allTextContents(), [...current, ...older], 'unfolded in place, the list still open');
    await shot(`model-select-older-${scheme}`);
    await page.keyboard.press('Escape');
    await rows.first().waitFor({ state: 'detached' });
  }
  assert.deepEqual(await picked(), [], 'looking chooses nothing');

  await select.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  assert.deepEqual(await rows.allTextContents(), [...current, ...older], 'the keyboard unfolds it too');
  await page.keyboard.press('Enter');
  await rows.first().waitFor({ state: 'detached' });
  assert.deepEqual(await picked(), ['claude:claude-opus-4-6'], 'the first older version, by its own id');
  assert.deepEqual(await rowText(), ['Model', 'Claude Opus 5.5'], 'a pick is asked of the agent: the row shows what runs until it does');
  await page.evaluate(() => { window.__wfPolicies.length = 0; });

  // An agent that has not run yet: the model its next turn would use.
  await page.evaluate(() => { window.__wfRunning = { last: null, next: 'codex:gpt-6.1-sol' }; location.hash = '#/team'; });
  await page.waitForTimeout(300);
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, manager.id);
  await select.waitFor({ timeout: 15_000 });
  await row.locator('.select-value:not(.is-empty)').waitFor({ timeout: 15_000 });
  assert.deepEqual(await rowText(), ['Model', 'GPT-6.1 Sol'], 'never run: the model its next turn would use');
  // An older version that runs is the one shown, though it sits behind "Older versions".
  await page.evaluate((id) => { window.__wfRunning = { last: 'claude:claude-opus-4-6', next: 'claude:claude-opus-4-6' }; location.hash = '#/team'; }, manager.id);
  await page.waitForTimeout(300);
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, manager.id);
  await row.locator('.select-value:not(.is-empty)').waitFor({ timeout: 15_000 });
  assert.deepEqual(await rowText(), ['Model', 'Claude Opus 4.6'], 'an older version that runs is the row\'s model');
  await page.evaluate(() => { window.__wfRunning = { last: 'claude:claude-opus-5-5', next: 'claude:claude-opus-5-5' }; location.hash = '#/team'; });
  await page.waitForTimeout(300);
  await page.evaluate((id) => { location.hash = `#/team/${id}`; }, manager.id);
  await row.locator('.select-value:not(.is-empty)').waitFor({ timeout: 15_000 });

  // A pinned agent: its pin between turns, the turn's own model while one runs on another, and the new pin at once when nothing can run it.
  const shows = async (name, why) => {
    await row.locator('.select-value', { hasText: name }).waitFor({ timeout: 15_000 }).catch(() => undefined);
    assert.deepEqual(await rowText(), ['Model', name], why);
  };
  const pinTo = (pin, next) => page.evaluate(([agent, model, route]) => {
    window.__wfRunning = { last: 'claude:claude-opus-5-5', next: route };
    window.__wfEmit('agent.upserted', { ...agent, modelPolicy: model ? { pin: model } : undefined });
  }, [manager, pin, next]);
  const turn = (model) => page.evaluate(([agentId, id]) => window.__wfEmit('agent.activity', { active: id ? [{ agentId, runId: 'run-now', note: '', startedAt: 1, model: id }] : [] }), [manager.id, model]);
  await pinTo('codex:gpt-6.1-sol', 'codex:gpt-6.1-sol');
  await shows('GPT-6.1 Sol', 'pinned, between turns: the pin');
  await turn('claude:claude-haiku-5-5');
  await shows('Claude Haiku 5.5', 'its turn went on with another model: the row shows that one');
  await turn(null);
  await shows('GPT-6.1 Sol', 'the turn ended: the pin again');
  // The page stays open while the pin's plan is used up (the model list does not change by that): the stand-in, then the pin again.
  const plan = (coolingUntil, next) => page.evaluate(([until, route]) => {
    window.__wfRunning.next = route;
    window.__wfEmit('account.upserted', { id: 'acc-plan', provider: 'codex', label: 'Plan', auth: 'cli', state: until ? 'cooling' : 'ok', coolingUntil: until ?? undefined, priority: 0, enabled: true, detected: false, createdAt: 1 });
  }, [coolingUntil, next]);
  await plan(null, 'codex:gpt-6.1-sol');
  await shows('GPT-6.1 Sol', 'its plan has quota left: the pin');
  await plan(Date.now() + 3_600_000, 'claude:claude-haiku-5-5');
  await shows('Claude Haiku 5.5', 'its plan is used up: the model that stands in');
  await plan(null, 'codex:gpt-6.1-sol');
  await shows('GPT-6.1 Sol', 'the plan is back: the pin');
  await pinTo('claude:claude-opus-4-6', null);
  await shows('Claude Opus 4.6', 'a new pin nothing can run now: the pin, never the model from before');
  await pinTo(null, 'claude:claude-opus-5-5');
  await shows('Claude Opus 5.5', 'no pin: the last request');

  // 390 px, as on the phone: the row fits and shows the model, light and dark; the list opens there too.
  await size(390, 844);
  await page.waitForTimeout(800);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await select.scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `the profile fits at 390 px (${scheme})`);
    assert.deepEqual(await rowText(), ['Model', 'Claude Opus 5.5'], 'the phone shows the model that runs');
    await shot(`model-row-phone-${scheme}`);
    await select.click();
    await rows.filter({ hasText: 'Older versions' }).waitFor({ timeout: 15_000 });
    assert.deepEqual(await rows.allTextContents(), current, 'the phone offers real models only');
    await shot(`model-select-phone-${scheme}`);
    await page.keyboard.press('Escape');
    await rows.first().waitFor({ state: 'detached' });
  }
  assert.deepEqual(await picked(), [], 'looking chooses nothing');

  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
