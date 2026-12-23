// 2.1.172: the agent page shows what the agent runs on, asked of the PC the agent works on (agents/route-ask.ts). Two PCs
// share the agent; only the server has the Claude plan, the notebook has a Codex plan alone – before, the notebook worked
// the route out from its own plan and showed GPT-6.1 Terra for an agent that ran on Opus.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextTurnRoute, ROUTE_METHOD, serveRoute, startRouteAnswers } from '../../../src/runtime/agents/route-ask.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { account, agent, mode, setup } from '../models/harness.ts';

const OPUS = 'claude:claude-opus-5-5';
const TERRA = 'codex:gpt-6.1-terra';
const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});

/** One PC with one plan, linked to `other`; the agent's row names the PC it works on. */
async function device(self: string, other: string, plan: 'claude' | 'codex', model: string) {
  const h = setup();
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc(self, { self: true }));
  repo.upsert(pc(other));
  h.accounts.upsert(account(`${plan}_1`, plan), false);
  h.engine(plan).lists.set(plan, [{ model, name: model, efforts: [] }]);
  h.settings.update({ routing: { work: OPUS } });
  await h.catalog.refresh({ force: true });
  h.agents.set('ag_call', agent('ag_call', { deviceId: 'server' }));
  Object.assign(h.services, { modes: { get: (key: string) => mode(key) } });
  return h;
}

async function both() {
  const server = await device('server', 'notebook', 'claude', 'claude-opus-5-5');
  const notebook = await device('notebook', 'server', 'codex', 'gpt-6.1-terra');
  const methods = new Map<string, PeerHandler>();
  startRouteAnswers(server.services, { register: (method, handler) => { methods.set(method, handler); } });
  const link = { online: true, asked: [] as string[] };
  Object.assign(notebook.services, {
    devices: {
      online: () => link.online,
      call: async (id: string, method: string, params: unknown) => {
        link.asked.push(`${id} ${method}`);
        const handler = methods.get(method);
        if (!handler) throw new Error(`Unknown device method ${method}.`);
        return JSON.parse(JSON.stringify(await handler(JSON.parse(JSON.stringify(params)), 'notebook', new AbortController().signal)));
      },
    },
  });
  return { server, notebook, link, methods };
}

test('the notebook shows the model of the server the agent works on, not a stand-in from its own plan', async () => {
  const { server, notebook, link } = await both();
  const own = await notebook.router.route({ agent: notebook.agents.get('ag_call')!, mode: mode('general') });
  assert.deepEqual([own.modelId, own.standIn], [TERRA, true], 'what the notebook would work out itself');
  const got = await nextTurnRoute(notebook.services, { agentId: 'ag_call' });
  assert.deepEqual([got.modelId, got.standIn], [OPUS, undefined]);
  assert.deepEqual(link.asked, [`server ${ROUTE_METHOD}`]);
  assert.equal((await nextTurnRoute(server.services, { agentId: 'ag_call' })).modelId, OPUS, 'the server answers for itself');
});

test('without an answer from that PC there is none: it is off, older, or says something else', async () => {
  const { notebook, link, methods } = await both();
  link.online = false;
  await assert.rejects(nextTurnRoute(notebook.services, { agentId: 'ag_call' }), /not in reach/);
  assert.deepEqual(link.asked, [], 'a page never dials a PC that is off');
  link.online = true;
  methods.set(ROUTE_METHOD, async () => ({ route: { modelId: 7 } }));
  await assert.rejects(nextTurnRoute(notebook.services, { agentId: 'ag_call' }), /did not say/);
  methods.clear();
  await assert.rejects(nextTurnRoute(notebook.services, { agentId: 'ag_call' }));
});

test('a PC answers only for the agents that work on it', async () => {
  const { server, notebook } = await both();
  await assert.rejects(serveRoute(notebook.services, { agentId: 'ag_call' }), /does not work on this PC/);
  for (const params of [undefined, {}, { agentId: 'ag_nobody' }, { agentId: 3 }]) await assert.rejects(serveRoute(server.services, params), /does not work on this PC/);
});
