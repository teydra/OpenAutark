// End-to-end (synced folders): two headless runtimes on this machine, each with a data folder and a real folder of its own,
// linked as one person's PCs. The AI on A sets the folder up with folders.sync (fake engine); then B's app is closed, files
// change on both sides, and B starts again on the same data: what changed on one side is everywhere, what changed on both
// stays as each has it until it is decided – once by the person, once by the AI –, a deletion follows, and after the end
// each side keeps its files and goes its own way. Both sides are compared by the hash of every file.
// The link travels over the peer listeners' LAN/tailnet addresses of this machine (skipped without any).
// Run: npm run build && node --test test/e2e/runtime-folders.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startRuntime, connectYes } from './lib/runtime-client.mjs';

const A_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3' };
const B_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2' };

async function until(read, ok, what, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 1200)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Every file below a folder with its content's hash, without what the sync keeps for itself. */
const tree = (root) => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).filter((rel) => !rel.startsWith('.autark'))
  .sort().map((rel) => [rel, createHash('sha256').update(readFileSync(path.join(root, rel))).digest('hex')]));
const same = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/** One of our tools, called by the Manager of that runtime; its answer. */
async function tool(runtime, chat, name, args) {
  const before = new Set((await runtime.client.call('messages.list', { conversationId: chat.id })).map((message) => message.id));
  await runtime.client.call('messages.send', { conversationId: chat.id, body: `Do it [[tool:${name} ${JSON.stringify(args)}]]` });
  const [answer] = await until(() => runtime.client.call('messages.list', { conversationId: chat.id })
    .then((list) => list.filter((message) => !before.has(message.id) && message.state === 'final' && message.body.includes(`${name} → `))), (list) => list.length > 0, `${name} to answer`, 90_000);
  return answer.body;
}

