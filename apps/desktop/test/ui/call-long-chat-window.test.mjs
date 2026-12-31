// A chat after a long call, in the built app: the newest lines are the call's 120 lines, which show only inside the call's one
// item, so the list's first pages and its first window hold no row a scroll could start from. The older line must still come
// into view by itself (ui/chat/list-fill.ts; unit test list-fill.test.ts). Seeds the chat straight into the test profile's
// database: calls.start is only for the person's own connection, and 120 spoken lines need no voice.
// Owns: this check. Never: a real call, audio or another device.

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
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

/** An older line, then a finished call: its row and its lines, as runtime/calls/call-log.ts leaves them. */
function seed(profile, chatId, agentId, lines) {
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
  try {
    const insert = db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments,
      mentions, priority, state, silent, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 'normal', 'final', ?, ?, ?)`);
    let seq = Number(db.prepare('SELECT last_seq FROM conversations WHERE id = ?').get(chatId).last_seq);
    const from = Date.now() - 3_600_000;
    const add = (id, author, kind, body, meta, silent = 0) => {
      seq += 1;
      insert.run(id, chatId, seq, author.id, author.kind, kind, body, silent, JSON.stringify(meta), from + seq * 1000);
    };
    const person = { id: 'human', kind: 'human' };
    const agent = { id: agentId, kind: 'agent' };
    add('msg_older', person, 'text', 'older note before the call', {});
    const said = Array.from({ length: lines }, (_, i) => {
      const mine = i % 2 === 0;
      return { author: mine ? person : agent, from: mine ? 'device:pc' : `agent:${agentId}`, name: mine ? 'This PC' : 'Manager', text: `call line ${i + 1}`, messageId: `msg_call_${i + 1}`, at: from + (i + 3) * 1000 };
    });
    const call = { id: 'call_long', participant: 'device:pc', name: 'This PC', startedAt: from, endedAt: from + (lines + 3) * 1000,
      lines: said.map(({ author, ...line }) => line) };
    add('msg_call_row', { id: 'system', kind: 'system' }, 'status', 'Call from This PC', { status: { type: 'note', text: 'Call from This PC' }, call }, 1);
    for (const line of said) add(line.messageId, line.author, 'text', line.text, { call: { id: 'call_long', participant: line.from, name: line.name } });
    db.prepare('UPDATE conversations SET last_seq = ?, last_message_at = ? WHERE id = ?').run(seq, from + seq * 1000, chatId);
  } finally { db.close(); }
}

test('a chat after a 120-line call still reaches its older lines', { timeout: 120_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-long-call-'));
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close();
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await rpc.call('chats.create', { title: 'Long call test', agentIds: [manager.id] });
  seed(profile, chat.id, manager.id, 120);
  await page.reload(); // no events told the window about the seeded rows: it reads them as after a restart
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);

  const list = page.locator('.message-scroller');
  const older = list.locator('article.message', { hasText: 'older note before the call' });
  await older.waitFor({ timeout: 20_000 });
  // An older page that arrives keeps the place the person looks at (MessageList.tsx), so they scroll on until the top is reached.
  let inView = false;
  for (const end = Date.now() + 10_000; !inView && Date.now() < end; await page.waitForTimeout(inView ? 0 : 200)) {
    await list.evaluate((el) => { el.scrollTop = 0; });
    const [box, line] = [await list.boundingBox(), await older.boundingBox()];
    inView = !!box && !!line && line.y >= box.y - 1 && line.y + line.height <= box.y + box.height + 1;
  }
  assert.ok(inView, 'the older line is in view at the top');
  assert.equal(await list.locator('.call-transcript').count(), 1, 'the call is one item');
  assert.equal(await list.getByText('call line 1', { exact: true }).count(), 0, "the call's lines are no rows of the chat");
  if (process.env.SCREENSHOTS) {
    await mkdir(process.env.SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'call-long-chat.png') });
  }
  assert.deepEqual(errors, [], 'no renderer errors');
});
