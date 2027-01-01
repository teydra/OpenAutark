// Electron window check of the first run (B-085: choice → AI → About you) with the demo engine in an
// isolated test profile:
//   * a new profile opens on the Tasks page's place with the first-run layer (.first-run-view) at the choice card (step
//     'tour', no step line) – "Set up my team" goes directly to the AI card ("Step 1 of 2"), whose Back returns to the choice; the
//     frame's header row stays where it always is, the sidebar and its switch come only after the setup;
//   * "Connect to an existing company" opens the Connect card ("Enter a code" of Settings › Devices – identity-sync P5:
//     no role, no code of its own yet) without writing a step; the frame does not move; Back returns to the choice;
//   * the AI card is the model setup (settings/ModelSetup.tsx): the rows Claude Code and Codex, the four fixed buttons
//     Claude plan · ChatGPT plan · API key · Local server, the reserved "Open sign-in page" cell and one status line;
//     the scan only fills the rows (nothing moves); API key opens its form inline under the buttons (they stay);
//   * the plan flow on fake runtime answers in the renderer (the demo runtime never installs or signs in for real:
//     the runtime port answers accounts.detect with both CLIs missing and holds accounts.install / add until
//     the test releases them): ChatGPT plan runs install → "Open sign-in page" (no waiting line, CEO 20.12.2026)
//     in its reserved cell → the account event → "Signed in. Checking that ChatGPT answers…" → one accounts.try →
//     "ChatGPT account signed in, and it answers."; no accounts.login call is sent, even with an existing account. Before it,
//     what a stranger with the wrong plan sees while nothing else answers: Claude Free (told by its check, no question) and a
//     ChatGPT plan without Codex (told by the question) – the reason and the next step in red. A failed
//     Claude Code install says why in the same line; busy shows on the pressed button only; nothing moves; the flow
//     survives the remount across the phone layout; while no model can answer Continue says "Continue without AI" and goes
//     on (no Skip, no dead end), and an Ollama started meanwhile shows up by itself (use-server-look.ts);
//   * About you: its status line names the model the Manager answers with; name, company and the "Your PC" radio rows (Whole PC checked; typing moves nothing); Start saves the
//     profile, creates nobody, completes the onboarding and opens the Manager's chat with the app's start line as the
//     person's own line (F07, once) and the Manager's first message directly below it, no model run until the person
//     answers – that first turn reads the start line and the answer;
//   * the Tasks page after the first run while no model can answer: the status line says so with Connect → Settings › Models,
//     which shows the same four buttons; the line goes as soon as a model can answer;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { OFFLINE_MY_ID } from './lib/company-window.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { expectStable } from './lib/stable.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
import { shortModelName } from '../../src/ui/lib/model-fit.ts';
import { answersText, checkingText, CLAUDE_FREE_TEXT, NO_CODEX_TEXT } from '../../src/ui/onboarding/plan-answer.ts';

const NO_AI_YET = 'No AI answers yet. Your team can start once one does.'; // onboarding/AiCard.tsx
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/**
 * Page init script (before the app captures the port built-ins, lib/runtime-port.ts): while window.__planFake.on,
 * the plan flow's runtime calls never reach the runtime – accounts.detect answers "Codex and Claude Code not
 * installed" at once (installed lists the CLIs added later), accounts.install / add / login / try wait until the test releases them (planFake.held),
 * planFake.event pushes a runtime event; planFake.servers and .models are what runs on the PC (the look at the local
 * servers every few seconds is answered, not counted in calls); while planFake.empty, accounts.list and models.list answer empty lists (a PC
 * where nothing can answer yet).
 */
