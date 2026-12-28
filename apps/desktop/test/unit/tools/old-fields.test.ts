// The app's real tools under their old names and fields (CEO 19.12.2026: fewer and simpler tools, one word per thing): a
// call as it was written until then – by a resumed session, a skill, a linked PC of an older version – reaches today's
// tool with today's arguments, exactly as the call in today's words does; shapes that failed in the journal of
// December 2026 (chat.send with quiet, shell.exec stopping a command, files.delete with one path) run.
// Owns: these assertions, on the real definitions with their run taken out. Never: what a tool does (its own tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { localAgentTurn, type ToolDef, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

type Args = Record<string, unknown>;
const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const FILE = 'f'.repeat(64);
const stub = new Proxy({}, { get: () => () => undefined }) as never;
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

function rig(requestedMoonwalk?: () => boolean) {
  const h = setup();
  const services = h.services as RuntimeServices;
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  services.runs = runs as unknown as RuntimeServices['runs'];
  services.modes = { get: () => GENERAL } as unknown as RuntimeServices['modes'];
  const registry = new Registry({ services: () => services });
  services.tools = registry;
  const ran: Array<{ name: string; args: Args }> = [];
  const real = [...builtinTools(), ...deviceTools({ computer: stub, browser: stub, phone: stub, link: stub, removal: stub })];
  for (const tool of real) {
    // The definition as it is, only the work and what asks the app around it are out: names, fields, shape and schema stay.
    const { describe: _describe, worksWhen: _worksWhen, modes: _modes, ...rest } = tool;
    registry.register({ ...rest, run: async (args: Args) => { ran.push({ name: tool.name, args }); return { content: [{ type: 'text', text: 'ran' }] }; } } as unknown as ToolDef);
  }
  runs.start({ id: 'run_own', agentId: 'ag_tom', conversationId: h.chat.id, trigger: 'message' });
  // A turn the runtime itself started: some tools take only such a one (localAgentOnly).
  const ctx = { requestedMoonwalk, ...localAgentTurn(services, h.org.require('ag_tom'), 'run_own'), mode: 'general', signal: new AbortController().signal, status: () => {} };
  let n = 0;
  /** The call as the tool got it, or the refusal's text. */
  const call = async (name: string, args: Args): Promise<{ name: string; args: Args } | string> => {
    const before = ran.length;
    const output = await registry.call(name, args, ctx, `c${(n += 1)}`);
    return ran.length > before ? ran.at(-1)! : textOf(output);
  };
  return { registry, call };
}

