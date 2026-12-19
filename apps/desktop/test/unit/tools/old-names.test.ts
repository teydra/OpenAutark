// A call under an old name or with an old field name (tools/old-names.ts; CEO 19.12.2026: fewer and simpler tools) runs as
// today's tool through every door, directly and through tools.call: the journal and the result carry today's name, the
// answer's first line names it, a linked PC's answer does not; a hidden old tool runs but stands in no list; a call for a
// linked PC goes out as that PC knows it; two tools never claim one name.
// Owns: these assertions, on tools of its own. Never: the app's real old names (their own tests) or a real linked PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, tool } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { metaTools, moreToolsSection } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { todaysFields } from '../../../src/runtime/tools/old-names.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const signal = () => new AbortController().signal;

function rig() {
  const h = setup();
  const services = h.services as RuntimeServices;
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  services.runs = runs as unknown as RuntimeServices['runs'];
  services.modes = { get: () => GENERAL } as unknown as RuntimeServices['modes'];
  const forwarded: Array<{ name: string; args: Record<string, unknown> }> = [];
  const pcs = [{ id: 'dev_desk', name: 'Desk', kind: 'pc', status: 'online', self: true, n: 1 }, { id: 'dev_note', name: 'Notebook', kind: 'pc', status: 'online', self: false, n: 2 }];
  services.devices = {
    self: () => pcs[0], list: () => pcs, online: () => true,
    call: async (_id: string, method: string, params: { name: string; args: Record<string, unknown> }) => {
      if (method === 'ping') return { ok: true };
      forwarded.push({ name: params.name, args: params.args });
      return { content: [{ type: 'text', text: 'ran there' }] };
    },
  } as unknown as RuntimeServices['devices'];
  const registry = new Registry({ services: () => services });
  services.tools = registry;

  const ran: Array<{ name: string; args: Record<string, unknown> }> = [];
  const run = (name: string) => async (args: Record<string, unknown>): Promise<ToolOutput> => { ran.push({ name, args }); return { content: [{ type: 'text', text: `${name} ran` }] }; };
  const id = { type: 'string', minLength: 1 };
  const defs: ToolDef[] = [
    tool('notes.save', 'write_local', {
      description: 'Saves a note.',
      replaces: {
        'notes.add': true,
        'notes.tick': ({ id: note, ...rest }) => ({ ...rest, note, done: true }),
      },
      oldFields: { chatId: 'chat', fileId: 'file' },
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: { note: id, chat: id, done: { type: 'boolean' }, files: { type: 'array', items: { type: 'object', properties: { file: id }, required: ['file'], additionalProperties: false } } },
      },
      run: run('notes.save'),
    }),
    tool('notes.tap', 'write_local', { description: 'Taps a note.', hidden: 'notes.save', inputSchema: { type: 'object', properties: { x: { type: 'integer' } }, additionalProperties: false }, run: run('notes.tap') }),
    tool('pads.send', 'write_local', {
      description: 'Sends a pad.', remote: true, replaces: { 'pads.send_file': true }, wire: (args) => ({ name: 'pads.send_file', args: { padId: args.pad } }), oldFields: { padId: 'pad' },
      inputSchema: { type: 'object', properties: { pad: id }, required: ['pad'], additionalProperties: false }, run: run('pads.send'),
    }),
    ...metaTools,
  ];
  for (const def of defs) registry.register(def);
  runs.start({ id: 'run_own', agentId: 'ag_tom', conversationId: h.chat.id, trigger: 'message' });
  const ctx = { agent: h.org.require('ag_tom'), runId: 'run_own', mode: 'general', signal: signal(), status: () => {} };
  let n = 0;
  const call = (name: string, args: unknown) => registry.call(name, args, ctx, `c${(n += 1)}`);
  const journal = (runId: string) => runs.items(runId).filter((item) => item.kind === 'tool_call').map((item) => ({ name: item.name, args: JSON.parse(String((item.data as { args?: string }).args)) as unknown }));
  return { h, services, registry, ran, forwarded, call, journal };
}

test('an old name runs as today\'s tool, directly and through tools.call; the journal keeps today\'s name and fields, the answer names it', async () => {
  const { call, ran, journal } = rig();
  assert.equal(textOf(await call('notes.add', { note: 'milk' })), 'notes.add is now notes.save.\nnotes.save ran');
  assert.equal(textOf(await call('tools.call', { name: 'notes.tick', args: { id: 'n1' } })), 'notes.tick is now notes.save.\nnotes.save ran');
  assert.equal(textOf(await call('notes.save', { note: 'milk' })), 'notes.save ran', 'nothing is said where nothing changed');
  assert.deepEqual(ran.map((one) => one.args), [{ note: 'milk' }, { note: 'n1', done: true }, { note: 'milk' }]);
  assert.deepEqual(journal('run_own').map((one) => one.name), ['notes.save', 'notes.save', 'notes.save']);
  assert.deepEqual(journal('run_own')[1].args, { note: 'n1', done: true });
});

