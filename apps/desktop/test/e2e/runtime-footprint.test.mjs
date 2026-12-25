// End-to-end measurement (audit 23.10., 8 GB reference): memory and CPU of the real headless runtime
// (built app/runtime-cli.mjs, deterministic fake engine, real WebSocket RPC, temp profile) after start,
// idle, while agents work and idle again. The load: four agents with a turn each at once (an agent has one main turn at a
// time, whatever chats it is in – agents/dispatcher.ts), then one agent written to in four chats at once, then a task each.
// Reads the runtime's own numbers (system.resources › runtime: rss, heap, CPU time) and prints them as
// diagnostics; CPU shares are CPU-time deltas over wall time (the sampler's reads would reset the
// field cpuPercent). Asserts the budgets the 8 GB laptop needs: idle < 2 % of one core once start-up
// work settled (also after the load), heap below 200 MB and rss below 400 MB / 600 MB under the fake
// load. On Windows rss is the working set, which the OS trims under memory pressure – heap is the
// steadier number. The sampling is the test's own probe.
// Does a turn leave memory behind (6.1.30)? A heap that is higher after the load says nothing by itself: V8 collects late. So the
// runtime is read twice after a forced garbage collection (lib/heap.mjs), with MORE_ROUNDS between the readings, when most caches
// that fill once are full: what is left more, per turn, is kept. Above KEPT_KB the test fails and names what holds it.
// Run: npm run build && node --test test/e2e/runtime-footprint.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { INSPECT, openHeap } from './lib/heap.mjs';
import { whatGrew } from './lib/heap-compare.mjs';
import { MESSAGE_EVENTS, startRuntime } from './lib/runtime-client.mjs';

const CHATS = 4; // one agent each: turns at once
const ROUNDS = 3;
const SETTLE_MS = 15_000; // start-up / after-turn background work (indexing, memory scans) ends
const IDLE_WINDOW_MS = 20_000;
const WARM_ROUNDS = 50; // most caches that fill once are full after them (all of them after some 250)
const MORE_ROUNDS = 100; // the turns that are measured
const KEPT_KB = 20; // heap a turn may leave behind; measured 25.12.2026: 8 KB (0 from turn 1,000 on), 114 KB with a list that kept each turn's input

const usage = async (client) => (await client.call('system.resources')).runtime;
const fmt = (u) => `rss ${u.rssMb.toFixed(0)} MB, heap ${u.heapUsedMb.toFixed(0)} MB`;
/** CPU share of one core between two readings, in percent. */
const cpu = (from, to) => ((to.cpuMs - from.cpuMs) / Math.max(1, to.uptimeMs - from.uptimeMs)) * 100;
/** CPU share over an idle window that starts after SETTLE_MS. */
async function idleWindow(client) {
  await sleep(SETTLE_MS);
  const from = await usage(client);
  await sleep(IDLE_WINDOW_MS);
  const to = await usage(client);
  return { usage: to, cpu: cpu(from, to) };
}

