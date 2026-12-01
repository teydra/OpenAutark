// End-to-end (C7): the wf terminal client (built app/wf.mjs) against the real headless runtime with
// the deterministic fake engine, as separate processes like a shell would run them.
// Covers: discovery through --data and through the default per-OS app data dir (APPDATA /
// XDG_CONFIG_HOME / HOME pointed at a temp dir), chats, send then read seeing the fake answer,
// send --wait, call chats.list --json (parseable), call no.such (exit 2, short message), a missing
// chat (4), todos/tasks/agents, watch and events streams ending by --count, an empty data dir
// (exit 5) – and that the owner token never appears in stdout or stderr. wf sender (01.12.2026): a spawned wf (no terminal)
// sends as the person only with --as-me; an automatic sender posts as its own member, only into its chat, until revoked.
// Run: npm run build && node --test test/e2e/wf-cli.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MESSAGE_EVENTS, startRuntime } from './lib/runtime-client.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WF = path.join(root, 'app', 'wf.mjs');
const PRODUCT = 'Autark';

/** Where Electron keeps userData for a home/app-data base on this OS, and the env that points there. */
function defaultLayout(base) {
  if (process.platform === 'win32') return { dataDir: path.join(base, PRODUCT), env: { APPDATA: base } };
  if (process.platform === 'darwin') return { dataDir: path.join(base, 'Library', 'Application Support', PRODUCT), env: { HOME: base } };
  return { dataDir: path.join(base, PRODUCT), env: { XDG_CONFIG_HOME: base } };
}

const outputs = [];

/** Runs `node app/wf.mjs …`; `onStderr` sees stderr as it arrives (stream commands). */
function wf(args, { data, env = {}, stdin, onStderr, timeoutMs = 60_000 } = {}) {
  const argv = data === null ? args : ['--data', data, ...args];
  const child = spawn(process.execPath, [WF, ...argv], { cwd: root, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; onStderr?.(stderr); });
  child.stdin.end(stdin ?? '');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(`wf ${args.join(' ')} did not finish\n${stdout}\n${stderr}`)); }, timeoutMs);
    child.once('exit', (code) => {
      clearTimeout(timer);
      outputs.push(stdout, stderr);
      resolve({ code, stdout, stderr });
    });
  });
}

const waitForText = (predicate) => {
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  return { ready, onStderr: (text) => { if (predicate(text)) release(); } };
};

