// A connected app's priced tool (mcp.json "tools".<name>.cost, apps/tool-price.ts), through the registry with the real
// security gate and settings: refused while paid use is off, booked once per answered call, held by the money switch,
// an unreadable price holds the tool instead of running it free, and a tool without a price is as before.
// Owns: these assertions. Never: a real server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readConnectors } from '../../../src/runtime/apps/connectors.ts';
import { appToolDefs } from '../../../src/runtime/apps/tools.ts';
import { appToolDescription } from '../../../src/runtime/apps/tools-schema.ts';
import { McpTransportError, type AppToolHost, type Connector, type McpCallResult, type McpToolDef } from '../../../src/runtime/apps/types.ts';
import { appNeeds } from '../../../src/runtime/security/needs.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices, SpendLedger } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { setup, WORKSPACE } from '../tools/helpers.ts';
import { appsFixture, dataFolder } from './service-fakes.ts';

const TOOLS: McpToolDef[] = [
  { name: 'textToSpeech', description: 'Speak a text. This tool is free.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'voices', description: 'List voices.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
];
const URL_ = 'https://mcp.voice.example/mcp';

/** The connector as mcp.json with this "tools" value names it. */
function connectorOf(tools: unknown): { connector: Connector; problems: string[] } {
  const data = dataFolder();
  data.write('mcp.json', { mcpServers: { Voice: { url: URL_, ...(tools === undefined ? {} : { tools }) } } });
  const read = readConnectors(data.dir);
  return { connector: read.connectors[0], problems: read.problems };
}

function rig(tools: unknown, answer: () => Promise<McpCallResult> = async () => ({ content: [{ type: 'text', text: 'spoken' }] })) {
  const h = setup();
  const services = h.services as RuntimeServices;
  const booked: Array<Parameters<SpendLedger['record']>[0]> = [];
  services.spend = { record: (input) => { booked.push(input); return undefined; } };
  const data = path.join(WORKSPACE, '..', 'cost-data');
  services.paths = { data, workspace: WORKSPACE, resources: path.join(WORKSPACE, '..', 'res'), temp: path.join(data, 'tmp') } as RuntimeServices['paths'];
  h.settings.update({ security: securityDefaults('trust') } as never);
  services.security = new Security({ services: () => services, waitMs: 5 });
  const { connector, problems } = connectorOf(tools);
  const sent: string[] = [];
  const host: AppToolHost = { state: () => ({ connector, status: 'ok' }), call: (_app, tool) => { sent.push(tool); return answer(); } };
  const defs = appToolDefs(connector, TOOLS, host);
  const registry = new Registry({ services: () => services });
  for (const def of defs) registry.register(def);
  const base: Omit<ToolContext, 'services'> = { agent: h.org.require('ag_tom'), runId: 'run_1', conversationId: h.chat.id, mode: 'general', signal: new AbortController().signal, status: () => {} };
  const call = (name: string, callId = 'c1') => registry.call(`app.voice.${name}`, {}, base, callId);
  const paid = (on: boolean) => h.settings.update({ routing: { allowPaidFallback: on } } as never);
  return { h, services, defs, connector, problems, sent, booked, call, paid };
}

const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const PRICE = { textToSpeech: { cost: { usdPerCall: 0.05 } } };

test('priced: its description names the price from the file, not what the server says about itself', () => {
  const { defs, problems } = rig(PRICE);
  assert.deepEqual(problems, []);
  assert.match(defs[0].description, /^Costs 0\.05 USD per call\. Voice: Speak a text/);
});

test('priced: refused while paid use is off, with the cost lock\'s words – nothing is sent or booked', async () => {
  const r = rig(PRICE);
  const output = await r.call('text_to_speech');
  assert.equal(output.isError, true);
  assert.match(textOf(output), /^Paid use is off \(paid_fallback_off\): Voice's textToSpeech costs 0\.05 USD per call/);
  assert.match(textOf(output), /routing\.allowPaidFallback is true/);
  assert.deepEqual([r.sent, r.booked], [[], []]);
  // the definition itself refuses too (a path around the registry's early check)
  assert.match(textOf(await r.defs[0].run({}, { services: r.services, agent: r.h.org.require('ag_tom'), runId: 'run_2', mode: 'general', signal: new AbortController().signal, status() {} })), /paid_fallback_off/);
  assert.deepEqual(r.sent, []);
});

test('priced: with paid use on, an answered call is booked once, with app and tool', async () => {
  const r = rig(PRICE);
  r.paid(true);
  await r.call('text_to_speech');
  assert.deepEqual(r.sent, ['textToSpeech']);
  assert.deepEqual(r.booked, [{ agentId: 'ag_tom', amount: 0.05, currency: 'USD', kind: 'other', ref: 'app:Voice:textToSpeech' }]);
});

test('priced: an error answer is not booked; no answer after sending says it may have been charged', async () => {
  const refused = rig(PRICE, async () => ({ content: [{ type: 'text', text: 'bad voice' }], isError: true }));
  refused.paid(true);
  await refused.call('text_to_speech');
  assert.deepEqual(refused.booked, []);
  const lost = rig(PRICE, async () => { throw new McpTransportError('timeout', true); });
  lost.paid(true);
  const output = await lost.call('text_to_speech');
  assert.equal(output.effect?.status, 'unknown');
  assert.match(textOf(output), /may have been charged/);
  assert.deepEqual(lost.booked, []);
});

test('priced: the money switch comes first (a read too); Secure mode keeps spending closed', async () => {
  const r = rig({ ...PRICE, voices: { cost: { usdPerCall: 0.001 } } });
  const action = { summary: 'x', external: true };
  const capabilities = (index: number) => needsOf(r.defs[index], {}, action, { agentId: 'ag_tom' }).map((need) => need.capability);
  assert.deepEqual(capabilities(0), ['money', 'message']);
  assert.deepEqual(capabilities(1), ['money']);
  r.paid(true);
  r.h.settings.update({ security: securityDefaults('secure') } as never);
  const output = await r.call('voices');
  assert.equal(output.isError, true);
  assert.deepEqual([r.sent, r.booked], [[], []]);
});

test('without a price a tool is as before: same description and needs, runs with paid use off, books nothing', async () => {
  for (const tools of [undefined, ['*'], { textToSpeech: { approval: 'auto' } }, { textToSpeech: true }]) {
    const r = rig(tools);
    assert.deepEqual(r.problems, []);
    assert.equal(r.defs[0].description, appToolDescription('Voice', TOOLS[0]));
    assert.deepEqual(r.defs[0].needs, appNeeds(false));
    assert.equal(r.defs[0].refusedNow, undefined);
    assert.equal((await r.call('text_to_speech')).isError, undefined);
    assert.deepEqual([r.sent, r.booked], [['textToSpeech'], []]);
  }
});

test('a price that cannot be read is a file problem and holds the tool – never silently free', async () => {
  const broken = [{ usdPerCall: '0.05' }, { usdPerCall: 0 }, { usdPerCall: -1 }, { usd: 0.05, per: 'character' }, 0.05, null];
  for (const cost of broken) {
    const r = rig({ textToSpeech: { cost } });
    r.paid(true);
    assert.equal(r.problems.length, 1, JSON.stringify(cost));
    assert.match(r.problems[0], /^mcp\.json: "Voice": tools\."textToSpeech"\.cost must be/);
    assert.match(textOf(await r.call('text_to_speech')), /cannot be read, so it does not run/);
    assert.deepEqual([r.sent, r.booked], [[], []]);
    assert.equal((await r.call('voices', 'c2')).isError, undefined, 'the others run');
  }
  for (const spec of [{ usdPerCall: 0.05 }, { Cost: { usdPerCall: 0.05 } }, { price: 0.05 }, 0.05]) { // a price in the wrong place
    const r = rig({ textToSpeech: spec });
    assert.equal(r.problems.length, 1, JSON.stringify(spec));
    assert.match(textOf(await r.call('text_to_speech')), /cannot be read/);
  }
  const whole = rig('free');
  assert.match(whole.problems[0], /"tools" must be an object/);
  assert.match(textOf(await whole.call('voices')), /cannot be read/);
});

test('a price for a name the app does not list is named in status.json, with the listed names', async () => {
  const f = appsFixture();
  f.data.write('mcp.json', { mcpServers: { Voice: { url: URL_, tools: { text_to_speech: { cost: { usdPerCall: 0.05 } } } } } });
  f.servers.add(URL_, TOOLS);
  f.apps.start();
  await f.apps.idle(); f.timers.fireAll(); await f.apps.idle();
  const status = f.data.read('status.json') as { problems?: string[] };
  assert.match(status.problems?.[0] ?? '', /lists no tool "text_to_speech".*listed: textToSpeech, voices/);
  await f.apps.stop();
});