test('runtime footprint: start, idle, fake-engine load, idle again', { timeout: 400_000 }, async (t) => {
  const runtime = await startRuntime({ nodeArgs: INSPECT });
  t.after(() => runtime.stop());
  const heap = await openHeap(runtime);
  t.after(() => heap.close());
  const { client } = runtime;
  await client.call('events.subscribe', { topics: ['chats', 'tasks', 'org'] });
  const started = await usage(client);
  t.diagnostic(`after start: ${fmt(started)}, uptime ${(started.uptimeMs / 1000).toFixed(1)} s`);

  const quiet = await idleWindow(client);
  const idle = quiet.usage;
  t.diagnostic(`idle ${IDLE_WINDOW_MS / 1000} s (after ${SETTLE_MS / 1000} s): ${fmt(idle)}, cpu ${quiet.cpu.toFixed(2)} %`);

  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  const chatWith = async (title, agent) => {
    const chat = await client.call('chats.create', { title, agentIds: [agent.id] });
    await client.call('events.subscribe', { topics: [`chat:${chat.id}`] });
    return { ...chat, agent };
  };
  const chats = [];
  const shared = []; // four chats of the one manager
  for (let i = 0; i < CHATS; i++) {
    chats.push(await chatWith(`Load ${i + 1}`, await client.call('agents.create', { name: `Load agent ${i + 1}`, managerId: manager.id })));
    shared.push(await chatWith(`Shared ${i + 1}`, manager));
  }
  /** Sends `body` into `chat`; resolves once its agent said it back, in one of the chats `where`. */
  const said = async (chat, body, where) => {
    await client.call('messages.send', { conversationId: chat.id, body });
    await client.waitFor(MESSAGE_EVENTS, (m) => where.some((one) => one.id === m.conversationId) && m.authorId === chat.agent.id && m.state === 'final' && m.body.includes(body), 90_000);
  };
  let peak = 0;
  let peakHeap = 0;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) { const u = await usage(client).catch(() => undefined); if (u) { peak = Math.max(peak, u.rssMb); peakHeap = Math.max(peakHeap, u.heapUsedMb); } await sleep(250); }
  })();
  t.after(() => { sampling = false; }); // a failure below must not leave the sampler running: it kept the file's process alive
  const loadStart = Date.now();
  const loadFrom = await usage(client);
  for (let round = 0; round < ROUNDS; round++) {
    await Promise.all(chats.map((chat, i) => said(chat, `Round ${round + 1} in chat ${i + 1}: please answer briefly`, [chat])));
  }
  // One agent, four chats at once: a turn takes the lines of every chat and the fake answers in the newest one's chat, so
  // each line has to come back, in whichever of the four – none may get lost.
  await Promise.all(shared.map((chat, i) => said(chat, `Shared line ${i + 1}: please answer briefly`, shared)));
  await Promise.all(chats.map((chat) => client.call('tasks.create', { conversationId: chat.id, title: `Load task ${chat.title}`, to: chat.agent.id })));
  await sleep(3000);
  const load = await usage(client);
  sampling = false;
  await sampler;
  const turns = CHATS * ROUNDS;
  t.diagnostic(`load (${turns} turns of ${CHATS} agents, ${CHATS} chats of one agent, ${CHATS} tasks, ${((Date.now() - loadStart) / 1000).toFixed(1)} s): ${fmt(load)}, cpu ${cpu(loadFrom, load).toFixed(1)} %, peak rss ${peak.toFixed(0)} MB, peak heap ${peakHeap.toFixed(0)} MB`);

  // What a turn leaves behind.
  const rounds = async (count, words) => {
    for (let round = 0; round < count; round++) {
      client.events.length = 0; // the test's own list, searched for every answer
      await Promise.all(chats.map((chat, i) => said(chat, `${words} ${round + 1} in chat ${i + 1}: please answer briefly`, [chat])));
    }
    await sleep(5000);
  };
  await rounds(WARM_ROUNDS, 'Warm');
  const warm = await heap.kept();
  await rounds(MORE_ROUNDS, 'More');
  const more = await heap.kept();
  const keptKb = ((more.heapUsedMb - warm.heapUsedMb) * 1024) / (MORE_ROUNDS * CHATS);
  t.diagnostic(`after a garbage collection: heap ${warm.heapUsedMb.toFixed(1)} MB, ${MORE_ROUNDS * CHATS} turns later ${more.heapUsedMb.toFixed(1)} MB: ${keptKb.toFixed(1)} KB kept per turn (rss ${warm.rssMb.toFixed(0)}, then ${more.rssMb.toFixed(0)} MB)`);
  if (keptKb >= KEPT_KB) {
    const files = ['first', 'second'].map((name) => path.join(runtime.dataDir, `${name}.heapsnapshot`)); // they go with the profile
    await heap.snapshot(files[0]);
    await rounds(MORE_ROUNDS, 'Again');
    await heap.snapshot(files[1]);
    t.diagnostic(whatGrew(files[0], files[1], MORE_ROUNDS * CHATS));
  }

  const calm = await idleWindow(client);
  const after = calm.usage;
  t.diagnostic(`idle again: ${fmt(after)}, cpu ${calm.cpu.toFixed(2)} %`);

  assert.ok(quiet.cpu < 2, `idle CPU ${quiet.cpu.toFixed(2)} % < 2 %`);
  assert.ok(calm.cpu < 2, `idle CPU after the load ${calm.cpu.toFixed(2)} % < 2 %`);
  assert.ok(started.rssMb < 400 && idle.rssMb < 400 && idle.heapUsedMb < 200, 'rss below 400 MB and heap below 200 MB at start and idle');
  assert.ok(peak < 600 && peakHeap < 200, `under the fake load rss ${peak} MB < 600 MB, heap ${peakHeap} MB < 200 MB`);
  assert.ok(keptKb < KEPT_KB, `a turn leaves ${keptKb.toFixed(1)} KB of heap behind, more than ${KEPT_KB} KB: see above what holds it`);
});
