// Mcp.cutWaits (DESIGN calls §5.3, a call's "now"): aborts only the run's in-flight calls of tools that only wait
// (ToolDef.waits – browser.wait, computer.wait, also behind tools.call); a tool with outside effects runs on, another run's
// wait runs on. And the stop's lease pattern: a released lease refuses every later call of that run (401).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mcp } from '../../../src/runtime/mcp/hub.ts';
import { MemoryLogger } from '../fakes.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const AGENT = { id: 'ag_tom', name: 'Tom', mode: 'general' } as Agent;
const WAITS = new Set(['browser.snapshot', 'browser.wait', 'computer.wait']);
const OFFER = ['browser.snapshot', 'browser.wait', 'computer.wait', 'shell.exec', 'files.write', 'tools.call'];

function setup() {
  const running: Array<{ name: string; runId: string; signal: AbortSignal; letGo?: AbortSignal }> = [];
  const services = {
    log: new MemoryLogger(),
    host: { app: { version: '9.9.9' } },
    modes: { get: (key: string) => ({ key, name: key, description: '', skills: [], tools: ['*'], category: 'general', instructions: '' }) },
    tools: {
      specsFor: () => [],
      get: (name: string) => ({ name, description: name, inputSchema: { type: 'object' }, ...(WAITS.has(name) ? { waits: true } : {}) }),
      call: (name: string, _args: unknown, ctx: Omit<ToolContext, 'services'>) => new Promise<ToolOutput>((resolve) => {
        running.push({ name, runId: ctx.runId!, signal: ctx.signal, letGo: ctx.letGo });
        const done = () => resolve({ content: [{ type: 'text', text: ctx.signal.aborted ? `${name}: stopped` : `${name}: done` }] });
        ctx.signal.addEventListener('abort', done, { once: true });
        setTimeout(done, 300);
      }),
    },
  } as unknown as RuntimeServices;
  const hub = new Mcp({ services: () => services, baseUrl: () => 'http://127.0.0.1:4000/' });
  return { hub, running };
}

const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const text = (reply: { body?: unknown }) => (reply.body as { result?: { content: Array<{ text: string }> } }).result?.content[0]?.text;

test('cutWaits aborts only waits tools of that run – also one behind tools.call; shell.exec and the other run go on', async () => {
  const { hub, running } = setup();
  const one = hub.lease({ agent: AGENT, runId: 'run_1', mode: 'general' }, OFFER);
  const two = hub.lease({ agent: AGENT, runId: 'run_2', mode: 'general' }, OFFER);
  const replies = [
    hub.handle(one.token, call(1, 'browser__wait', { text: 'Done' })),
    hub.handle(one.token, call(2, 'shell__exec', { command: 'npm test' })),
    hub.handle(one.token, call(3, 'tools__call', { name: 'computer.wait', args: { text: 'Saved' } })),
    hub.handle(two.token, call(4, 'browser__wait', { text: 'Done' })),
  ];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(running.length, 4);
  const started = performance.now();
  assert.equal(hub.cutWaits('run_1'), 2);
  const [wait, shell, inner, other] = await Promise.all(replies);
  assert.equal(text(wait), 'browser.wait: stopped', 'the wait returns its normal result');
  assert.equal(text(inner), 'tools.call: stopped', 'the wait behind tools.call too');
  assert.equal(text(shell), 'shell.exec: done', 'outside effects run on');
  assert.equal(text(other), 'browser.wait: done', "another run's wait runs on");
  assert.ok(performance.now() - started >= 250, 'the others ran to their end');
  assert.equal(hub.cutWaits('run_1'), 0, 'nothing left to cut');
  assert.equal(hub.cutWaits('run_none'), 0);
});

test('letGo: what only waits ends, a command is told to go on by itself and is not stopped; another run hears nothing', async () => {
  const { hub, running } = setup();
  const one = hub.lease({ agent: AGENT, runId: 'run_1', mode: 'general' }, OFFER);
  const two = hub.lease({ agent: AGENT, runId: 'run_2', mode: 'general' }, OFFER);
  const replies = [
    hub.handle(one.token, call(1, 'browser__wait', { text: 'Done' })),
    hub.handle(one.token, call(2, 'shell__exec', { command: 'npm test' })),
    hub.handle(two.token, call(3, 'shell__exec', { command: 'npm test' })),
  ];
  await new Promise((resolve) => setImmediate(resolve));
  hub.letGo('run_1');
  assert.deepEqual(running.map((each) => [each.name, each.signal.aborted, each.letGo?.aborted]),
    [['browser.wait', true, true], ['shell.exec', false, true], ['shell.exec', false, false]]);
  await Promise.all(replies);
});

test("a stopped run's lease refuses its later tool calls (401) and aborts what is in flight", async () => {
  const { hub, running } = setup();
  const lease = hub.lease({ agent: AGENT, runId: 'run_1', mode: 'general' }, OFFER);
  const pending = hub.handle(lease.token, call(1, 'shell__exec', { command: 'sleep 60' }));
  await new Promise((resolve) => setImmediate(resolve));
  lease.release(); // turn-attempt does this when the turn's signal aborts (messages.stop → stopInChat → interrupt)
  assert.equal(running[0].signal.aborted, true);
  assert.equal(text(await pending), 'shell.exec: stopped');
  const late = await hub.handle(lease.token, call(2, 'files__write', { path: 'x', content: 'y' }));
  assert.equal(late.status, 401);
  assert.equal(running.length, 1, 'the late call never ran');
});
