// R25 (17.11.2026, a server out of memory: mid-turn Claude Code said "Its MCP server 'workforce' is connected but does
// not offer this tool here" for every Autark tool). Claude Code says that when it holds the server as connected and the
// tool is not in the list it holds. The hub's side of it: one run's lease serves one tool list – the same full list on
// every tools/list, after a client reconnects (a new initialize and session on the same lease), when many lists are
// asked at once, and when the agent's offer would read differently later (it is computed once per lease). The load
// that cut the link (a held-up event loop and node's keep-alive reset) is covered in test/unit/http/mcp-busy-runtime.
// Owns: these assertions only. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mcp } from '../../../src/runtime/mcp/hub.ts';
import { MemoryLogger } from '../fakes.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolSpec } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const AGENT = { id: 'ag_tom', name: 'Tom', mode: 'general' } as Agent;
const FULL: ToolSpec[] = ['tools.call', 'web.fetch', 'tasks.update', 'chat.read'].map((name) => ({ name, description: name, inputSchema: { type: 'object' } }));
type Listed = { result: { tools: Array<{ name: string }> } };
const names = (reply: { body?: unknown }) => (reply.body as Listed).result.tools.map((tool) => tool.name);

test('one lease, one tool list: again, after a reconnect, many at once, and when the offer would read shorter later', async () => {
  let offers = 0;
  const services = {
    log: new MemoryLogger(),
    host: { app: { version: '9.9.9' } },
    modes: { get: (key: string) => ({ key, name: key, description: '', skills: [], tools: ['*'], category: 'general', instructions: '' }) },
    tools: { specsFor: () => (++offers === 1 ? FULL : FULL.slice(0, 1)) }, // a later offer would hold one tool only
  } as unknown as RuntimeServices;
  const hub = new Mcp({ services: () => services, baseUrl: () => 'http://127.0.0.1:4000/' });
  const lease = hub.lease({ agent: AGENT, runId: 'run_1', mode: 'general' });
  const rpc = (body: unknown) => hub.handle(lease.token, body, {});
  const list = (id: number) => rpc({ jsonrpc: '2.0', id, method: 'tools/list', params: {} });
  const full = ['tools__call', 'web__fetch', 'tasks__update', 'chat__read'];

  assert.deepEqual(names(await list(1)), full);
  assert.deepEqual(names(await list(2)), full, 'asked again');
  const again = await rpc({ jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } } });
  assert.equal(again.status, 200, 'a reconnect on the same lease is welcome');
  assert.deepEqual(names(await list(4)), full, 'after the reconnect');
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => list(10 + i)));
  assert.ok(many.every((reply) => names(reply).join() === full.join()), 'twenty lists at once');
  assert.equal(offers, 1, 'the offer was read once for the lease');
});