/** [today's tool, the arguments as they were, as they are, the old name where it had one]. */
const CALLS: Array<[string, Args, Args, string?]> = [
  ['agents.split_tell', { to: 2, groupId: 'g1', text: 'go on' }, { to: 2, group: 'g1', text: 'go on' }],
  ['agents.split_results', { groupId: 'g1', idx: 2, steps: 5 }, { group: 'g1', part: 2, lastSteps: 5 }],
  ['agents.split_merge', { groupId: 'g1', idx: 2, action: 'merge' }, { group: 'g1', part: 2, action: 'merge' }],
  ['agents.create', { name: 'Mara', managerId: '', spaceId: 'sp_1' }, { name: 'Mara', manager: '', space: 'sp_1' }],
  ['agents.create', { agents: [{ name: 'Mara', managerId: 'ag_1' }, { name: 'Tim', spaceId: 'sp_1' }] }, { agents: [{ name: 'Mara', manager: 'ag_1' }, { name: 'Tim', space: 'sp_1' }] }],
  ['agents.update', { agentId: 'ag_1', managerId: 'ag_2', spaceId: 'sp_1', role: 'Doer' }, { agent: 'ag_1', manager: 'ag_2', space: 'sp_1', role: 'Doer' }],
  ['agents.archive', { agentId: 'ag_1', successorId: 'ag_2', reason: 'work ended' }, { agent: 'ag_1', successor: 'ag_2', reason: 'work ended' }],
  ['agents.log', { agentId: 'ag_1', turns: 2 }, { agent: 'ag_1', turns: 2 }],
  ['accounts.update', { accountId: 'acc_1', enabled: false }, { account: 'acc_1', enabled: false }],
  ['accounts.sign_in', { accountId: 'acc_1' }, { account: 'acc_1' }],
  ['chat.list', { search: 'invoice' }, { query: 'invoice' }],
  ['chat.notes.read', { chatId: '1.2' }, { chat: '1.2' }],
  ['chat.notes.write', { chatId: '1.2', text: 'a note' }, { chat: '1.2', text: 'a note' }],
  ['chat.update', { chatId: '1.2', parentId: '1.1', pinned: true }, { chat: '1.2', parent: '1.1', pinned: true }],
  ['chat.send', { chatId: '1.2', text: 'hello' }, { to: '1.2', text: 'hello' }],
  ['chat.send', { chat: '1.2', text: 'hello', level: 'quiet' }, { to: '1.2', text: 'hello', quiet: true }],
  ['chat.send', { to: '1.2', text: 'hello', level: 'push' }, { to: '1.2', text: 'hello', push: true }],
  ['chat.send', { to: '1.2', text: 'hello', level: 'normal' }, { to: '1.2', text: 'hello' }],
  ['call.ring', { to: 'human', why: 'the plan' }, { to: 'human', why: 'the plan' }, 'chat.call'],
  ['call.invite', { callId: 'c1', why: 'the plan' }, { call: 'c1', why: 'the plan' }],
  ['call.leave', { callId: 'c1', to: 'out' }, { call: 'c1', to: 'out' }],
  ['call.look', { room: 'c1', seconds: 5 }, { call: 'c1', seconds: 5 }],
  ['call.outside', { callId: 'c1', action: 'leave' }, { call: 'c1', action: 'leave' }],
  ['call.phone', { action: 'set', agentId: 'ag_1' }, { action: 'set', agent: 'ag_1' }],
  ['call.say', { callId: 'c1', text: 'hello' }, { call: 'c1', text: 'hello' }],
  ['modes.list', { key: 'coding' }, { mode: 'coding' }],
  ['modes.save', { key: 'coding', description: 'Codes' }, { mode: 'coding', description: 'Codes' }],
  ['models.set', { effort: 'high' }, { effort: 'high' }, 'model.set'],
  ['skills.save', { name: 'reports', body: 'How a report is made.' }, { name: 'reports', text: 'How a report is made.' }],
  ['secrets.save', { name: 'a', description: 'b', value: 'c', chatId: '1.2', seq: 3 }, { name: 'a', description: 'b', value: 'c', chat: '1.2', seq: 3 }],
  ['browser.show', { url: 'https://example.com', chatId: '1.2' }, { url: 'https://example.com', chat: '1.2' }],
  ['media.transcribe', { fileId: FILE }, { file: FILE }],
  ['media.listen', { fileId: FILE, question: 'Who speaks?' }, { file: FILE, question: 'Who speaks?' }],
  ['media.search', { query: 'logo', chatId: '1.2' }, { query: 'logo', chat: '1.2' }],
  ['media.describe', { fileId: FILE, description: 'The logo.' }, { file: FILE, description: 'The logo.' }],
  ['media.segments', { fileId: FILE, text: 'the intro' }, { file: FILE, text: 'the intro' }],
  ['media.video', { prompt: 'a fox', imageFileId: FILE }, { prompt: 'a fox', image: FILE }],
  ['files.send', { to: 2, path: 'C:/a.pdf' }, { to: 2, path: 'C:/a.pdf' }, 'devices.send_file'],
  ['files.delete', { path: 'C:/tmp/a' }, { paths: 'C:/tmp/a' }],
  ['files.delete', { path: 'C:/tmp/a', paths: ['C:/tmp/b'], dryRun: true }, { paths: ['C:/tmp/a', 'C:/tmp/b'], dryRun: true }],
  ['shell.exec', { command: 'git status', cwd: 'C:/tmp' }, { command: 'git status', cwd: 'C:/tmp' }],
  ['shell.exec', { command: '', stop: 'bg_1' }, { stop: 'bg_1' }],
  ['ui.help', { topic: 'blocks' }, { topic: 'blocks' }],
  ['ui.help', {}, {}],
];