test('two runtimes keep a folder the same, also after both sides changed while one was closed', { timeout: 600_000 }, async (t) => {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'workforce-e2e-folders-')));
  const [aRoot, bRoot, aData, bData] = ['notes-a', 'notes-b', 'data-a', 'data-b'].map((name) => path.join(dir, name));
  for (const one of [aRoot, bRoot, aData, bData]) mkdirSync(one);
  const put = (root, rel, data) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), data); };
  const running = new Set();
  const start = async (dataDir, env) => { const runtime = await startRuntime({ dataDir, keepData: true, env }); running.add(runtime); return runtime; };
  t.after(async () => { for (const runtime of running) await runtime.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

  const a = await start(aData, A_ENV);
  let b = await start(bData, B_ENV);
  const peer = await until(() => a.client.call('remote.state').then(() => a.client.call('system.info')).then((info) => info.peer), (state) => state?.status === 'open', 'A to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no LAN or tailnet address for the peer listener'); return; }
  const aId = (await a.client.call('remote.state')).self.deviceId;
  const bId = (await b.client.call('remote.state')).self.deviceId;
  await connectYes(b.client, (await a.client.call('remote.state')).self.myId);
  const incoming = await until(() => a.client.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request on A');
  await a.client.call('remote.decide', { id: incoming[0].id, accept: true });
  const online = (runtime, id, what) => until(() => runtime.client.call('devices.list').then((list) => list.find((device) => device.id === id)), (device) => device?.status === 'online' && device.n !== undefined, what, 90_000);
  const bThere = await online(a, bId, 'A to list B online');
  await online(b, aId, 'B to list A online');
  const aNumber = (await a.client.call('devices.list')).find((device) => device.id === aId).n;

  // Both folders hold files already: they are joined.
  put(aRoot, 'plan.md', 'the plan');
  put(aRoot, 'gone.md', 'not for long');
  put(aRoot, 'sub/big.bin', randomBytes(5 * 1024 * 1024 + 17));
  put(bRoot, 'from b.md', 'was on B before');
  const manager = (await a.client.call('agents.list')).find((agent) => !agent.archivedAt && (agent.template === 'manager' || agent.role === 'Personal manager'));
  const chat = await a.client.call('chats.create', { title: 'Folders', agentIds: [manager.id] });
  let started = Date.now();
  t.diagnostic((await tool(a, chat, 'folders.sync', { name: 'Notes', places: [{ device: aNumber, path: aRoot }, { device: bThere.n, path: bRoot }] })).slice(0, 600));
  await until(() => [tree(aRoot), tree(bRoot)], ([one, other]) => Object.keys(one).length === 4 && same(one, other), 'both folders to be the same');
  t.diagnostic(`joined: ${Date.now() - started} ms`);
  const inStep = (runtime) => until(() => runtime.client.call('folders.list'), ([view]) => view?.members.length === 2 && view.members.every((member) => member.online && !member.hold && !member.waiting), 'the folder to be in step');
  const [{ id: folder }] = await inStep(a);
  await inStep(b);

  // B's app is closed; both sides go on.
  await b.stop();
  running.delete(b);
  put(aRoot, 'plan.md', 'the plan as A has it');
  put(bRoot, 'plan.md', 'the plan as B wants it');
  put(aRoot, 'list.md', 'milk');
  put(bRoot, 'list.md', 'bread');
  put(aRoot, 'only a.md', 'new on A');
  put(bRoot, 'sub/only b.md', 'new on B');
  put(bRoot, 'from b.md', 'changed on B alone');
  rmSync(path.join(aRoot, 'gone.md'));
  await until(() => a.client.call('folders.list'), ([view]) => view?.members.some((member) => !member.online && member.waiting > 0), 'A to notice its changes and wait for B');

  b = await start(bData, B_ENV);
  started = Date.now();
  await online(b, aId, 'B to reach A again');
  t.diagnostic(`the link is up again: ${Date.now() - started} ms`);
  for (const runtime of [a, b]) await until(() => runtime.client.call('folders.list'), ([view]) => view?.conflictCount === 2 && view.members.every((member) => member.online && !member.waiting), 'two conflicts and all else in step', 120_000);
  t.diagnostic(`in step again after the restart: ${Date.now() - started} ms`);
  const apart = (root) => { const all = tree(root); delete all['plan.md']; delete all['list.md']; return all; };
  assert.deepEqual(apart(aRoot), apart(bRoot));
  assert.deepEqual(Object.keys(apart(aRoot)), ['from b.md', 'only a.md', 'sub/big.bin', 'sub/only b.md'], 'new files, the change and the deletion are on both');
  const texts = (rel) => [aRoot, bRoot].map((root) => readFileSync(path.join(root, rel), 'utf8'));
  assert.deepEqual([texts('from b.md'), texts('plan.md'), texts('list.md')], [['changed on B alone', 'changed on B alone'], ['the plan as A has it', 'the plan as B wants it'], ['milk', 'bread']], 'nothing is overwritten');

  // The person decides one on B, the AI the other on A.
  const open = async (runtime, rel) => (await runtime.client.call('folders.list'))[0].conflicts.find((one) => one.path === rel);
  const plan = await open(b, 'plan.md');
  await assert.rejects(b.client.call('folders.settle', { folder, path: 'plan.md', shown: 'as it was', keep: 'both' }), /./, 'a decision on something else than what is there now does not apply');
  await b.client.call('folders.settle', { folder, path: 'plan.md', shown: plan.shown, keep: 'both' });
  const list = await open(a, 'list.md');
  const keepA = list.versions.find((version) => version.size === Buffer.byteLength('milk')).keep;
  t.diagnostic((await tool(a, chat, 'folders.settle', { folder, path: 'list.md', shown: list.shown, keep: keepA })).slice(0, 300));
  await until(() => [tree(aRoot), tree(bRoot)], ([one, other]) => Object.keys(one).length === 7 && same(one, other), 'both decisions on both sides');
  assert.deepEqual(texts('list.md'), ['milk', 'milk']);
  const plans = Object.keys(tree(aRoot)).filter((rel) => rel.startsWith('plan')).map((rel) => readFileSync(path.join(aRoot, rel), 'utf8')).sort();
  assert.deepEqual(plans, ['the plan as A has it', 'the plan as B wants it'], 'both versions are there under two names');
  for (const runtime of [a, b]) assert.equal((await inStep(runtime))[0].conflictCount, 0);

  // The end: the files stay, and each side goes its own way.
  const last = tree(bRoot);
  await b.client.call('folders.end', { folder });
  for (const runtime of [a, b]) await until(() => runtime.client.call('folders.list'), (views) => views.length === 0, 'the folder to be ended on both');
  put(aRoot, 'list.md', 'A alone');
  put(aRoot, 'later.md', 'A alone');
  await new Promise((resolve) => setTimeout(resolve, 6000)); // longer than a change takes to travel
  assert.deepEqual(tree(bRoot), last);
  assert.ok(existsSync(path.join(aRoot, 'later.md')));
});
