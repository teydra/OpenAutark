// End-to-end (Umzug 21.11.2026, the real mesh): two headless runtimes on this machine, linked as the CEO's PCs over
// loopback (test profiles: no meeting server, no LAN listener), demo engine. What the unit tests could only fake with
// sync-net.ts, here over the real RpcPeer. An agent lives on one PC at a time; its chats, tasks and memory are on both,
// its runs and sessions only where they ran (devices/sync/tables.ts):
// 0. Homes – each agent makes itself at home on both PCs with one call (agents.update {homes}, PC numbers); the row travels.
// 1. What travels – Mara works on A: her chat (ids, authors, texts), her note and her task are on B, none of her runs is.
//    1b. The model of her next turn: B asks A, which knows the session she is on.
// 2. Move – agents.update {patch: {deviceId: B}} on A (the app's "Works on"): B stores its own id as none; the next message
//    runs her turn on B only, and only after A answered the hand-over (its leave logged done). That turn reads the move
//    line, and what the line promises is there: her chat, her task and her note, read with her own tools.
// 3. No takeover (17.12.2026, owner) – A's process gone, a message to Ida on B: after WAIT_MS and more B still names A as
//    her PC and ran nothing for her; Mara cannot be sent to A (refused, nothing changed). Then agents.update {deviceId: B}
//    on B moves Ida by command: B runs her turn, which reads that A cannot be reached, and A's hand-over stays owed.
//    Part 2: Jonas is in the middle of a turn on A when A goes ([[hang:…]]) – moved by command too.
// 4. Both went on apart – B gone, A back alone (it still holds the old agents rows) and runs a turn of Ida's; then B back:
//    the move given on B holds on both PCs, A leaves her and answers the owed hand-over, her chat holds the lines of both
//    sides on both PCs, each once, and a message written on A runs her turn on B, which can read what she did on A.
// The databases are read read-only (node:sqlite, <data>/workforce.db) where no RPC shows the rows. Both profiles live
// in one temp folder that is removed at the end, also on failure.
// Run: npm run build && node --test test/e2e/runtime-move.test.mjs   (a few minutes: one wait of 1.5 minutes)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startRuntime, connectYes } from './lib/runtime-client.mjs';