const PLAN_FAKE = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const FAKED = new Set(['accounts.detect', 'accounts.install', 'accounts.add', 'accounts.login', 'accounts.try']);
  const fake = { on: false, empty: false, accounts: null, models: null, servers: [], installed: [], calls: [], held: {}, port: null }; // accounts: what accounts.list answers (the signed-in plans)
  const deliver = (port, data) => dispatch.call(port, new MessageEvent('message', { data }));
  fake.event = (event, data) => deliver(fake.port, { event, data });
  Object.defineProperty(window, '__planFake', { value: fake });
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    const empty = fake.empty && (method === 'accounts.list' || method === 'models.list');
    const listed = method === 'accounts.list' ? fake.accounts : method === 'models.list' ? fake.models : null;
    if (!fake.on || !(FAKED.has(method) || empty || listed)) return post.call(this, frame, ...rest);
    const port = this;
    fake.port = port;
    if (!frame.params?.local) fake.calls.push(frame.method);
    const answer = (reply) => setTimeout(() => deliver(port, { id: frame.id, ...reply }), 0);
    if (listed) answer({ result: listed });
    else if (empty) answer({ result: [] });
    else if (frame.method === 'accounts.detect') answer({ result: { clis: ['codex', 'claude'].map((provider) => ({ provider, ...(fake.installed.includes(provider) ? { path: provider + '.exe' } : {}) })), localServers: fake.servers, envKeys: [], checkedAt: Date.now() } });
    else fake.held[frame.method] = answer;
  };
})();`;

test('first run: choice → AI (model setup, plan flow) → About you → the start text and the Manager answers', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-first-run-'));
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
  await page.waitForSelector('.shell, .repair-card', { timeout: 60_000 });
  assert.equal(await page.locator('.repair-card').count(), 0, 'First-run test needs a working desktop: ' + (await page.locator('.repair-card').allTextContents()).join(' '));
  await page.addInitScript(OFFLINE_MY_ID);
  await page.addInitScript(PLAN_FAKE); // off until the plan flow's part
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(w, h); }, [width, height]);
  await size(1280, 820);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const noScroll = async (label) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll at ${label} (${overflow}px)`);
  };

  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  const settings = () => rpc.call('settings.get');
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager' && !agent.archivedAt);
  assert.ok(manager, 'a fresh profile has the seed Manager');
  assert.deepEqual((await settings()).onboarding, { completed: false, step: 'tour' }, 'the choice first (its step id is still tour)');
  const agentsBefore = (await rpc.call('agents.list')).filter((agent) => !agent.archivedAt).length;

  // The layer in the Tasks page's place, inside the frame.
  const layer = page.locator('.first-run-view');
  await layer.waitFor({ timeout: 20_000 });
  assert.equal(await page.locator('.sidebar').count(), 0, 'no sidebar during the setup');
  assert.equal(await page.getByRole('button', { name: /^(Hide|Show) sidebar/ }).count(), 0, 'and no switch for it');
  const choice = layer.locator('.first-run-card[data-card="first-run-choice"]');
  await choice.waitFor({ timeout: 10_000 });
  assert.equal((await page.locator('.first-run-step').textContent())?.trim(), '', 'no step line on the choice card');
  assert.equal(await layer.locator('.tour-player').count(), 0, 'no feedback video in the first run');
  const setUpButton = choice.locator('button.first-run-choice', { hasText: 'Set up my team' });
  assert.ok(await setUpButton.isVisible(), 'the first choice');

  // "Connect to an existing company": the Connect card in the cards' column; Back returns to the choice.
  const connectButton = choice.locator('button.first-run-choice', { hasText: 'Connect to an existing company' });
  assert.ok(await connectButton.isVisible(), 'the second choice');
  const connectCard = page.locator('.first-run-card[data-card="first-run-connect"]');
  await expectStable(page, ['.first-run-view > .frame-header'], async () => {
    await connectButton.click();
    await connectCard.waitFor({ timeout: 10_000 });
  });
  // One field for a company's code, no role; My ID has its own place in the profile menu. No code of its own – a company not set up yet has none
  await connectCard.locator('.remote-enter-row').getByRole('textbox', { name: 'Code', exact: true }).waitFor({ timeout: 15_000 });
  assert.equal((await connectCard.locator('.remote-enter-row .set-row-label').textContent())?.trim(), 'Enter a code');
  assert.equal(await connectCard.getByRole('button', { name: 'Join' }).isDisabled(), true, 'Join waits for a whole code');
  assert.equal(await connectCard.locator('.remote-id').count(), 0, 'no Company ID or My ID before the company exists');
  assert.equal(await connectCard.getByRole('button', { name: 'Copy' }).count(), 0);
  assert.equal(await connectCard.getByRole('combobox').count(), 0, 'no role to pick');
  assert.equal((await settings()).onboarding.step, 'tour', 'opening the card writes no step');
  await shot('first-run-00a-connect-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-00b-connect-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height, label] of [[640, 480, '640x480'], [420, 860, 'phone']]) {
    await size(width, height);
    await page.waitForTimeout(500);
    await connectCard.waitFor({ timeout: 5_000 }); // the card stays open across the phone layout
    await shot(`first-run-00c-connect-${label}`);
    await noScroll(`connect ${label}`);
  }
  await size(1280, 820);
  await page.waitForTimeout(400);
  await connectCard.getByRole('button', { name: 'Back' }).click();
  await choice.waitFor({ timeout: 10_000 });
  assert.equal((await settings()).onboarding.step, 'tour', 'Back writes no step');

  // "Set up my team" → the AI card ("Step 1 of 2"); its Back returns to the choice, and on again.
  const toAi = async () => {
    await setUpButton.click();
    await page.locator('.first-run-card[data-card="first-run-ai"]').waitFor({ timeout: 15_000 });
    assert.equal(await page.locator('dialog.tour-dialog[open]').count(), 0, 'Set up my team opens no dialog');
    assert.equal((await settings()).onboarding.step, 'ai');
    assert.equal((await page.locator('.first-run-step').textContent())?.trim(), 'Step 1 of 2');
  };
  await toAi();
  await page.locator('.first-run-card[data-card="first-run-ai"]').getByRole('button', { name: 'Back' }).click();
  await choice.waitFor({ timeout: 10_000 });
  assert.equal((await settings()).onboarding.step, 'tour', "the AI card's Back returns to the choice");
  await toAi();

  // AI card: the model setup – rows, their buttons, the reserved link cell and the status line; the scan fills the
  // rows without moving anything.
  const ai = page.locator('.first-run-card[data-card="first-run-ai"]');
  await ai.waitFor({ timeout: 15_000 });
  const frame = ['.first-run-card', '.first-run-card .model-setup-tiles', '.first-run-card .model-setup-status', '.first-run-actions'];
  await expectStable(page, frame, async () => {
    await ai.locator('.model-setup-tiles').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1_500); // the scan's answer is in
  });
  // 15.12.2026: one grid of nine tiles, each provider once – a plan named as the person knows it (09.12.2026, Sara)
  const buttons = ai.locator('.model-setup-tiles');
  const checkHooksNotice = async (group) => {
    const notice = group.locator('#claude-hooks-notice');
    assert.ok(await notice.isVisible());
    assert.match(await notice.textContent(), /Claude Code hooks.*PreToolUse.*Stop.*do not run for Autark agents/);
    assert.equal(await group.locator('.tile-claude').getAttribute('aria-describedby'), 'claude-hooks-notice');
  };
  // In the first run nobody has hooks to ask about: the line stands in Settings only.
  assert.equal(await ai.locator('#claude-hooks-notice').count(), 0);
  assert.equal(await ai.locator('.tile-claude').getAttribute('aria-describedby'), null);
  for (const label of ['Claude plan', 'ChatGPT plan', 'Google plan', 'API key', 'Local server']) assert.equal(await buttons.getByRole('button', { name: label }).count(), 1, label);
  assert.equal(await ai.locator('.cli-row').count(), 0, 'no program rows besides the tiles');
  assert.equal(await ai.locator('.model-setup-flow .first-run-link.inert').count(), 1, 'the link cell is reserved before any sign-in');
  const continueButton = ai.locator('.first-run-buttons button', { hasText: /^Continue/ });
  const goesOn = async (words, label) => assert.deepEqual([await continueButton.textContent(), await continueButton.isEnabled()], [words, true], label);
  await ai.locator('.first-run-actions button.primary:enabled').waitFor({ timeout: 10_000 }); // the demo model answers
  await shot('first-run-01-ai-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-02-ai-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // API key opens its form inline under the buttons; the buttons stay where they are; a second press closes it.
  const apiKey = buttons.getByRole('button', { name: 'API key' });
  const buttonFrame = ['.first-run-card .model-setup-tiles', '.first-run-card .model-setup-status'];
  await expectStable(page, buttonFrame, async () => { await apiKey.click(); await page.waitForTimeout(200); });
  assert.equal(await apiKey.getAttribute('aria-pressed'), 'true');
  await shot('first-run-03-api-key-form');
  // Sara on 0.3.44: Provider stood on "OpenAI" and a Claude key had to be moved by hand. The key's prefix picks it (3.4.66).
  const keyForm = ai.locator('.add-account');
  await keyForm.getByLabel('API key', { exact: true }).fill('sk-ant-api03-not-a-real-key');
  await keyForm.getByText('Anthropic key – provider set to Anthropic', { exact: true }).waitFor({ timeout: 5_000 });
  await shot('first-run-03b-api-key-anthropic');
  await expectStable(page, buttonFrame, async () => { await apiKey.click(); await page.waitForTimeout(200); });
  assert.equal(await apiKey.getAttribute('aria-pressed'), 'false');

  // From here the plan flow's runtime calls get fake answers in the page – and the next scan finds both CLIs missing
  // and nothing that can answer (planFake.empty, until the plan signs in). Crossing the phone layout mounts the
  // card again, which scans again.
  await page.evaluate(() => { window.__planFake.on = true; window.__planFake.empty = true; });
  await size(420, 860);
  await page.waitForTimeout(600);
  await size(1280, 820);
  await page.waitForFunction(() => window.__planFake.calls.includes('accounts.detect'), undefined, { timeout: 10_000 });
  await page.waitForTimeout(800); // the scan's account list and models are in
  await ai.getByRole('button', { name: 'Continue without AI', exact: true }).waitFor({ timeout: 5_000 }); // nothing can answer: the way on says so
  await goesOn('Continue without AI', 'no dead end without an AI');
  assert.equal(await ai.getByRole('button', { name: /Skip/ }).count(), 0, 'no Skip');
  await size(1200, 680);
  await page.waitForTimeout(500);
  await page.locator('.first-run-scroll').evaluate(el => { el.scrollTop = 0; });
  assert.equal(await page.evaluate(() => {
    const line = document.querySelector('.first-run-card .first-run-status');
    const box = line.getBoundingClientRect();
    return box.bottom <= innerHeight && document.elementFromPoint(box.x + 4, box.y + box.height / 2) === line;
  }), true, 'that no AI answers yet is in view on a small window');
  await size(1280, 820);
  await page.waitForTimeout(300);
  const free = ai.locator('.first-run-free');
  assert.equal((await free.textContent()).trim(), 'Free, without a plan: Install Ollama and load a model that can use tools. It shows up here by itself. On a small PC it answers slowly.');
  await shot('first-run-03-no-model-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-03-no-model-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height, label] of [[640, 480, '640x480'], [420, 860, 'phone']]) {
    await size(width, height);
    await page.waitForTimeout(500);
    await shot(`first-run-03-no-model-${label}`);
    await free.scrollIntoViewIfNeeded();
    await shot(`first-run-03-no-model-${label}-free`);
    await noScroll(`no model ${label}`);
  }
  await size(1280, 820);
  await page.waitForTimeout(500);
  const release = (method, reply) => page.evaluate(([m, r]) => { const answer = window.__planFake.held[m]; delete window.__planFake.held[m]; answer(r); }, [method, reply]);
  const pushEvent = (event, data) => page.evaluate(([e, d]) => window.__planFake.event(e, d), [event, data]);
  const detects = () => page.evaluate(() => window.__planFake.calls.filter((method) => method === 'accounts.detect').length);
  const waitHeld = (method) => page.waitForFunction((m) => Boolean(window.__planFake.held[m]), method, { timeout: 10_000 });
  const status = ai.locator('.model-setup-status');
  const waitStatus = (pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.first-run-card .model-setup-status')?.textContent ?? ''), pattern.source, { timeout: 10_000 });
  const plansFrame = [...frame, '.first-run-card .model-setup-flow .first-run-link', '.first-run-buttons button:last-child'];
  const codex = ai.locator('button.model-setup-tile.tile-codex');
  const claude = ai.locator('button.model-setup-tile.tile-claude');
  const tries = () => page.evaluate(() => window.__planFake.calls.filter((method) => method === 'accounts.try').length);
  const waits = ai.locator('.first-run-actions .first-run-status');
  assert.equal(await waits.textContent(), NO_AI_YET, 'without any AI the card says what that means');

  // 01.01.2027 (3.1.125): an Ollama started while the card is open shows up by itself, and goes again when it is stopped.
  const server = { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', version: '0.36.1', models: ['qwen3:8b'] };
  const serverAccount = { id: 'acc_fake_ollama', provider: 'ollama', label: 'Ollama', auth: 'local', baseUrl: server.baseUrl, state: 'ok', priority: 0, enabled: true, detected: true, createdAt: Date.now() };
  const serverModel = { ...(await rpc.call('models.list')).find((model) => model.available), id: 'ollama/qwen3:8b', provider: 'ollama', model: 'qwen3:8b', name: 'qwen3:8b' };
  const runs = (on) => page.evaluate(([one, account, model]) => { Object.assign(window.__planFake, { servers: one ? [one] : [], accounts: one ? [account] : null, models: one ? [model] : null }); }, [on ? server : null, serverAccount, serverModel]);
  await runs(true);
  await ai.locator('.connection-row', { hasText: 'Ollama' }).waitFor({ timeout: 15_000 });
  await ai.getByRole('button', { name: 'Continue', exact: true }).waitFor({ timeout: 5_000 });
  await goesOn('Continue', 'the local model answers');
  assert.equal(await waits.textContent(), '', 'and the line is gone');
  assert.equal(await free.count(), 0);
  await shot('first-run-03-ollama-started-later-light');
  await runs(false);
  await ai.getByRole('button', { name: 'Continue without AI', exact: true }).waitFor({ timeout: 15_000 });

  // Without an AI the setup goes on; Back leads here again.
  await continueButton.click();
  const aboutCard = page.locator('.first-run-card[data-card="first-run-about"]');
  await aboutCard.waitFor({ timeout: 15_000 });
  assert.equal((await settings()).onboarding.step, 'about', '"Continue without AI" goes on');
  await aboutCard.getByRole('button', { name: 'Back' }).click();
  await ai.waitFor({ timeout: 15_000 });
  await ai.getByRole('button', { name: 'Continue without AI', exact: true }).waitFor({ timeout: 15_000 });
  await page.waitForTimeout(800); // the card's own scan is in

  // A plan that cannot run the agents, while nothing else answers: what is wrong and what to do next; the way on stays "without AI".
  const signInAs = async (tile, account, settled) => {
    await tile.click();
    await waitHeld('accounts.add');
    await release('accounts.add', { result: { ...account, signInUrl: 'https://example.com/oauth?test=1' } });
    await ai.locator('.model-setup-flow button.first-run-link').waitFor({ timeout: 5_000 });
    await page.evaluate((one) => { window.__planFake.accounts = [one]; }, settled); // every scan lists it from now on
    await pushEvent('account.upserted', settled);
  };
  const saysNo = async (tile, text, chip, name) => {
    await page.waitForFunction((line) => document.querySelector('.first-run-card .model-setup-status.error')?.textContent === line, text, { timeout: 10_000 });
    await ai.locator('.account-row', { hasText: chip }).waitFor({ timeout: 5_000 });
    assert.equal(await tile.getAttribute('aria-busy'), 'false', `${name}: the flow ended`);
    assert.notEqual(await tile.locator('.model-setup-tile-state').textContent().catch(() => ''), 'Connected', `${name}: the tile does not say Connected`);
    for (const [width, height, label] of [[1280, 820, 'light'], [640, 480, '640x480'], [420, 860, 'phone']]) {
      await size(width, height);
      await page.waitForTimeout(500);
      assert.equal(await status.textContent(), text, `${name}: the reason stays at ${label}`);
      assert.equal(await status.evaluate((line) => line.scrollWidth <= line.clientWidth + 1), true, `${name}: the reason is not cut off at ${label}`);
      await goesOn('Continue without AI', `${name}: no AI answers at ${label}`);
      assert.equal(await waits.textContent(), NO_AI_YET);
      await status.scrollIntoViewIfNeeded();
      await shot(`first-run-03-${name}-${label}`);
      await noScroll(`${name} ${label}`);
    }
    await size(1280, 820);
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(`first-run-03-${name}-dark`);
    await page.emulateMedia({ colorScheme: 'light' });
  };
  const removed = async (id) => {
    await page.evaluate(() => { window.__planFake.accounts = null; });
    await pushEvent('account.removed', { id });
    await waitStatus(/^You can pick more than one\.$/); // the account is gone, and the line about it
    await page.waitForTimeout(500);
  };
  const claudeFree = { id: 'acc_fake_claude_free', provider: 'claude', label: 'Claude Code', auth: 'cli', state: 'needs_login', priority: 0, enabled: true, detected: false, createdAt: Date.now() };
  await signInAs(claude, claudeFree, { ...claudeFree, state: 'error', plan: 'free' });
  await saysNo(claude, CLAUDE_FREE_TEXT, 'Needs Pro or Max', 'claude-free');
  assert.equal(await tries(), 0, 'Claude Free is told by its check: no question is sent');
  await removed(claudeFree.id);

  const noCodex = { ...claudeFree, id: 'acc_fake_no_codex', provider: 'codex', label: 'Codex' };
  await signInAs(codex, noCodex, { ...noCodex, state: 'ok' });
  await waitHeld('accounts.try');
  assert.equal(await status.textContent(), checkingText('codex'), 'the card shows that it is checking');
  const held = { ...noCodex, enabled: false, state: 'disabled', hold: { reason: 'billing', why: 'plan', since: Date.now(), message: 'To use Codex with your ChatGPT plan, upgrade to Plus.' } };
  await page.evaluate((one) => { window.__planFake.accounts = [one]; }, held);
  await pushEvent('account.upserted', held);
  await release('accounts.try', { result: { ok: false, reason: 'plan', why: 'plan', message: held.hold.message } });
  await saysNo(codex, NO_CODEX_TEXT, 'plan too small', 'chatgpt-no-codex');
  assert.equal(await tries(), 1, 'one question');
  await removed(noCodex.id);

  await expectStable(page, plansFrame, async () => { await codex.click(); await waitStatus(/^Installing the ChatGPT connection… \(1–2 min\)$/); });
  assert.equal(await codex.getAttribute('aria-busy'), 'true', 'busy on the pressed button');
  assert.equal(await claude.getAttribute('aria-busy'), 'false', 'and on that one only');
  await shot('first-run-04a-plan-installing');
  await waitHeld('accounts.add'); // add installs the missing program itself: no separate install call
  assert.equal(await ai.locator('.model-setup-flow button.first-run-link').count(), 0, 'no page yet: the inert placeholder holds the cell');
  assert.equal(await page.evaluate(() => window.__planFake.calls.includes('accounts.install')), false, 'one install path: accounts.add');
  const fakeAccount = { id: 'acc_fake_codex', provider: 'codex', label: 'Codex', auth: 'cli', state: 'needs_login', priority: 0, enabled: true, detected: false, createdAt: Date.now() };
  await expectStable(page, plansFrame, async () => {
    await release('accounts.add', { result: { ...fakeAccount, signInUrl: 'https://auth.openai.com/oauth/authorize?test=1' } });
    await ai.locator('.model-setup-flow button.first-run-link').waitFor({ timeout: 5_000 });
  });
  assert.ok(await ai.getByRole('button', { name: 'Open sign-in page' }).isVisible(), 'the page the sign-in printed is offered');
  await shot('first-run-04b-plan-sign-in-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-04c-plan-sign-in-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  // the window crossing the phone layout mounts the card again: the sign-in being finished stays (line, link, busy)
  await size(420, 860);
  await page.waitForTimeout(500);
  await ai.locator('.model-setup-flow button.first-run-link').waitFor({ timeout: 5_000 });
  assert.equal(await status.textContent(), '', 'the flow survives the remount (no waiting line, CEO 20.12.2026)');
  await shot('first-run-04c-plan-sign-in-phone');
  await noScroll('plan sign-in phone');
  await size(1280, 820);
  await page.waitForTimeout(500);
  await ai.locator('.model-setup-flow button.first-run-link').waitFor({ timeout: 5_000 });
  assert.equal(await codex.getAttribute('aria-busy'), 'false', 'waiting for the browser, the button works again after the remount (a click opens a fresh sign-in)');
  // the sign-in finished in the browser: the Codex row becomes its account row (with the plan's two limit bars – the
  // rows above the buttons grow by them once; the buttons, the link cell and the line keep their order)
  const scansBefore = await detects();
  // The finished flow scans again; the fake lists must already contain the signed-in account.
  await page.evaluate((account) => { window.__planFake.empty = false; window.__planFake.accounts = [account]; window.__planFake.installed = ['codex']; }, { ...fakeAccount, state: 'ok' });
  await pushEvent('account.upserted', { ...fakeAccount, state: 'ok' });
  await waitHeld('accounts.try');
  assert.equal(await status.textContent(), checkingText('codex'), 'signed in: the card shows that it is checking');
  assert.equal(await codex.getAttribute('aria-busy'), 'true', 'the tile is busy while it asks');
  assert.equal(await ai.locator('.model-setup-status.ok').count(), 0, 'nothing is green before the plan answered');
  await shot('first-run-04c-plan-checking-light');
  await release('accounts.try', { result: { ok: true, ms: 2100, model: 'GPT' } });
  await waitStatus(/^ChatGPT account signed in, and it answers\.$/);
  await ai.locator('.account-row.plan.provider-codex .account-limits').waitFor({ timeout: 5_000 });
  assert.equal(await ai.locator('.model-setup-plans .account-row.provider-codex').count(), 1, 'the Codex login stands under My plans');
  assert.ok(await ai.locator('.model-setup-status.ok').isVisible(), 'the success line is green');
  await page.waitForFunction((count) => window.__planFake.calls.filter((method) => method === 'accounts.detect').length > count, scansBefore, { timeout: 10_000 }); // the finished flow scanned again
  await ai.locator('.first-run-actions button.primary:enabled').waitFor({ timeout: 10_000 }); // a model can answer again
  await page.waitForTimeout(500);
  await shot('first-run-04d-plan-works-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-04e-plan-works-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height, label] of [[640, 480, '640x480'], [420, 860, 'phone']]) {
    await size(width, height);
    await page.waitForTimeout(500);
    await shot(`first-run-04f-plan-works-${label}`);
    await noScroll(`plan ${label}`);
    assert.equal(await status.textContent(), answersText('codex'), `the line stays at ${label}`);
  }
  await size(1280, 820);
  await page.waitForTimeout(300);
  // The connected plan is its account row under My plans; its tile says Connected (a click there adds a second account).
  assert.equal(await codex.locator('.model-setup-tile-state').textContent(), 'Connected', 'the ChatGPT tile says Connected');
  assert.equal(await tries(), 2, 'this sign-in asked its one question, and no scan or remount asked again');
  assert.equal(await page.evaluate(() => window.__planFake.calls.includes('accounts.login')), false, 'no second sign-in');
  // Claude plan: a failed install says why in the same line, red; nothing moves.
  await expectStable(page, plansFrame, async () => { await claude.click(); await waitStatus(/^Installing the Claude connection… \(1–2 min\)$/); });
  await waitHeld('accounts.add');
  const scansFailed = await detects();
  await expectStable(page, plansFrame, async () => {
    await release('accounts.add', { error: { code: 'unavailable', message: 'Could not install Claude Code. Check your connection and try again.' } });
    await waitStatus(/^Could not install Claude Code\. Check your connection and try again\.$/);
  });
  assert.ok(await ai.locator('.model-setup-status.error').isVisible(), 'the reason is red');
  assert.equal(await claude.getAttribute('aria-busy'), 'false', 'the flow ended');
  await shot('first-run-04g-plan-install-failed-light');
  const cardHeight = () => page.evaluate(() => document.querySelector('.first-run-card')?.getBoundingClientRect().height);
  const aiHeight = await cardHeight();
  await page.waitForFunction((count) => window.__planFake.calls.filter((method) => method === 'accounts.detect').length > count, scansFailed, { timeout: 10_000 });
  await page.evaluate(() => { window.__planFake.on = false; });
  await page.waitForTimeout(300);

  // A small laptop window (1280×720 screen): the long step's action row stays in view, unscrolled.
  const inView = (selector) => page.evaluate((s) => {
    const el = document.querySelector(s);
    const box = el.getBoundingClientRect();
    const view = document.querySelector('.first-run-scroll').getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.top >= view.top && box.bottom <= Math.min(view.bottom, innerHeight) && el.contains(hit);
  }, selector);
  await size(1200, 680);
  await page.waitForTimeout(500);
  await page.locator('.first-run-scroll').evaluate(el => { el.scrollTop = 0; });
  assert.ok(await page.locator('.first-run-scroll').evaluate(el => el.scrollHeight > el.clientHeight), 'the step is longer than the window');
  assert.equal(await inView('.first-run-actions button.primary'), true, 'Continue is fully in view without scrolling');
  await shot('first-run-04h-small-laptop');
  // A long first step must not leave the next step scrolled down.
  await page.locator('.first-run-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await continueButton.click();
  const about = page.locator('.first-run-card[data-card="first-run-about"]');
  await about.waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.first-run-scroll').evaluate(el => el.scrollTop), 0, 'next step opens at its top');
  await size(1280, 820);
  assert.equal((await settings()).onboarding.step, 'about');
  assert.equal((await page.locator('.first-run-step').textContent())?.trim(), 'Step 2 of 2');
  // The card's one line: the model routing picks for the Manager now (the demo model here), by its short name –
  // the catalog name without the vendor word, as the composer's model chip says it ("Claude Opus 5.5" → "Opus 5.5").
  const { modelId } = await rpc.call('routing.preview', { agentId: manager.id });
  const modelName = shortModelName((await rpc.call('models.list')).find((model) => model.id === modelId).name);
  await page.waitForFunction((text) => document.querySelector('[data-card="first-run-about"] .first-run-status')?.textContent === text, `Your Manager answers with ${modelName}.`, { timeout: 30_000 });
  const start = about.getByRole('button', { name: 'Start' });
  const company = about.getByLabel('Company name', { exact: true });
  assert.equal(await company.evaluate((input) => input.required), true, 'the company is required');
  assert.equal(await start.isEnabled(), false, 'Start needs a name and a company');
  // Name and company only: typing moves nothing.
  await expectStable(page, ['.first-run-card', '.first-run-actions'], async () => {
    await about.getByRole('textbox', { name: 'Your name', exact: true }).fill('Test Person');
    await company.fill('Test GmbH');
  });
  assert.equal(await about.locator('textarea').count(), 0, 'no first-request field');
  // The mode (owner 19.11.2026): two radio rows, Secure checked on a new company (08.12.2026); 30.11.2026 (Felix, first minute) the card's
  // first part, under "How far may your team go?".
  const access = about.locator('fieldset.first-run-access');
  assert.match((await access.locator('legend').textContent())?.trim() ?? '', /^How far may your team go\? You can change this later in Settings › Security\.$/);
  assert.equal(await access.getByRole('radio').count(), 2, 'Trust AI and Secure');
  assert.equal(await access.getByRole('radio', { name: /^Secure/ }).isChecked(), true, 'Secure is preselected on a new company');
  assert.equal(await access.getByRole('radio', { name: /^Trust AI/ }).isChecked(), false);
  assert.match(await access.getByRole('radio', { name: /^Trust AI/ }).evaluate((input) => input.labels[0].innerText), /saved logins without asking/);
  assert.match(await access.getByRole('radio', { name: /^Secure/ }).evaluate((input) => input.labels[0].innerText), /Autark asks before/);
  // 17.11.2026: sharing in the public library is asked here; CEO 14.12.2026: ticked on a new company, this run keeps it so.
  const share = about.getByRole('checkbox', { name: /^Public library/ });
  assert.equal(await share.isChecked(), true, 'sharing in the public library is visible and ticked');
  assert.notEqual((await settings()).library?.publish, false, 'the setting itself is untouched until Start');
  await shot('first-run-04b-about-library-default');
  await share.scrollIntoViewIfNeeded(); // scrolling to the box is not a move; the sticky action row needs it in view first
  await expectStable(page, ['.first-run-card', '.first-run-actions'], async () => { await share.uncheck(); await share.check(); }); // ticking moves nothing
  // CEO 14.12.2026: English only – no language choice on the card.
  assert.equal(await about.getByRole('combobox').count(), 0, 'no language select');
  t.diagnostic(`card heights: AI ${aiHeight}px, About ${await cardHeight()}px`);
  await shot('first-run-05-about-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-06-about-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height, label] of [[640, 480, '640x480'], [420, 860, 'phone']]) {
    await size(width, height);
    await page.waitForTimeout(500);
    await shot(`first-run-07-about-${label}`);
    await noScroll(label);
    await start.click({ trial: true }); // reachable without actually finishing setup
  }
  await size(1280, 820);
  await page.waitForTimeout(400);

  // Start: the profile is saved, nobody is created, the Manager's chat opens with its two opening lines – F07 the start
  // line in the person's name, then the Manager's first message directly below it (B-090: both written by the app, no
  // turn) – and the Manager answers the person's reply; that first turn reads the start line too.
  // 08.12.2026 (task 3.4.14): Secure preselected and untouched – the first Start says once what Secure means, with a
  // one-tap switch to Trust AI, and starts nothing; the button then reads "Start with Secure".
  await start.click();
  const secureNote = about.locator('.first-run-secure-note');
  await secureNote.waitFor({ timeout: 5_000 });
  assert.match((await secureNote.innerText()).trim(), /^Secure: you have to approve many steps, and your team can't do everything on its own\. The AI also works noticeably worse in Secure, because it often has to stop and wait for you\. You can switch any time in Settings › Security\.\s+Start with Trust AI$/);
  assert.equal((await settings()).onboarding.step, 'about', 'the first Start with Secure untouched starts nothing');
  assert.equal(await about.getByRole('button', { name: 'Start with Secure', exact: true }).count(), 1);
  await shot('first-run-07b-about-secure-note-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-07c-about-secure-note-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await size(420, 860);
  await page.waitForTimeout(500);
  await shot('first-run-07d-about-secure-note-phone');
  await noScroll('phone with the Secure line');
  await size(1280, 820);
  await page.waitForTimeout(400);
  await about.getByRole('button', { name: 'Start with Secure', exact: true }).click();
  // About you is the last card (15.12.2026: no saved-passwords card after it): Start opens the Manager's chat.
  await page.waitForFunction(() => location.hash.startsWith('#/chat/'), undefined, { timeout: 20_000 });
  const chatId = await page.evaluate(() => decodeURIComponent(location.hash.slice('#/chat/'.length)));
  await page.locator('.sidebar').waitFor({ timeout: 20_000 }); // the setup is through: the sidebar is there
  const done = await settings();
  assert.deepEqual([done.profile.name, done.profile.company], ['Test Person', 'Test GmbH']);
  assert.deepEqual(done.onboarding, { completed: true, step: 'done' });
  assert.equal(done.security?.mode, 'secure', 'Start writes the Secure defaults');
  assert.equal(done.library?.publish, true, 'ticked: sharing in the public library is on');
  assert.equal((await rpc.call('agents.list')).filter((agent) => !agent.archivedAt).length, agentsBefore, 'only the Manager: nobody was created');
  await page.locator('article.message.agent').first().waitFor({ timeout: 20_000 }); // the Manager's first message
  let messages = await rpc.call('messages.list', { conversationId: chatId, limit: 20 });
  const startLines = messages.filter((message) => message.authorKind === 'human');
  assert.equal(startLines.length, 1, "one line in the person's name: the start line");
  const [startLine] = startLines;
  assert.match(startLine.body, /^Sent by Autark\b/, 'the start line, in English like all app text');
  const welcome = messages.filter((message) => message.authorId === manager.id);
  assert.equal(welcome.length, 1, "the Manager's first message, once");
  assert.match(welcome[0].body, /^Hi Test Person, [^\n]*\n\nShall I show you everything Autark can do, so you know how it all works\? I'll show it to you here, one thing at a time, and you try it as we go\.\n\nOr give me a first job[^\n]*\n\nIf you like, tell me too:/, 'the greeting (English, whatever the team speaks) offers the tour and a first job before its optional questions');
  assert.equal(welcome[0].seq, startLine.seq + 1, "the Manager's first message directly below the start line");
  assert.deepEqual(messages.map((message) => message.id), [startLine.id, welcome[0].id], 'nothing else in the chat');
  assert.ok(messages.every((message) => !message.runId), 'both written by the app, no model run');
  assert.deepEqual(await page.locator('article.message').evaluateAll((list) => list.map((item) => item.dataset.messageId)), [welcome[0].id], 'the greeting is the one bubble');
  const startRow = page.locator(`.status-line[data-message-id="${startLine.id}"]`);
  assert.equal(await startRow.count(), 1, 'the start line Autark sent shows as a small system line, not as the person\'s bubble');
  assert.ok((await startRow.boundingBox()).y < (await page.locator('article.message.agent').first().boundingBox()).y, 'the start line, then the greeting');
  assert.equal(await startRow.locator('span').first().evaluate((el) => getComputedStyle(el).whiteSpace), 'normal', 'all its words, also on a phone: the start line wraps, never cut to "…"');
  assert.deepEqual((await rpc.call('agents.activity')).filter((run) => run.chats?.includes(chatId)), [], 'nobody works until the person answers');
  // 09.12.2026 (Sara's student run): the greeting asks nothing yet – the password and star cards come after the first useful answer.
  assert.equal(await page.locator('article.message.agent').first().getByRole('radio').count(), 0, 'no card in the greeting');
  await shot('first-run-08-manager-welcome-light');
  await page.locator('.composer-input').last().fill('Sag nur ok.');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('article.message.agent').length >= 2, undefined, { timeout: 90_000 }); // the Manager's turn
  for (let i = 0; i < 100 && (await rpc.call('agents.activity')).length; i++) await page.waitForTimeout(200);
  await page.waitForTimeout(1500);
  messages = await rpc.call('messages.list', { conversationId: chatId, limit: 20 });
  const own = messages.filter((message) => message.authorKind === 'human');
  assert.deepEqual(own.map((message) => message.id).slice(0, 1), [startLine.id], 'the start line stays first');
  assert.equal(own.length, 2, "the start line and the person's answer");
  const answer = messages.filter((message) => message.authorId === manager.id && message.runId).at(-1);
  assert.ok(answer && answer.id !== welcome[0].id, 'the Manager answered');
  // 3.1.176: no card under the answer – the password and star questions come later, one at a time (runtime/offers/offers.ts).
  assert.deepEqual(messages.filter((message) => message.authorId === manager.id && !message.runId).map((message) => message.id), [welcome[0].id], 'nothing is offered under the first answer');
  assert.equal(await page.locator('article.message.agent').getByRole('radio').count(), 0, 'no card under the answer');
  await shot('first-run-08-manager-chat-light');

  // The Tasks page after the first run while no model can answer – the status line says so with Connect (the signals
  // are emptied by pushed runtime events and refilled after); Connect leads to Settings › Models.
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await page.locator('.main-slot .tasks-page').waitFor({ timeout: 10_000 });
  const demoAccounts = await rpc.call('accounts.list');
  const demoModels = await rpc.call('models.list');
  await page.evaluate(([list]) => { for (const account of list) window.__planFake.event('account.removed', { id: account.id }); window.__planFake.event('models.updated', []); }, [[...demoAccounts, fakeAccount]]); // the faked plan too
  const band = page.locator('[data-notice="no-ai"]');
  await band.waitFor({ timeout: 5_000 });
  assert.match(await band.textContent(), /No AI is connected yet – your team can't start\./);
  await shot('first-run-09-home-no-ai-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-10-home-no-ai-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await band.getByRole('button', { name: 'Connect' }).click();
  await page.waitForFunction(() => location.hash === '#/settings/models', undefined, { timeout: 5_000 });
  const modelsGroup = page.locator('#settings-models');
  await modelsGroup.waitFor({ timeout: 10_000 });
  for (const label of ['Claude Code', 'Codex', 'API key', 'Local server']) {
    assert.equal(await modelsGroup.locator('.model-setup-tiles').getByRole('button', { name: label }).count(), 1, `Settings › Models: ${label}`);
  }
  await checkHooksNotice(modelsGroup);
  await shot('first-run-11-settings-models');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('first-run-11b-settings-models-dark');
  await size(420, 860);
  await page.waitForTimeout(500); // the phone layout remounts Settings
  await checkHooksNotice(modelsGroup);
  await shot('first-run-11c-settings-models-phone');
  await noScroll('Settings › Models on a phone');
  await size(1280, 820);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(([list, all]) => { for (const account of list) window.__planFake.event('account.upserted', account); window.__planFake.event('models.updated', all); }, [demoAccounts, demoModels]);
  await page.evaluate(() => { location.hash = '#/tasks'; });
  await page.locator('.main-slot .tasks-page').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-notice="no-ai"]').count(), 0, 'gone as soon as a model can answer');

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