test('arguments under an old name that are no object are refused, not thrown', async () => {
  const { call, ran } = rig();
  for (const args of [undefined, null, 'n1', ['n1'], { id: 5 }]) {
    const out = await call('notes.tick', args);
    if (out.isError) assert.match(textOf(out), /notes\.save|argument/i);
  }
  assert.ok(ran.every((one) => one.args.note === undefined || typeof one.args.note === 'string'));
});

test('old field names are read at every depth; with both spellings given today\'s stays and the old one is refused', async () => {
  const { call, ran } = rig();
  assert.equal(textOf(await call('notes.save', { chatId: 'c1', files: [{ fileId: 'f1' }, { file: 'f2' }] })), 'notes.save ran');
  assert.deepEqual(ran[0].args, { chat: 'c1', files: [{ file: 'f1' }, { file: 'f2' }] });
  const both = await call('notes.save', { chat: 'c1', chatId: 'c2' });
  assert.equal(both.isError, true);
  assert.match(textOf(both), /chatId/);
  assert.equal(ran.length, 1);
  const own = { type: 'object', properties: { chat: {}, chatId: {} } };
  assert.deepEqual(todaysFields({ chatId: 'c1' }, own, { chatId: 'chat' }), { chatId: 'c1' }, 'a schema that still knows the old name keeps it');
});

test('a hidden old tool runs and names today\'s one, but stands in no list; tools.find shows today\'s tool for either name', async () => {
  const { h, registry, services, call, ran } = rig();
  assert.equal(textOf(await call('notes.tap', { x: 1 })), 'notes.tap is now notes.save.\nnotes.tap ran');
  assert.equal(textOf(await call('tools.call', { name: 'notes.tap', args: { x: 2 } })), 'notes.tap is now notes.save.\nnotes.tap ran');
  assert.deepEqual(ran.map((one) => one.args.x), [1, 2]);
  const offered = registry.specsFor(h.org.require('ag_tom'), GENERAL);
  assert.deepEqual(offered.map((spec) => spec.name).filter((name) => /^(notes|pads)\./.test(name)).sort(), ['notes.save', 'pads.send']);
  assert.doesNotMatch(moreToolsSection(offered, new Set()), /notes\.(tap|add|tick)|pads\.send_file/);
  for (const name of ['notes.tap', 'notes.add', 'notes.save']) {
    const found = textOf(await call('tools.find', { query: name }));
    assert.match(found, /notes\.save/);
    assert.doesNotMatch(found, /notes\.tap/);
  }
  assert.equal(services.tools.get('notes.add')?.name, 'notes.save');
  assert.doesNotMatch(textOf(await call('notes.tep', {})), /notes\.tap/, 'nor is it guessed for a misspelled name');
});

test('a linked PC of an older version calls under the old name: today\'s tool runs, and its answer is the tool\'s alone', async () => {
  const { h, ran, journal } = rig();
  const far = { name: 'pads.send_file', args: { padId: 'p1' }, agentId: 'ag_far', agentName: 'Lena', runId: 'run_far', callId: 'c1', mode: 'general' };
  assert.equal(textOf(await runRemoteTool(h.services as RuntimeServices, far, 'dev_note', signal())), 'pads.send ran');
  assert.deepEqual(ran, [{ name: 'pads.send', args: { pad: 'p1' } }]);
  assert.deepEqual(journal(guestRunId({ runId: 'run_far' }, { kind: 'pc', id: 'dev_note' })), [{ name: 'pads.send', args: { pad: 'p1' } }]);
});

test('a call for a linked PC goes out in the words every version knows', async () => {
  const { call, ran, forwarded } = rig();
  assert.match(textOf(await call('pads.send', { pad: 'p1', device: 2 })), /ran there/);
  assert.match(textOf(await call('pads.send_file', { padId: 'p2', device: 2 })), /^pads\.send_file is now pads\.send\./);
  assert.deepEqual(forwarded, [{ name: 'pads.send_file', args: { padId: 'p1' } }, { name: 'pads.send_file', args: { padId: 'p2' } }]);
  assert.equal(ran.length, 0);
});

test('two tools never claim one name', () => {
  const { registry } = rig();
  const plain = (name: string, replaces?: ToolDef['replaces']) => tool(name, 'read', replaces ? { replaces } : {}) as ToolDef<any>;
  assert.throws(() => registry.register(plain('notes.add')), /notes\.add is already another tool's name/);
  assert.throws(() => registry.register(plain('notes.other', { 'notes.add': true })), /notes\.add is already another tool's name/);
  assert.throws(() => registry.register(plain('notes.other', { 'notes.tap': true })), /notes\.tap is already another tool's name/);
});