test('wf terminal client against the headless runtime (fake engine)', { timeout: 300_000 }, async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'workforce-wf-'));
  const layout = defaultLayout(base);
  const runtime = await startRuntime({ dataDir: layout.dataDir });
  t.after(async () => {
    await runtime.stop();
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const { client, dataDir, token } = runtime;
  await client.call('events.subscribe', { topics: ['chats', 'tasks'] });
  const [manager] = (await client.call('agents.list')).filter((agent) => agent.template === 'manager' || agent.name === 'Manager');
  assert.ok(manager, 'the first run seeds the manager');
  const managerChat = (await client.call('chats.list')).find((chat) => chat.members.some((member) => member.memberId === manager.id));
  assert.ok(managerChat, 'and its first chat');
  await client.call('events.subscribe', { topics: [`chat:${managerChat.id}`] });

  await t.test('chats via --data and via the default app data dir', async () => {
    const viaData = await wf(['chats'], { data: dataDir });
    assert.equal(viaData.code, 0, viaData.stderr);
    assert.ok(viaData.stdout.includes(managerChat.id), viaData.stdout);
    const viaDefault = await wf(['chats', '--json'], { data: null, env: layout.env });
    assert.equal(viaDefault.code, 0, viaDefault.stderr);
    assert.ok(JSON.parse(viaDefault.stdout).some((chat) => chat.id === managerChat.id), 'the default dir is the Electron userData dir');
  });

  await t.test('send, then read sees the fake answer', async () => {
    const reply = client.waitFor(MESSAGE_EVENTS, (message) => message.conversationId === managerChat.id && message.authorId === manager.id && message.state === 'final' && /From the terminal/.test(message.body), 90_000);
    // wf sender (01.12.2026): a spawned wf has no terminal – like a scheduled script it posts as the person only with --as-me.
    const script = await wf(['send', managerChat.id, 'From a script'], { data: dataDir });
    assert.equal(script.code, 3, script.stderr);
    assert.match(script.stderr, /would post as the person/);
    const sent = await wf(['send', managerChat.id, 'From the terminal', '@Manager', '--as-me'], { data: dataDir });
    assert.equal(sent.code, 0, sent.stderr);
    assert.match(sent.stdout, /^Sent to .+ \(#\d+, msg_[0-9a-z]+\)\.\n$/); // the line's seq, then its id (wf-cli/commands.ts send)
    await reply;
    const read = await wf(['read', managerChat.id, '--limit', '10'], { data: dataDir });
    assert.equal(read.code, 0, read.stderr);
    assert.match(read.stdout, /You: From the terminal @Manager/);
    assert.match(read.stdout, /Manager: Echo: [\s\S]*From the terminal/, 'the fake answer echoes the message');
    const json = await wf(['read', managerChat.id, '--json'], { data: dataDir });
    assert.ok(JSON.parse(json.stdout).some((message) => message.authorId === manager.id && /From the terminal/.test(message.body)));
  });

  await t.test('send --wait prints the agent reply', async () => {
    const waited = await wf(['send', managerChat.id, 'Wait for me', '--wait', '--json', '--timeout', '120', '--as-me'], { data: dataDir, timeoutMs: 150_000 });
    assert.equal(waited.code, 0, waited.stderr);
    const { message, reply } = JSON.parse(waited.stdout);
    assert.equal(message.body, 'Wait for me');
    assert.equal(reply.authorId, manager.id);
    assert.ok(reply.seq > message.seq);
    assert.match(reply.body, /Wait for me/);
  });

  await t.test('call: --json parses, an unknown method exits 2 with a short message, a missing chat exits 4', async () => {
    const listed = await wf(['call', 'chats.list', '--json'], { data: dataDir });
    assert.equal(listed.code, 0, listed.stderr);
    assert.ok(Array.isArray(JSON.parse(listed.stdout)));
    const unknown = await wf(['call', 'no.such'], { data: dataDir });
    assert.equal(unknown.code, 2);
    assert.equal(unknown.stderr, 'wf: Unknown method: no.such.\n');
    assert.equal(unknown.stdout, '');
    const missing = await wf(['call', 'chats.get', '{"id":"ch_0000000000000000"}'], { data: dataDir });
    assert.equal(missing.code, 4, missing.stderr);
    const missingByName = await wf(['read', 'No chat is called like this'], { data: dataDir });
    assert.equal(missingByName.code, 4);
  });

  await t.test('todos, tasks and agents', async () => {
    const todos = await wf(['todos'], { data: dataDir });
    assert.equal(todos.code, 0, todos.stderr);
    const tasks = await wf(['tasks', '--all', '--json'], { data: dataDir });
    assert.equal(tasks.code, 0, tasks.stderr);
    assert.ok(Array.isArray(JSON.parse(tasks.stdout)));
    const agents = await wf(['agents', '--json'], { data: dataDir });
    assert.ok(JSON.parse(agents.stdout).some((agent) => agent.id === manager.id));
    const human = await wf(['agents'], { data: dataDir });
    assert.match(human.stdout, new RegExp(`^Manager · .+ · ${manager.id}$`, 'm'));
  });

  await t.test('watch prints the next final message; events prints the next task change', async () => {
    // Human mode says on stderr when the subscription is live.
    const watching = waitForText((text) => text.includes('Watching'));
    const watch = wf(['watch', managerChat.id, '--count', '2'], { data: dataDir, onStderr: watching.onStderr, timeoutMs: 120_000 });
    await watching.ready;
    await client.call('messages.send', { conversationId: managerChat.id, body: 'Watched message' });
    const watched = await watch;
    assert.equal(watched.code, 0, watched.stderr);
    assert.match(watched.stdout, /^\d\d:\d\d  You: Watched message$/m, 'the message sent after the watch started');

    // --json keeps stderr empty, so nudge with a message until the stream has printed one line.
    const jsonWatch = wf(['watch', managerChat.id, '--count', '1', '--json', '--timeout', '60'], { data: dataDir });
    let finished = false;
    void jsonWatch.then(() => { finished = true; });
    for (let attempt = 0; attempt < 10 && !finished; attempt++) {
      await client.call('messages.send', { conversationId: managerChat.id, body: `Watched as JSON ${attempt}` });
      await Promise.race([jsonWatch, new Promise((resolve) => setTimeout(resolve, 2_000))]);
    }
    const json = await jsonWatch;
    assert.equal(json.code, 0, json.stderr);
    assert.equal(json.stderr, '');
    assert.equal(JSON.parse(json.stdout.trim()).conversationId, managerChat.id, 'one JSON line per message');

    const listening = waitForText((text) => text.includes('Listening to tasks'));
    const events = wf(['events', 'tasks', '--count', '1'], { data: dataDir, onStderr: listening.onStderr });
    await listening.ready;
    await client.call('tasks.create', { conversationId: managerChat.id, title: 'Task from the e2e test' });
    const done = await events;
    assert.equal(done.code, 0, done.stderr);
    assert.match(done.stdout, /task\.upserted  Task from the e2e test · /);
  });

  await t.test('wf sender (01.12.2026): a script posts as its own automatic member, only into its chat, until revoked', async () => {
    const file = path.join(base, 'senders', 'hostup.json');
    const made = await wf(['sender', 'create', managerChat.id, '--name', 'HostUp alarm', '--out', file], { data: dataDir });
    assert.equal(made.code, 0, made.stderr);
    const { readFile } = await import('node:fs/promises');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.match(saved.memberId, /^ext:api:auto-[0-9a-f]{10}:HostUp-alarm$/);
    assert.ok(!made.stdout.includes(saved.token) && !made.stderr.includes(saved.token), 'the sender token is never printed');
    const sent = await wf(['send', managerChat.id, '--sender', file, '--silent', '-'], { data: dataDir, stdin: 'HostUp: 2 of 3 checks failed' });
    assert.equal(sent.code, 0, sent.stderr);
    assert.match(sent.stdout, /as HostUp-alarm \(automatic\)/);
    const line = (await client.call('messages.list', { conversationId: managerChat.id, limit: 20 })).find((message) => message.body === 'HostUp: 2 of 3 checks failed');
    assert.deepEqual([line?.authorId, line?.authorKind, line?.silent], [saved.memberId, 'external', true], 'never the person');
    const other = await client.call('chats.create', { title: 'Elsewhere', agentIds: [] });
    const elsewhere = await wf(['send', other.id, 'x', '--sender', file], { data: dataDir });
    assert.equal(elsewhere.code, 3, 'another chat is refused');
    const loud = await wf(['send', managerChat.id, 'x', '--sender', file, '--important'], { data: dataDir });
    assert.equal(loud.code, 2, 'important only for a sender made with --important');
    const reading = await wf(['read', managerChat.id, '--sender', file], { data: dataDir });
    assert.equal(reading.code, 2, 'only send takes --sender');
    const revoked = await wf(['sender', 'revoke', file], { data: dataDir });
    assert.equal(revoked.code, 0, revoked.stderr);
    const after = await wf(['send', managerChat.id, 'still there?', '--sender', file], { data: dataDir });
    assert.equal(after.code, 3);
    assert.match(after.stderr, /revoked or removed/);
    for (const text of outputs) assert.ok(!text.includes(saved.token), 'sender token leaked into wf output');
  });

  await t.test('an empty data dir: no runtime, exit 5', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'workforce-wf-empty-'));
    try {
      const result = await wf(['chats'], { data: empty });
      assert.equal(result.code, 5);
      assert.match(result.stderr, /runtime\.json does not exist/);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  await t.test('the owner token never appears in any output', () => {
    assert.ok(token.length >= 32);
    for (const text of outputs) assert.ok(!text.includes(token), 'token leaked into wf output');
  });
});