const A_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2,127.0.0.3' };
const B_ENV = { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.3,127.0.0.2' };
/** The old takeover's wait (removed 18.12.2026): a minute, the test waits longer. */
const WAIT_MS = 60_000;

async function until(read, ok, what, timeoutMs = 30_000, stepMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let value;
  for (;;) {
    try { value = await read(); } catch (error) { value = { error: String(error?.message ?? error) }; }
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)?.slice(0, 1200)}`);
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/** Read-only query of a running runtime's database. */
function query(dataDir, sql, ...args) {
  const db = new DatabaseSync(path.join(dataDir, 'workforce.db'), { readOnly: true });
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
}

/** The agent's runs in that PC's database (runs do not travel, so it ran them itself). */
const runsIn = (dataDir, agentId) => query(dataDir, 'SELECT id, status, started_at FROM runs WHERE agent_id = ? ORDER BY started_at', agentId);
const newRuns = (dataDir, agentId, before) => runsIn(dataDir, agentId).filter((run) => !before.some((old) => old.id === run.id));
/** The PC whose hand-over of the agent that PC still waits for (agents/move.ts), or undefined. */
const owedBy = (dataDir, agentId) => query(dataDir, `SELECT value FROM kv WHERE ns = 'move.handover' AND key = ?`, agentId).map((row) => JSON.parse(row.value))[0];
/** The runtime's log lines (<data>/logs/runtime.log, JSON lines) with message `msg` whose data names `agentId`. */
function logLines(dataDir, msg, agentId) {
  let text = '';
  try { text = readFileSync(path.join(dataDir, 'logs', 'runtime.log'), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap((line) => { try { const entry = JSON.parse(line); return entry.msg === msg && entry.data?.agentId === agentId ? [entry] : []; } catch { return []; } });
}

/** The line of an echoed turn input that matches `pattern` (the move line the turn read). */
const lineWith = (body, pattern) => body.split('\n').find((line) => pattern.test(line))?.trim().slice(0, 300);

const agentOn = async (runtime, agentId) => (await runtime.client.call('agents.list')).find((agent) => agent.id === agentId);
/** The PC the agent runs on as `runtime` sees it (no deviceId = that PC itself). */
const writerOn = async (runtime, selfId, agentId) => (await agentOn(runtime, agentId))?.deviceId ?? selfId;
const status = (runtime, deviceId) => runtime.client.call('devices.list').then((list) => list.find((device) => device.id === deviceId)?.status);
const send = (runtime, chatId, body) => runtime.client.call('messages.send', { conversationId: chatId, body });
/** The chat as `runtime` lists it, in the order of the ids: each PC numbers its lines itself. */
const chatOn = async (runtime, chatId) => (await runtime.client.call('messages.list', { conversationId: chatId, limit: 200 }))
  .map(({ id, authorId, kind, state, body }) => ({ id, authorId, kind, state, body })).sort((x, y) => (x.id < y.id ? -1 : 1));
const repliesOn = (runtime, chatId, agentId, token) => chatOn(runtime, chatId)
  .then((list) => list.filter((message) => message.authorId === agentId && message.state === 'final' && message.kind === 'text' && message.body.includes(token)));
/** The agent's final answer that echoes `token`, as `runtime` lists it. */
const answerOn = (runtime, chatId, agentId, token, timeoutMs = 90_000) => until(() => repliesOn(runtime, chatId, agentId, token), (list) => list.length > 0, `the answer to "${token}"`, timeoutMs).then((list) => list[0]);
/** No turn of the agent running or queued on `runtime`. */
const idle = (runtime, agentId) => until(() => runtime.client.call('agents.runs', { id: agentId, limit: 10 }),
  (runs) => Array.isArray(runs) && !runs.some((run) => run.status === 'running' || run.status === 'queued'), 'the agent idle', 60_000, 100);
/** The chat once both PCs hold the same lines: ids, authors, states and texts. */
const sameChat = (left, right, chatId, what, timeoutMs = 30_000) => until(async () => [await chatOn(left, chatId), await chatOn(right, chatId)],
  ([x, y]) => x?.length > 0 && JSON.stringify(x) === JSON.stringify(y), what, timeoutMs).then(([x]) => x);

test('an agent works on one PC, moves by command and finds its chats, tasks and memory there (two linked runtimes, real mesh)', { timeout: 1_500_000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workforce-move-'));
  const dirA = path.join(root, 'a');
  const dirB = path.join(root, 'b');
  await mkdir(dirA);
  await mkdir(dirB);
  const live = { a: undefined, b: undefined };
  t.after(async () => {
    for (const name of ['a', 'b']) await live[name]?.stop().catch(() => undefined);
    // WORKFORCE_E2E_LOGS=<folder>: both runtimes' log folders are copied there before the profiles go.
    if (process.env.WORKFORCE_E2E_LOGS) {
      for (const [name, dir] of [['a', dirA], ['b', dirB]]) await cp(path.join(dir, 'logs'), path.join(process.env.WORKFORCE_E2E_LOGS, name), { recursive: true }).catch(() => undefined);
    }
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => undefined);
  });
  const startA = async () => (live.a = await startRuntime({ dataDir: dirA, keepData: true, env: A_ENV }));
  const startB = async () => (live.b = await startRuntime({ dataDir: dirB, keepData: true, env: B_ENV }));
  const stop = async (name) => { const runtime = live[name]; live[name] = undefined; await runtime.stop(); };

  await startA();
  await startB();
  const peer = await until(() => live.a.client.call('remote.state').then(() => live.a.client.call('system.info')).then((info) => info.peer), (state) => state?.status === 'open', 'A to accept requests');
  if (!peer.addresses.length) { t.skip('this machine has no address for the peer listener'); return; }
  const aId = (await live.a.client.call('remote.state')).self.deviceId;
  const bId = (await live.b.client.call('remote.state')).self.deviceId;
  await connectYes(live.b.client, (await live.a.client.call('remote.state')).self.myId);
  const incoming = await until(() => live.a.client.call('remote.state').then((state) => state.incoming), (list) => list.length === 1, 'the request on A');
  await live.a.client.call('remote.decide', { id: incoming[0].id, accept: true });
  await until(() => status(live.a, bId), (value) => value === 'online', 'A to list B online');
  await until(() => status(live.b, aId), (value) => value === 'online', 'B to list A online');
  t.diagnostic(`linked: A ${aId}, B ${bId} (B ${bId < aId ? '<' : '>'} A)`);

  const mara = await live.a.client.call('agents.create', { name: 'Mara', role: 'Writer' });
  const ida = await live.a.client.call('agents.create', { name: 'Ida', role: 'Analyst' });
  const chatM = await live.a.client.call('chats.create', { title: 'Move', agentIds: [mara.id] });
  const jonas = await live.a.client.call('agents.create', { name: 'Jonas', role: 'Builder' });
  const chatI = await live.a.client.call('chats.create', { title: 'Apart', agentIds: [ida.id] });
  const chatJ = await live.a.client.call('chats.create', { title: 'Mid-turn', agentIds: [jonas.id] });
  const chats = new Map([[mara.id, chatM.id], [ida.id, chatI.id], [jonas.id, chatJ.id]]);
  for (const agent of [mara, ida, jonas]) await until(() => agentOn(live.b, agent.id), (row) => row?.deviceId === aId, `${agent.name} on B, working on A`);

  // ---- 0. Homes
  await t.test('0 homes: each agent makes itself at home on both PCs with one call; the row travels', async () => {
    const numbers = await until(() => live.a.client.call('devices.list').then((list) => [aId, bId].map((id) => list.find((device) => device.id === id)?.n)), (list) => Array.isArray(list) && list.every(Number.isInteger), 'both PCs\' numbers on A');
    for (const agent of [mara, ida, jonas]) {
      await send(live.a, chats.get(agent.id), `at home for ${agent.name} [[tool:agents.update {"homes":[${numbers.join(',')}]}]]`);
      await answerOn(live.a, chats.get(agent.id), agent.id, `at home for ${agent.name}`);
      await idle(live.a, agent.id);
      const row = await until(() => agentOn(live.b, agent.id), (value) => value?.homes?.length === 2, `${agent.name}'s homes on B`);
      assert.deepEqual(row.homes, [aId, bId], 'the PC it runs on and the one it named, as ids');
      assert.equal(row.deviceId, aId, 'it still runs on A');
    }
  });

  // ---- 1. What travels
  await t.test('1 what travels: Mara\'s chat, note and task are on B, her runs stay on A', async () => {
    await send(live.a, chatM.id, 'keep this, Mara [[tool:memory.write {"title":"Paper size","description":"When I print.","text":"The printer takes A4 only."}]] [[tool:tasks.save {"title":"Order printer paper","at":"in 2d"}]]');
    const kept = await answerOn(live.a, chatM.id, mara.id, 'keep this, Mara');
    const note = /"path":\s*"([^"]+\.md)"/.exec(kept.body)?.[1];
    assert.ok(note, `the note's path in her answer: ${kept.body}`);
    for (const n of [1, 2]) {
      await send(live.a, chatM.id, `on A, turn ${n} for Mara`);
      await answerOn(live.a, chatM.id, mara.id, `on A, turn ${n} for Mara`);
    }
    await idle(live.a, mara.id);
    const started = Date.now();
    const lines = await sameChat(live.a, live.b, chatM.id, 'Mara\'s chat the same on A and B');
    for (const n of [1, 2]) assert.equal(lines.filter((line) => line.authorId === mara.id && line.body.includes(`on A, turn ${n} for Mara`)).length, 1, `one answer to turn ${n}`);
    const onA = readFileSync(path.join(dirA, 'memory', note), 'utf8');
    assert.match(onA, /The printer takes A4 only\./);
    await until(async () => readFileSync(path.join(dirB, 'memory', note), 'utf8'), (text) => text === onA, 'her note on B, byte for byte');
    await until(() => live.b.client.call('tasks.list'), (list) => Array.isArray(list) && list.some((task) => task.title === 'Order printer paper' && task.assigneeId === mara.id), 'her task on B');
    assert.ok(runsIn(dirA, mara.id).length >= 4, 'A ran her turns');
    assert.deepEqual(runsIn(dirB, mara.id), [], 'B holds none of her runs');
    t.diagnostic(`1: ${lines.length} lines, the note and the task on B ${Date.now() - started} ms after the last turn ended`);
  });

  await t.test('1b the model of her next turn: B asks A, which knows the session she is on (2.1.172)', async () => {
    const onA = await live.a.client.call('routing.preview', { agentId: mara.id });
    assert.equal(onA.by, 'previous', `A goes on with her session's model (${onA.reason})`); // B holds no session of hers: worked out there it would be 'rules'
    assert.deepEqual(await live.b.client.call('routing.preview', { agentId: mara.id }), onA);
    t.diagnostic(`1b: B shows ${onA.modelId}, by ${onA.by}, as A does`);
  });

  // ---- 2. Move by RPC (agents.update patch.deviceId – the app's "Works on"; the tool goes through the same org.update)
  await t.test('2 move: after agents.update deviceId = B the next turn runs on B, with her chat, task and note', async () => {
    const runsA = runsIn(dirA, mara.id);
    const started = Date.now();
    await live.a.client.call('agents.update', { id: mara.id, patch: { deviceId: bId } });
    // The message goes at once, while A's leave and B's arrival are still running – the hand-over has to hold it.
    await send(live.a, chatM.id, 'first turn after the move [[tool:chat.read {"query":"turn 1 for"}]] [[tool:tasks.list {"query":"printer paper"}]] [[tool:knowledge.find {"query":"paper size"}]]');
    // Round 3 (MOVE B): a row that names the receiving PC is stored there without a deviceId – "this PC", one spelling.
    await until(() => writerOn(live.b, bId, mara.id), (pc) => pc === bId, 'B to hold Mara\'s row (B\'s own: no deviceId)');
    assert.equal((await agentOn(live.b, mara.id)).deviceId, undefined, 'B stores its own id as none');
    assert.equal((await agentOn(live.a, mara.id)).deviceId, bId, 'A names B');
    t.diagnostic(`2: row on B after ${Date.now() - started} ms`);
    const answer = await answerOn(live.b, chatM.id, mara.id, 'first turn after the move');
    t.diagnostic(`2: answer written on B ${Date.now() - started} ms after the move`);
    await idle(live.b, mara.id);
    const onB = runsIn(dirB, mara.id);
    assert.equal(onB.length, 1, `one run on B (${JSON.stringify(onB)})`);
    assert.deepEqual(newRuns(dirA, mara.id, runsA), [], 'no new run on A');
    // The hand-over: A answers agents.handover once its leave is done (logged "agent moved away"); B's first turn starts
    // after that answer, and B never had to go on without it.
    const left = logLines(dirA, 'agent moved away', mara.id);
    assert.equal(left.length, 1, 'A left Mara once');
    const leftAt = Date.parse(left[0].t);
    assert.ok(Number(onB[0].started_at) >= leftAt, `B's turn started after A's leave was done (${Number(onB[0].started_at) - leftAt} ms after)`);
    assert.equal(logLines(dirB, 'agent moved here', mara.id).length, 1, 'B took Mara in once');
    assert.equal(logLines(dirB, 'hand-over not answered, going on with what is here', mara.id).length, 0, 'A answered the hand-over');
    assert.equal(owedBy(dirB, mara.id), undefined, 'no hand-over is owed');
    t.diagnostic(`2: A's leave done ${leftAt - started} ms after the move, B's turn started ${Number(onB[0].started_at) - leftAt} ms after it`);
    assert.match(answer.body, /I run on .+, moved from .+; my chats, tasks and memory are here\./, 'the turn on B read the move line');
    t.diagnostic(`2: move line read: ${lineWith(answer.body, /moved from/)}`);
    // What the line promises, read with her own tools on B (the words asked for differ from the words expected).
    assert.match(answer.body, /on A, turn 1 for Mara/, 'her chat from A');
    assert.match(answer.body, /Order printer paper/, 'her task');
    assert.match(answer.body, /Paper size/, 'her note');
    await sameChat(live.a, live.b, chatM.id, 'Mara\'s chat the same on A and B after the move');
  });

  // ---- 3. No takeover
  let idaOnB; // Ida's chat on B when B went away
  let offlineAt;
  await t.test('3 no takeover: A gone, a message on B – B does not take Ida; a move by command does', async () => {
    for (const n of [1, 2]) {
      await send(live.a, chatI.id, `before the cut ${n} for Ida`);
      await answerOn(live.a, chatI.id, ida.id, `before the cut ${n} for Ida`);
      await idle(live.a, ida.id);
    }
    await sameChat(live.a, live.b, chatI.id, 'Ida\'s chat the same on A and B before the cut');
    // Part 2: Jonas starts a turn on A that does not end.
    await send(live.a, chatJ.id, 'a long job for Jonas [[hang:bash {"command":"render --all"}]]');
    // The turn is inside its command when A goes (journaled, so A's restart verifies it instead of starting it again).
    await until(async () => query(dirA, `SELECT 1 AS hit FROM run_items i JOIN runs r ON r.id = i.run_id WHERE r.agent_id = ? AND i.kind = 'tool_call' AND i.name = 'bash'`, jonas.id), (rows) => rows.length > 0, 'the command of Jonas to start on A', 20_000, 50);
    await until(() => chatOn(live.b, chatJ.id), (list) => Array.isArray(list) && list.some((line) => line.body.includes('a long job for Jonas')), 'the job of Jonas in his chat on B');
    await stop('a');
    await until(() => status(live.b, aId), (value) => value !== 'online', 'B to see A offline');
    offlineAt = Date.now();
    await send(live.b, chatI.id, 'while A is gone [[tool:chat.read {"query":"the cut"}]]');
    await send(live.b, chatJ.id, 'Jonas while A is gone');
    // One of B's agents cannot go to a PC that is away.
    await assert.rejects(live.b.client.call('agents.update', { id: mara.id, patch: { deviceId: aId } }), /cannot be reached right now, so it cannot move there – nothing changed\./);
    assert.equal(await writerOn(live.b, bId, mara.id), bId, 'Mara stays on B');
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS + 30_000));
    for (const agent of [ida, jonas]) {
      assert.equal(await writerOn(live.b, bId, agent.id), aId, `B still names A as ${agent.name}'s PC`);
      assert.deepEqual(runsIn(dirB, agent.id), [], `B ran nothing for ${agent.name}`);
      assert.equal(logLines(dirB, 'agent moved here', agent.id).length, 0, `nobody took ${agent.name}`);
    }
    await live.b.client.call('agents.update', { id: ida.id, patch: { deviceId: bId } }); // the move by command
    await until(() => writerOn(live.b, bId, ida.id), (pc) => pc === bId, 'B to hold Ida after the move', 30_000, 500);
    const answer = await answerOn(live.b, chatI.id, ida.id, 'while A is gone');
    t.diagnostic(`3: answer ${Date.now() - offlineAt} ms after A went offline`);
    await idle(live.b, ida.id);
    assert.match(answer.body, /cannot be reached now – what I did there arrives once it is back/, 'the turn read the move line');
    t.diagnostic(`3: move line read: ${lineWith(answer.body, /cannot be reached now/)}`);
    assert.match(answer.body, /before the cut 1 for Ida/, 'what she did on A before the cut is in her chat on B');
    assert.equal(runsIn(dirB, ida.id).length, 1, 'one run on B');
    assert.equal(owedBy(dirB, ida.id), aId, 'A owes her hand-over');
    assert.deepEqual([...(await agentOn(live.b, ida.id)).homes].sort(), [aId, bId].sort(), 'her homes stay the same');

    // Part 2: the link broke in the middle of Jonas's turn – nobody took him; moved by command, his turn runs on B. It may
    // read the job A was in the middle of as new input and hang in its [[hang:…]] again (a real agent takes the job up
    // again), so the test looks for his turn on B, not for an answer.
    await live.b.client.call('agents.update', { id: jonas.id, patch: { deviceId: bId } });
    await until(() => writerOn(live.b, bId, jonas.id), (pc) => pc === bId, 'B to hold Jonas after the move', 30_000, 500);
    await until(async () => runsIn(dirB, jonas.id), (runs) => runs.length > 0, 'a turn of Jonas on B', 60_000, 1_000);
    t.diagnostic(`3: B runs Jonas's turn after the move (${Date.now() - offlineAt} ms after A went offline)`);
    idaOnB = await chatOn(live.b, chatI.id);
  });

  // ---- 4. Both went on apart
  await t.test('4 apart and back: the move given on B holds, the chat has the lines of both sides on both PCs', async () => {
    assert.ok(idaOnB, 'scenario 3 left Ida on B');
    await stop('b');
    await startA();
    assert.notEqual(await status(live.a, bId), 'online', 'B is down');
    assert.equal(await writerOn(live.a, aId, ida.id), aId, 'A still holds the row that names A');
    await send(live.a, chatI.id, 'A alone again');
    await answerOn(live.a, chatI.id, ida.id, 'A alone again');
    await idle(live.a, ida.id);
    const idaOnA = await chatOn(live.a, chatI.id);
    const idsOnB = new Set(idaOnB.map((line) => line.id));
    const idsOnA = new Set(idaOnA.map((line) => line.id));
    const onlyA = idaOnA.filter((line) => !idsOnB.has(line.id));
    const onlyB = idaOnB.filter((line) => !idsOnA.has(line.id));
    assert.ok(onlyA.length >= 2 && onlyB.length >= 2, `a message and an answer on each side while apart (A ${onlyA.length}, B ${onlyB.length})`);

    const started = Date.now();
    await startB();
    await until(() => status(live.a, bId), (value) => value === 'online', 'A to list B online again', 120_000, 500);
    await until(() => status(live.b, aId), (value) => value === 'online', 'B to list A online again', 60_000, 500);
    t.diagnostic(`4: linked again ${Date.now() - started} ms after B's start`);
    // The agents row is a unit of the sync: the later change – the move given on B – wins on both PCs.
    for (const agent of [ida, jonas]) {
      await until(async () => [await writerOn(live.a, aId, agent.id), await writerOn(live.b, bId, agent.id)], ([x, y]) => x === bId && y === bId, `${agent.name} on B, as both PCs see it`, 60_000, 500);
      await until(async () => logLines(dirA, 'agent moved away', agent.id), (list) => list.length === 1, `A to leave ${agent.name}`, 60_000, 500);
      await until(async () => [owedBy(dirB, agent.id)], ([pc]) => pc === undefined, `A's hand-over of ${agent.name}`, 90_000, 500);
      await idle(live.a, agent.id);
    }
    t.diagnostic(`4: A left both and handed them over ${Date.now() - started} ms after B's start`);
    const lines = await sameChat(live.a, live.b, chatI.id, 'Ida\'s chat the same on both PCs again', 120_000);
    const ids = lines.map((line) => line.id);
    assert.equal(new Set(ids).size, ids.length, 'no line twice');
    for (const [name, rows] of [['A', onlyA], ['B', onlyB]]) {
      for (const row of rows) assert.deepEqual(lines.find((line) => line.id === row.id), row, `a line written on ${name} while apart is there as it was`);
    }
    t.diagnostic(`4: ${lines.length} lines on both PCs, ${onlyA.length} of them from A and ${onlyB.length} from B while apart`);

    // Written on A, where the person sits; she runs on B and can read what she did on A meanwhile.
    await idle(live.b, ida.id);
    const [runsA, runsB] = [runsIn(dirA, ida.id), runsIn(dirB, ida.id)];
    await send(live.a, chatI.id, 'together from here [[tool:chat.read {"query":"alone again"}]]');
    const answer = await answerOn(live.a, chatI.id, ida.id, 'together from here');
    await idle(live.b, ida.id);
    assert.match(answer.body, /A alone again/, 'she reads what she did on A while B was gone');
    assert.equal(newRuns(dirB, ida.id, runsB).length, 1, 'one run on B');
    assert.deepEqual(newRuns(dirA, ida.id, runsA), [], 'no run on A');

    // Part 2: the line written to Jonas on B is in his chat on A.
    await until(() => chatOn(live.a, chatJ.id), (list) => Array.isArray(list) && list.some((line) => line.body === 'Jonas while A is gone'), 'the line written on B in Jonas’s chat on A');
  });
});