test('each tool of the step runs in its old and in its new words, with the same arguments', async () => {
  const { registry, call } = rig();
  for (const [name, before, now, oldName] of CALLS) {
    const label = `${oldName ?? name} ${JSON.stringify(before)}`;
    const old = await call(oldName ?? name, before);
    const today = await call(name, now);
    assert.notEqual(typeof today, 'string', `${name} ${JSON.stringify(now)}: ${String(today)}`);
    assert.deepEqual(old, today, label);
    assert.equal((old as { name: string }).name, name, label);
    if (oldName) assert.equal(registry.get(oldName)?.name, name, `${oldName} stands in no list of its own`);
  }
});

test('no old word is left beside its new one: a schema names each field once, and an old field is one the schema does not know', () => {
  const { registry } = rig();
  for (const tool of registry.all()) {
    const props = Object.keys((tool.inputSchema.properties ?? {}) as Args);
    for (const [old, now] of Object.entries(tool.oldFields ?? {})) {
      assert.ok(!props.includes(old), `${tool.name} still has ${old}`);
      assert.ok(props.includes(now), `${tool.name} maps ${old} to ${now}, which it does not have`);
    }
  }
});

test('a value or field nobody knows is refused and named, also beside an old one', async () => {
  const { call } = rig();
  for (const [name, args, word] of [
    ['chat.send', { to: '1.2', text: 'hello', level: 'loud' }, 'level'],
    ['chat.send', { to: '1.2', text: 'hello', quite: true }, 'quite'],
    ['call.say', { text: 'hello', callID: 'c1' }, 'callID'],
    ['files.delete', { file: 'C:/tmp/a' }, 'file'],
    ['files.delete', { dryRun: true }, 'paths'],
    ['modes.list', { key: 'coding', mode: 'writing' }, 'key'],
  ] as Array<[string, Args, string]>) {
    const answer = await call(name, args);
    assert.equal(typeof answer, 'string', `${name} ${JSON.stringify(args)} ran`);
    assert.match(String(answer), new RegExp(`Invalid arguments for ${name.replace('.', '\\.')}[^]*\\b${word}\\b`), name);
  }
});

test('shell.exec without a command and without stop says what it needs; an empty command is none', async () => {
  const { call } = rig();
  for (const args of [{}, { command: '' }, { background: true }]) {
    const answer = await call('shell.exec', args);
    assert.equal(typeof answer, 'string', JSON.stringify(args));
    assert.match(String(answer), /command/, JSON.stringify(args));
  }
});

test('a linked PC gets files.send under the name every version knows', () => {
  const { registry } = rig();
  assert.deepEqual(registry.get('files.send')!.wire!({ to: 2, path: 'C:/a.pdf' }), { name: 'devices.send_file', args: { to: 2, path: 'C:/a.pdf' } });
});

test('a named Moonwalk order redirects direct clicks at dispatch, even behind tools.call and old names', async () => {
  let requested = true;
  const { call } = rig(() => requested);
  const click = { action: 'click', ref: 'e1', tab: 'one' };
  const tap = { action: 'tap', x: 120, y: 200 };
  // Any invocation, even an automatic substitution, returns the name/args object instead of this refusal.
  assert.match(String(await call('browser.click', { ref: 'e1' })), /No action taken.*browser\.moonwalk/);
  assert.match(String(await call('tools.call', { name: 'browser.act', args: click })), /No action taken.*browser\.moonwalk/);
  assert.match(String(await call('phone.act', { steps: [tap] })), /No action taken.*phone\.moonwalk/);
  assert.deepEqual(await call('browser.snapshot', { tab: 'one' }), { name: 'browser.snapshot', args: { tab: 'one' } });
  requested = false; // a later direct order or a single click without the name
  assert.deepEqual(await call('browser.act', click), { name: 'browser.act', args: click });
  assert.deepEqual(await call('phone.act', tap), { name: 'phone.act', args: tap });
});
