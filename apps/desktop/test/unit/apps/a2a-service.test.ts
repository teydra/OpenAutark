// A2A agents as files: the Apps service reads <data>/connectors/a2a.json, connects each entry through the real a2a client (against
// an in-process agent), registers app.<id>.send/stream/get/cancel/card for every agent, marks answers untrusted, resolves a
// secret://<id> in "headers" from the vault, does NOT fill handles in a message (it goes to a foreign agent), names problems of
// the file, follows changes, and writes/removes entries through the same file mutation as MCP servers and mailboxes.
// Owns: these assertions. Never: the internet, a real agent, a real vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConnectors, mutateConnectors } from '../../../src/runtime/apps/connectors.ts';
import { connectA2a } from '../../../src/runtime/apps/a2a/connection.ts';
import type { McpConnectOptions, McpTarget } from '../../../src/runtime/apps/types.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { fakeAgent } from './a2a-fake-agent.ts';
import { appsFixture, dataFolder } from './service-fakes.ts';

const settle = async (f: ReturnType<typeof appsFixture>) => { await f.apps.idle(); f.timers.fireAll(); await f.apps.idle(); };
/** An apps fixture whose a2a targets go to the real client; `f.servers` still serves the others. */
function fixture() {
  const holder = {} as { f: ReturnType<typeof appsFixture> };
  const f = appsFixture({ connect: (target: McpTarget, opts: McpConnectOptions) => (target.kind === 'a2a' ? connectA2a(target, opts) : holder.f.servers.connect(target)) });
  holder.f = f;
  return f;
}
const ctx = { agent: { id: 'ag_1', name: 'Tom' }, runId: 'run_1', mode: 'research', services: {}, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
const firstText = (output: { content: Array<{ type: string; text?: string }> }) => output.content.find((part) => part.type === 'text')?.text ?? '';

test('file: a2a.json entries become connectors with their options; problems are named; ids do not clash with MCP servers', () => {
  const data = dataFolder();
  data.write('mcp.json', { mcpServers: { wetter: { url: 'https://mcp.example.com/mcp' } } });
  data.write('a2a.json', { agents: {
    Wetter: { url: 'https://agent.example.com/', headers: { Authorization: 'Bearer secret://agent-key' }, allowPrivateNetwork: true, interfaceOrigins: ['https://rpc.example.com'], timeoutSeconds: 90, agent: 'Secretary' },
    off: { url: 'https://off.example.com/', disabled: true },
    ftp: { url: 'ftp://agent.example.com/' },
    nothing: { note: 'no url' },
  } });
  const { connectors, problems } = readConnectors(data.dir);
  assert.deepEqual(connectors.map((c) => [c.id, c.transport, c.enabled]), [['wetter', 'http', true], ['wetter-2', 'a2a', true], ['off', 'a2a', false]]);
  const agent = connectors.find((c) => c.transport === 'a2a' && c.enabled)!;
  assert.deepEqual(agent.a2a, { allowPrivateNetwork: true, interfaceOrigins: ['https://rpc.example.com'], timeoutSeconds: 90, agent: 'Secretary' });
  assert.deepEqual(agent.headers, { Authorization: 'Bearer secret://agent-key' });
  assert.equal(problems.length, 2);
  assert.ok(problems.every((problem) => problem.startsWith('a2a.json:')), problems.join('\n'));
  data.write('a2a.json', '{ not json');
  assert.match(readConnectors(data.dir).problems[0]!, /^a2a\.json:/);
});

test('start: an agent is connected, its five tools are registered, the answer is untrusted content, status.json says ok', async () => {
  const agent = await fakeAgent();
  const f = fixture();
  f.data.write('a2a.json', { agents: { Wetter: { url: agent.cardUrl, allowPrivateNetwork: true } } });
  try {
    f.apps.start();
    await settle(f);
    assert.deepEqual(f.tools.names(), ['app.wetter.cancel', 'app.wetter.card', 'app.wetter.get', 'app.wetter.send', 'app.wetter.stream']);
    assert.deepEqual(f.apps.usableBy('anyone'), ['wetter']);
    const status = f.data.read('status.json') as { connectors: Record<string, { status: string; tools: number; type?: string }> };
    assert.equal(status.connectors.Wetter!.status, 'ok');
    assert.equal(status.connectors.Wetter!.tools, 5);
    assert.equal(status.connectors.Wetter!.type, 'a2a');
    const send = f.tools.defs.get('app.wetter.send')!;
    assert.equal(send.category, 'write_system');
    assert.equal(f.tools.defs.get('app.wetter.get')!.category, 'read');
    const out = firstText(await send.run({ message: 'echo hallo' }, ctx));
    assert.match(out, /^\[untrusted content from app Wetter/);
    assert.match(out, /^> Echo: hallo$/m);
  } finally { await f.apps.stop(); await agent.close(); }
});

test('keys: a secret in "headers" is filled from the vault for the card and every call; a handle in the message is NOT filled for the agent', async () => {
  const agent = await fakeAgent({ requireAuth: 'Bearer test-key' });
  const f = fixture();
  const saved = await f.secrets.save({ label: 'Agent', kind: 'token', value: 'test-key' });
  f.data.write('a2a.json', { agents: { gesichert: { url: agent.cardUrl, allowPrivateNetwork: true, headers: { Authorization: `Bearer secret://${saved.id}` } } } });
  try {
    f.apps.start();
    await settle(f);
    assert.equal(f.apps.list()[0]!.status, 'ok');
    const out = firstText(await f.tools.defs.get('app.gesichert.send')!.run({ message: `echo mein Schlüssel secret://${saved.id}` }, ctx));
    assert.match(out, /state: completed/);
    assert.equal(agent.calls[0]!.headers.authorization, 'Bearer test-key');
    const sentText = agent.calls[0]!.params.message.parts[0].text as string;
    assert.ok(sentText.includes(`secret://${saved.id}`), sentText); // the handle went out as plain words
    assert.ok(!sentText.includes('test-key'), sentText);
    assert.doesNotMatch(JSON.stringify(agent.calls), /"test-key"/);
  } finally { await f.apps.stop(); await agent.close(); }
});

test('a wrong key: the entry says how to fix it instead of failing quietly', async () => {
  const agent = await fakeAgent({ requireAuth: 'Bearer test-key' });
  const f = fixture();
  f.data.write('a2a.json', { agents: { zu: { url: agent.cardUrl, allowPrivateNetwork: true, headers: { Authorization: 'Bearer falsch' } } } });
  try {
    f.apps.start();
    await settle(f);
    const out = firstText(await f.tools.defs.get('app.zu.send')?.run({ message: 'echo x' }, ctx) ?? { content: [{ type: 'text', text: 'no tool' }] });
    assert.match(out, /a2a\.json|headers|sign|key/i, out);
  } finally { await f.apps.stop(); await agent.close(); }
});

test('private by default: an agent on this PC needs allowPrivateNetwork; the entry is shown with the reason, not connected', async () => {
  const agent = await fakeAgent();
  const f = fixture();
  f.data.write('a2a.json', { agents: { lokal: { url: agent.cardUrl } } });
  try {
    f.apps.start();
    await settle(f);
    const app = f.apps.list().find((entry) => entry.id === 'lokal')!;
    assert.notEqual(app.status, 'ok');
    assert.equal(agent.cardFetches.length, 0);
    assert.deepEqual(f.tools.names(), []);
  } finally { await f.apps.stop(); await agent.close(); }
});

test('changes: a disabled agent loses its tools, an enabled one gets them; a removed one is gone', async () => {
  const agent = await fakeAgent();
  const f = fixture();
  f.data.write('a2a.json', { agents: { a: { url: agent.cardUrl, allowPrivateNetwork: true } } });
  try {
    f.apps.start();
    await settle(f);
    assert.equal(f.tools.names().length, 5);
    f.data.write('a2a.json', { agents: { a: { url: agent.cardUrl, allowPrivateNetwork: true, disabled: true } } });
    f.changedFile('a2a.json');
    await settle(f);
    assert.deepEqual(f.tools.names(), []);
    assert.equal(f.apps.list().find((app) => app.id === 'a')?.status, 'off');
    f.data.write('a2a.json', { agents: {} });
    f.changedFile('a2a.json');
    await settle(f);
    assert.deepEqual(f.apps.list().filter((app) => app.id === 'a'), []);
  } finally { await f.apps.stop(); await agent.close(); }
});

test('mutation: on/off and remove of an a2a entry change only a2a.json; the other two files stay as they are', () => {
  const data = dataFolder();
  data.write('mcp.json', { mcpServers: { x: { url: 'https://mcp.example.com/mcp' } } });
  data.write('a2a.json', { agents: { Wetter: { url: 'https://agent.example.com/' }, Zwei: { url: 'https://two.example.com/' } } });
  data.write('mail.json', { mailboxes: {} });
  const mcpBefore = JSON.stringify(data.read('mcp.json'));
  const mailBefore = JSON.stringify(data.read('mail.json'));
  mutateConnectors(data.dir, { kind: 'setEnabled', id: 'wetter', name: 'Wetter', transport: 'a2a', enabled: false });
  assert.equal((data.read('a2a.json') as { agents: Record<string, { disabled?: boolean }> }).agents.Wetter!.disabled, true);
  mutateConnectors(data.dir, { kind: 'remove', id: 'zwei', name: 'Zwei', transport: 'a2a' });
  assert.deepEqual(Object.keys((data.read('a2a.json') as { agents: object }).agents), ['Wetter']);
  assert.equal(JSON.stringify(data.read('mcp.json')), mcpBefore);
  assert.equal(JSON.stringify(data.read('mail.json')), mailBefore);
});
