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

test('a saved Ollama limit explains why the task stopped and opens the real model choice', { timeout: 120_000 }, async (t) => {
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
  const task = await rpc.call('tasks.create', { title: 'Make a shopping list for potato soup', to: manager.id, at: Date.now() + 86_400_000 });
  await rpc.call('chats.get', { id: task.id }); // createTo has already made its room
  // Seed the actual persisted shape from 0.3.42; a provider and a large prompt are not required for this renderer test.
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  const error = "This turn needs about 49621 tokens including room for the answer; gemma3:1b's maximum context is 32768. Choose a model with a larger context window.";
  try {
    db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments,
      mentions, priority, state, silent, meta, created_at)
      VALUES ('msg_context_hint_test', ?, (SELECT COALESCE(MAX(seq), 0)+1 FROM messages WHERE conversation_id=?),
        ?, 'agent', 'text', '', '[]', '[]', 'normal', 'failed', 0, ?, ?)`)
      .run(task.id, task.id, manager.id, JSON.stringify({ error }), Date.now());
  } finally { db.close(); }
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, task.id);
  const card = page.locator('.message-failure.state-failed');
  await card.waitFor({ timeout: 20_000 });
  assert.equal(await page.locator('.chat-sub .chat-resting').textContent(), heading);
  assert.equal(await card.getByText(heading, { exact: true }).count(), 1);
  assert.equal(await card.getByText('Pick a bigger model, then press Retry.', { exact: true }).count(), 1);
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
  const choice = menu.getByRole('menuitemradio').first();
  const selected = await choice.getAttribute('title');
  assert.ok(selected);
  await choice.click();
  const confirm = page.getByRole('dialog', { name: 'Switch model now?' });
  await confirm.getByRole('button', { name: 'Switch now' }).click();
  // This is the agent's real start model (not the composer's one-message suggestion).
  for (let i = 0; i < 50; i++) {
    const updated = (await rpc.call('agents.list')).find((agent) => agent.id === manager.id);
    if (updated.modelPolicy?.pin === selected) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail('the chosen model was not saved to the agent');
});
