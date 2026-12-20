// Upgrade of a representative old profile over the real headless runtime (23.10.2026; the built
// app/runtime-cli.mjs, demo engine, a temp data folder):
//  1. A representative v0.3.18 profile (test/unit/repair/old-profile.ts OLD_SCHEMA: org with a manager and a video specialist,
//     a chat with an attachment, a finished task with its step, a human to-do, a described and
//     tagged image, a disabled CLI account and a local API account, old version 0.3.18) starts on this version: the
//     runtime takes one pre-update copy, migrates, and serves every one of those over RPC as the app reads them;
//     repair.state says the company opened and backups/pre-upgrade holds the copy; the start notice says it was updated. (Quests round
//     20.11.2026: the fixture's old knowledge row is no longer moved into the memory tree – knowledge/memory-migrate.ts
//     went with the bridges, W2AI 7 – so this check no longer reads it.)
//  2. A second start of the same version keeps the data and makes no second copy.
//  3./4. Data saved by a newer app, and data from below the supported floor: the runtime starts with what fits this schema,
//     the old file stays whole in quarantine/<stamp>/, the Manager gets one task, and the next start opens normally (D2).
//  5. A profile at the 0.3.9 schema (below the floor since 5B11) starts, keeps chat history and the person's old security
//     rules, and its file stays whole in quarantine.
// Run: npm run build && node --test test/e2e/runtime-upgrade.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startRuntime } from './lib/runtime-client.mjs';
import { FIXTURE, IMAGE_ID, OLD_SCHEMA, writeOldProfile } from '../unit/repair/old-profile.ts';

/** The schema suffix of every pre-update copy (backups/pre-upgrade/<version>-s<schema>.db). */
function preUpgrade(dataDir) {
  const dir = path.join(dataDir, 'backups', 'pre-upgrade');
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.db')).map((name) => name.slice(name.lastIndexOf('-s'))) : [];
}

function schemaOf(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'workforce.db'), { readOnly: true });
  try { return Number(db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get().value); } finally { db.close(); }
}

test('an old profile upgrades over the real runtime: agents, chat, tasks, to-do, media and accounts survive', { timeout: 180_000 }, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-upgrade-'));
  t.after(() => rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  writeOldProfile(dataDir);

  const first = await startRuntime({ dataDir, keepData: true });
  try {
    const { client } = first;
    const agents = await client.call('agents.list');
    const mira = agents.find((agent) => agent.id === FIXTURE.managerId);
    const vid = agents.find((agent) => agent.id === FIXTURE.videoId);
    assert.equal(mira?.name, 'Mira');
    assert.equal(mira?.mode, 'manager');
    assert.match((await client.call('agents.instructions', { id: FIXTURE.managerId })).text, /Keep the team small\./, 'her own text (SYSTEM.md) survives');
    assert.equal(vid?.managerId, FIXTURE.managerId, 'the org survives');
    assert.equal(vid?.mode, 'video');

    const chat = (await client.call('chats.list')).find((item) => item.id === FIXTURE.chatId);
    assert.equal(chat?.title, 'Product launch');
    const messages = await client.call('messages.list', { conversationId: FIXTURE.chatId });
    assert.deepEqual(messages.filter((message) => message.kind === 'text').map((message) => message.body), ['Please make the launch flyer.', 'Here is the flyer.']);
    assert.equal(messages.find((message) => message.id === 'ms_2')?.attachments[0]?.fileId, IMAGE_ID);

    const tasks = await client.call('tasks.list', { conversationId: FIXTURE.chatId, includeSteps: true, status: ['done', 'open'] });
    const flyer = tasks.find((task) => task.id === FIXTURE.taskId);
    assert.equal(flyer?.status, 'done');
    assert.equal(flyer?.result?.summary, 'Flyer made.');
    const steps = flyer?.steps ?? tasks.filter((task) => task.parentId === FIXTURE.taskId);
    assert.ok(steps.some((step) => step.id === FIXTURE.stepId && step.status === 'done'), 'the done step is kept');
    const todos = await client.call('todos.list');
    assert.ok(todos.some((todo) => todo.id === FIXTURE.todoId && todo.title === 'Sign the print order'), 'the human to-do is still in For you');

    const media = await client.call('media.list', { conversationId: FIXTURE.chatId });
    const flyerFile = media.find((item) => item.fileId === IMAGE_ID);
    assert.equal(flyerFile?.description, 'Launch flyer, final');
    assert.deepEqual(flyerFile?.tags, ['launch', 'flyer']);
    const found = await client.call('media.list', { text: 'flyer' });
    assert.ok(found.some((item) => item.fileId === IMAGE_ID), 'still found by its description');
    const file = await client.call('files.get', { id: IMAGE_ID });
    assert.equal(file?.name, 'flyer.png');

    const accounts = await client.call('accounts.list');
    const codex = accounts.find((account) => account.id === FIXTURE.codexId);
    assert.deepEqual({ provider: codex?.provider, label: codex?.label, plan: codex?.plan, email: codex?.email, enabled: codex?.enabled },
      { provider: 'codex', label: 'Codex · work', plan: 'pro', email: 'person@example.com', enabled: false });
    // Quests round 20.11.2026: the once-move of API connections into settings.json (provider-file.ts moveOld) went with the
    // bridges – data this version opens is past it; an account row of the old data stays as it is.
    const local = accounts.find((account) => account.baseUrl === 'http://127.0.0.1:9/v1');
    assert.equal(local?.label, 'Local model', 'the local API account survives');
    assert.equal(local?.id, FIXTURE.localId, 'under its own id');
    assert.equal((await client.call('repair.state')).active, false);
    assert.deepEqual(preUpgrade(dataDir), [`-s${OLD_SCHEMA}.db`], 'one pre-update copy of the old data');
    const info = await client.call('system.info');
    assert.match(info.notice?.text ?? '', /^Updated to /);
  } finally {
    await first.stop();
  }

  const second = await startRuntime({ dataDir, keepData: true });
  try {
    assert.equal(preUpgrade(dataDir).length, 1, 'a second start makes no second copy');
    assert.ok((await second.client.call('agents.list')).some((agent) => agent.id === FIXTURE.videoId));
  } finally {
    await second.stop();
  }
});

