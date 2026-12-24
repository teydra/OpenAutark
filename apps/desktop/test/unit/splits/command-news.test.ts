// 2.1.204 (23.12.2026): a command can be told of while it runs (it shows no sign of work) and once more when it ends. A part
// reads each text once, whichever offer reaches it first, and in the agent's wakes the words of many commands never push the
// end of another one out: each has a wake of its own, and an end takes the place of its own word not read yet.
// Owns: these checks over the real shell.exec, split service and wake queue (fixture.ts). Never: a real shell, an engine.

import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { QuietHears } from '../../../src/runtime/agents/quiet-commands.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { CHAT, part, splitAndEnd, world } from './fixture.ts';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const SILENT = { ms: 300_000, processes: 1, data: true };

/** What a failed check leaves running ends with its test: the time limit of each command would hold this file for an hour. */
function stage(t: TestContext) {
  const w = world();
  const watched: QuietHears[] = [];
  Object.assign(w.services, { paths: { workspace: process.cwd() }, quietCommands: { watch: (_pid: number, hears: QuietHears) => { watched.push(hears); return { output() {}, limitIn() {}, works: async () => undefined, end() {} }; } } });
  const children: Array<{ say: (text: string) => void; close: (code: number) => void }> = [];
  const open = new Set<number>();
  t.after(() => { for (const nr of open) children[nr].close(0); });
  const tool = fileTools({ shell: () => {
    const stdout = new EventEmitter();
    const child = Object.assign(new EventEmitter(), { pid: 100 + children.length, stdout, stderr: null, kill: () => true });
    children.push({ say: (text) => stdout.emit('data', text), close: (code) => child.emit('close', code) });
    return child as never;
  } }).find((item) => item.name === 'shell.exec')!;
  const start = async (splitId?: string) => {
    const out = await tool.run({ command: 'npm test', background: true } as never, {
      agent: { id: 'ag_ava' }, runId: 'run_1', conversationId: CHAT, mode: 'manager', services: w.services, signal: new AbortController().signal, status: () => {}, ...(splitId ? { split: { splitId } } : {}),
    } as unknown as ToolContext);
    const { text } = out.content[0] as { text: string };
    const file = /its output goes to (.+?) \(files\.read/.exec(text)![1];
    const nr = children.length - 1;
    open.add(nr);
    const logged = async (what: RegExp) => { for (let i = 0; i < 300 && !what.test(await readFile(file, 'utf8').catch(() => '')); i++) await pause(10); };
    await logged(/^\$ /);
    return {
      id: /bg_\w+/.exec(text)![0],
      /** Its word reads the log first, which takes its time on a busy PC: this waits until it is `there`. */
      quiet: async (there: () => boolean) => { watched[nr].quiet(SILENT); for (let i = 0; i < 300 && !there(); i++) await pause(10); },
      end: async (code: number, output = '') => { children[nr].say(output); children[nr].close(code); open.delete(nr); await logged(/\n\[ended: /); },
    };
  };
  return { w, start, notes: () => w.wakes.list('ag_ava').map((wake) => wake.note ?? '') };
}

test('a word and then the end, both offered to a running part before it read either: each text comes at most once', async (t) => {
  const { w, start } = stage(t);
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const offered: Array<{ read: () => string; take: () => void }> = [];
  Object.assign(w.lanes, { tell: async (_agentId: string, _runId: string, text: string | (() => string), _lost?: () => void, onTold?: () => void) => { offered.push({ read: () => (typeof text === 'string' ? text : text()), take: () => onTold?.() }); return 'all'; } });
  const bg = await start(a);
  await bg.quiet(() => offered.length > 0);
  assert.equal(offered.length, 1);
  assert.match(offered[0].read(), /shows no sign of work/);
  await bg.end(0, 'all green\n');
  assert.equal(offered.length, 2);
  const words = offered.map((one) => one.read());
  assert.deepEqual(words.map((text) => /ended – exit 0/.test(text)), [false, true], 'the older offer does not carry the end as well');
  assert.equal(words[0], '', 'and its word is over');
  offered[0].take();
  assert.match(offered[1].read(), /ended – exit 0/, 'reading nothing of the older one takes nothing away');
  offered[1].take();
  assert.equal(offered[1].read(), '');
});

test('the words of four silent commands leave the end of a fifth in the notes, whole', async (t) => {
  const { start, notes } = stage(t);
  const failed = await start();
  await failed.end(1, `FAILED: 3 tests\n${'x'.repeat(1_600)}\n`);
  const others = [await start(), await start(), await start(), await start()];
  for (const one of others) await one.quiet(() => notes().some((note) => note.includes(one.id)));
  assert.equal(notes().filter((note) => note.includes('shows no sign of work')).length, 4);
  assert.equal(notes().filter((note) => note.includes(`(${failed.id}) ended – exit 1`) && note.includes('FAILED: 3 tests')).length, 1);
  for (const one of others) await one.end(0);
  assert.equal(notes().length, 5, 'one wake for each command');
  assert.equal(notes().filter((note) => note.includes('shows no sign of work')).length, 0, 'an end takes the place of its word');
  assert.equal(notes().filter((note) => note.includes('ended – exit 0')).length, 4);
});
