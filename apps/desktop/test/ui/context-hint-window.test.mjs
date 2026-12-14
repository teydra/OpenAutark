import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const electronPath = path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const heading = 'This model is too small for this task';

test('an Ollama limit explains why the task stopped and opens the real model choice', { timeout: 120_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-context-hint-'));
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close();
    await app.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  });
  const page = await app.firstWindow();
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const makeTask = async (rejected) => {
    const task = await rpc.call('tasks.create', { title: 'Make a shopping list for potato soup', to: manager.id, at: Date.now() + 86_400_000 });
    await rpc.call('chats.thread', { taskId: task.id }); // its room is made on demand (runtime/tasks/thread.ts)
    // Seed the persisted failure; a provider and a large prompt are not required for this renderer test.
    const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
    try {
      db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments,
        mentions, priority, state, silent, meta, created_at)
        VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0)+1 FROM messages WHERE conversation_id=?),
          ?, 'agent', 'text', '', '[]', '[]', 'normal', 'failed', 0, ?, ?)`)
        .run(`msg_failed_${task.id}`, task.id, task.id, manager.id, JSON.stringify({
          error, modelContextRequired: 49621, modelContextRejected: rejected,
        }), Date.now());
    } finally { db.close(); }
    return task;
  };
  const error = "This turn needs about 49621 tokens including room for the answer; gemma3:1b's maximum context is 32768. Choose a model with a larger context window.";
  const task = await makeTask('ollama:gemma3:1b');
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, task.id);
  const card = page.locator('.message-failure.state-failed');
  await card.waitFor({ timeout: 20_000 });
  assert.equal(await page.locator('.chat-sub .chat-resting').textContent(), heading);
  assert.equal(await card.getByText(heading, { exact: true }).count(), 1);
  assert.equal(await card.getByText('Pick a bigger model – Autark retries with it.', { exact: true }).count(), 1);
  assert.equal(await card.getByText(error, { exact: true }).isVisible(), false, 'technical details stay collapsed');
  assert.equal(await card.getByRole('button', { name: 'Retry', exact: true }).isEnabled(), true);
  const shot = async (name) => {
    if (!process.env.SCREENSHOTS) return;
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, name) });
  };
  await shot('context-hint.png');
  await card.getByRole('button', { name: 'Choose model' }).click();
  const menu = page.getByRole('menu', { name: 'Model' });
  await menu.waitFor();
  await shot('context-model-picker.png');
  // 3.4.60: the list is what the router could run now; one click saves it and retries (no "Switch now?" step) – a model
  // only a pay-per-use key runs asks "Billed per use – allow?" once
  const runnable = await rpc.call('models.runnable');
  const choice = menu.getByRole('menuitemradio').first();
  const selected = await choice.getAttribute('title');
  assert.ok(selected);
  assert.ok(runnable.runs.includes(selected) || runnable.paid.includes(selected), 'only models that can run now are offered');
  await choice.click();
  if (!runnable.runs.includes(selected)) await page.getByRole('dialog', { name: 'Billed per use – allow?' }).getByRole('button', { name: 'Allow' }).click();
  // This is the agent's real start model (not the composer's one-message suggestion).
  let saved;
  for (let i = 0; i < 50 && saved !== selected; i++) {
    saved = (await rpc.call('agents.list')).find((agent) => agent.id === manager.id).modelPolicy?.pin;
    if (saved !== selected) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(saved, selected, 'the chosen model was saved to the agent');
  const firstCard = page.locator(`[data-message-id="msg_failed_${task.id}"] .model-limit`);
  await firstCard.getByRole('button', { name: 'Choose model' }).waitFor({ state: 'detached', timeout: 10_000 }); // the button names the picked model now

  // When the only model was rejected, it stays out of the list even without a catalog limit.
  const second = await makeTask(selected);
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, second.id);
  const emptyCard = page.locator(`[data-message-id="msg_failed_${second.id}"] .model-limit`);
  // #620 leftover: the picker's own list is empty, so the card says so and sends to Settings instead of opening an empty picker
  await emptyCard.getByText('No connected model is big enough.', { exact: true }).waitFor();
  assert.equal(await emptyCard.getByRole('button', { name: 'Choose model' }).count(), 0);
  await emptyCard.getByRole('button', { name: 'Add a bigger model' }).click();
  await page.waitForURL((url) => url.hash === '#/settings/models', { timeout: 10_000 });
});