/** The one quarantine report of `dataDir`, once the Manager has its task (giveQuarantineTasks runs a few seconds after the
 *  start); `task: false` for data without a Manager yet (its task comes once there is one). */
async function quarantineReport(dataDir, { task = true } = {}) {
  const dir = path.join(dataDir, 'quarantine');
  let report;
  for (let i = 0; i < 100; i++) {
    const names = existsSync(dir) ? readdirSync(dir) : [];
    assert.ok(names.length <= 1, 'one report');
    if (names.length === 1 && existsSync(path.join(dir, names[0], 'report.json'))) {
      report = JSON.parse(readFileSync(path.join(dir, names[0], 'report.json'), 'utf8'));
      if (report.taskId || !task) return report;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail(`no quarantine report with a task: ${JSON.stringify(report)}`);
}

function schemaIn(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return Number(db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get().value); } finally { db.close(); }
}

for (const [name, schema, reason] of [['saved by a newer app', 9999, 'schema_newer'], ['from before the first public release (schema 90)', 90, 'schema_older']]) {
  test(`data ${name}: the runtime starts with what fits, keeps the old file whole in quarantine and gives the Manager a task (D2)`, { timeout: 120_000 }, async (t) => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-quarantine-'));
    t.after(() => rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    writeOldProfile(dataDir);
    const db = new DatabaseSync(path.join(dataDir, 'workforce.db'));
    db.prepare(`UPDATE meta SET value = ? WHERE key = 'schema'`).run(String(schema));
    db.close();
    const run = await startRuntime({ dataDir, keepData: true });
    let report;
    try {
      const { client } = run;
      assert.equal((await client.call('repair.state')).active, false, 'no start notice: the company opens');
      if (reason === 'schema_newer') {
        assert.equal((await client.call('agents.list')).find((agent) => agent.id === FIXTURE.managerId)?.name, 'Mira', 'rows that fit came over');
      }
      report = await quarantineReport(dataDir);
      assert.deepEqual([report.reason, report.fromSchema], [reason, schema]);
    } finally { await run.stop(); }
    assert.ok(schemaOf(dataDir) < 9999 && schemaOf(dataDir) > 113, 'the live data is at this version');
    assert.equal(schemaIn(path.join(report.folder, 'workforce.db')), schema, 'the old file kept as it was');
    const again = await startRuntime({ dataDir, keepData: true });
    try { assert.equal((await again.client.call('repair.state')).active, false); } finally { await again.stop(); }
    assert.equal(readdirSync(path.join(dataDir, 'quarantine')).length, 1, 'the next start opens normally: no second report, no loop');
  });
}

test('v0.3.9 data starts on the real runtime with its chat and legacy settings, its file kept in quarantine', { timeout: 120_000 }, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'autark-e2e-direct039-'));
  t.after(() => rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const db = new DatabaseSync(path.join(dataDir, 'workforce.db'));
  try {
    db.exec(readFileSync(new URL('../fixtures/schema-0.3.9.sql', import.meta.url), 'utf8'));
    db.exec(`INSERT INTO conversations (id, title, created_by, created_at, updated_at)
        VALUES ('ch_garden', 'Garden chat', 'human', 1795000000000, 1795000000000);
      INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at)
        VALUES ('msg_garden', 'ch_garden', 1, 'human', 'human', 'Plant the sage.', 1795000000000);`);
  } finally { db.close(); }
  writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
    profile: { name: 'Mira', pcAccess: 'whole', forEveryAgent: 'Ask Mira before moving any plant.' },
  }));
  const run = await startRuntime({ dataDir, keepData: true, firstRun: true });
  try {
    const { client } = run;
    const history = await client.call('messages.list', { conversationId: 'ch_garden' });
    assert.equal(history.find((message) => message.id === 'msg_garden')?.body, 'Plant the sage.');
    assert.equal((await client.call('settings.get')).profile.name, 'Mira');
    assert.match(readFileSync(path.join(dataDir, 'security', 'trust', 'general.md'), 'utf8'), /Ask Mira before moving any plant\./);
    assert.equal((await client.call('repair.state')).active, false);
    assert.deepEqual(preUpgrade(dataDir), [], 'below the floor: carried, not migrated step by step (5B11)');
    assert.equal((await quarantineReport(dataDir, { task: false })).reason, 'schema_older', 'the 0.3.9 file kept whole');
  } finally { await run.stop(); }
});
