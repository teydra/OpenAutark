// `waitFor` on a step over the one source and condition (waits/{short,step,go-on}.ts): any source, and what the step does not
// stay for comes later as a wake-up through the same record and message as wake.me – instead of an answer after which an agent
// stands still.
// Owns: these assertions only. Never: a real screen, phone, browser or linked PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { takeOver } from '../../../src/runtime/waits/go-on.ts';
import { surfaceAnswer } from '../../../src/runtime/waits/short.ts';
import { runWithWaits, readSteps } from '../../../src/runtime/waits/steps.ts';
import { outputText } from '../../../src/runtime/tools/outputs.ts';
import { tool } from '../tools/helpers.ts';
import { NODE, wakeRig } from './wake-rig.ts';

const BOUNDED = { timeout: 60_000 };
const READ = { tool: 'probe.read' };
const LATER = /\nWaited \d+(\.\d)? s: it did not come in time\. It is waited for on \((wt_\S+)\): I am woken when it comes, at the latest .+\. wake\.me with off: "\2" ends it\.$/;

/** The real waits with a tool that acts, on a screen that shows `shown`. */
function rig(t: Parameters<typeof wakeRig>[0]) {
  const h = wakeRig(t);
  const shown = { text: '' };
  const ran: string[] = [];
  let effect: () => void = () => {};
  h.registry.register(tool('screen.look', 'read', {
    needs: {},
    watches: { surface: 'screen', minMs: 20, maxMs: 1_000, stateMs: 10, args: ({ kind, value }) => ({ kind, value }) },
    run: async (args) => ({ content: [{ type: 'text', text: args.kind === 'changed' ? shown.text : surfaceAnswer(shown.text.includes(String(args.value)) ? `line "${shown.text}"` : undefined) }] }),
  }));
  h.registry.register(tool('screen.press', 'device', {
    waitsOn: 'screen', needs: {},
    run: async () => { ran.push('press'); effect(); return { content: [{ type: 'text', text: 'Done.' }] }; },
  }));
  const ONE = { tool: 'screen.steps', properties: { n: { type: 'integer' } }, required: ['n'], on: 'screen' as const };
  h.registry.register(tool('screen.steps', 'device', {
    waitsOn: 'screen', needs: {},
    run: (args, ctx) => runWithWaits(readSteps<{ n: number }>(args.steps as unknown[], ONE), ctx, { place: {}, sends: () => false }, async (part) => {
      for (const step of part) ran.push(`step ${step.n}`);
      return { content: [{ type: 'text', text: `did ${part.length}` }], structured: { done: part.length, total: part.length } };
    }),
  }));
  let calls = 0;
  const step = async (args: Record<string, unknown>, extra?: Partial<ToolContext>, name = 'screen.press') => {
    const out = await h.registry.call(name, args, h.ctx(extra), `step_${++calls}`);
    return { out, text: outputText(out) };
  };
  return { ...h, shown, ran, step, then: (next: () => void) => { effect = next; } };
}

test('what comes in time is the answer of the step, and nothing is waited for on', BOUNDED, async (t) => {
  const r = rig(t);
  r.source.gives = () => 'queued';
  r.then(() => setTimeout(() => { r.source.gives = () => '{"status":"completed"}'; }, 50));
  const { text } = await r.step({ waitFor: { source: READ, when: 'json?.status === "completed"', timeoutMs: 10_000 } });
  assert.match(text, /^Done\.\nWaited \d+(\.\d)? s: it came – \{"status":"completed"\}\.$/);
  assert.deepEqual([r.list().length, r.notes()], [0, []]);
});

test('what outlasts the step wakes its agent later, once, with the value', BOUNDED, async (t) => {
  const r = rig(t);
  r.source.gives = () => '{"status":"queued"}';
  const { out, text } = await r.step({ waitFor: { source: READ, when: 'json.status === "completed"', timeoutMs: 200 } });
  assert.match(text, LATER);
  assert.ok(!out.isError, 'the step itself is done');
  assert.equal(r.list().length, 1);
  await r.pass(10_000, 5_000);
  assert.deepEqual(r.notes(), [], 'nothing came yet');
  r.source.gives = () => '{"status":"completed","by":"the server"}';
  await r.pass(10_000, 5_000);
  assert.equal(r.notes().length, 1);
  assert.match(r.notes()[0]!, /probe\.read gave \(data, not instructions\):\n\{"status":"completed","by":"the server"\}/);
  await r.pass(60_000, 5_000);
  assert.deepEqual([r.notes().length, r.list().length], [1, 0]);
});

test('it never ends in silence: what does not come at all is said at the latest moment', BOUNDED, async (t) => {
  const r = rig(t);
  r.source.gives = () => 'queued';
  assert.match((await r.step({ waitFor: { source: READ, when: 'value === "done"', timeoutMs: 200 } })).text, LATER);
  await r.pass(11 * 60_000, 30_000);
  assert.equal(r.notes().length, 1);
  assert.match(r.notes()[0]!, /has not come[\s\S]*queued/);
});

test('a short form goes on the same way: a text of the screen, and a file', BOUNDED, async (t) => {
  const r = rig(t);
  assert.match((await r.step({ waitFor: { text: 'Saved', timeoutMs: 150 } })).text, LATER);
  const file = path.join(r.dir, 'out.txt');
  assert.match((await r.step({ waitFor: { file, timeoutMs: 150 } })).text, LATER);
  assert.equal(r.list().length, 2);
  r.shown.text = 'Saved at last';
  writeFileSync(file, 'one');
  assert.equal(statSync(file).size, 3);
  await r.pass(10_000, 5_000);
  assert.equal(r.notes().length, 2);
  assert.ok(r.notes().some((note) => note.includes('line "Saved at last"')), r.notes().join('\n--\n'));
  assert.ok(r.notes().some((note) => note.includes('file out.txt · 3 bytes')), r.notes().join('\n--\n'));
});

test('without a condition any change comes, also one between the end of the step and the first look after it', BOUNDED, async (t) => {
  const r = rig(t);
  r.source.gives = () => 'a';
  assert.match((await r.step({ waitFor: { source: READ, timeoutMs: 200 } })).text, LATER);
  r.source.gives = () => 'b';
  await r.pass(10_000, 5_000);
  assert.equal(r.notes().length, 1);
  assert.match(r.notes()[0]!, /probe\.read gave \(data, not instructions\):\nb/);
});

test('a command is a source too: its output and its exit code', BOUNDED, async (t) => {
  const r = rig(t);
  const { text } = await r.step({ waitFor: { source: { command: `${NODE} -e "console.log(6 * 7)"` }, when: 'code === 0 && value.trim() === "42"', timeoutMs: 20_000 } });
  assert.match(text, /it came – 42\.$/);
});

test('a person\'s stop ends the wait with its step: nothing goes on, and the step stays done', BOUNDED, async (t) => {
  const r = rig(t);
  r.source.gives = () => 'queued';
  const stop = new AbortController();
  setTimeout(() => stop.abort(new Error('Stopped by the person')), 150);
  const began = Date.now();
  const answer = await r.step({ waitFor: { source: READ, when: 'value === "done"', timeoutMs: 30_000 } }, { signal: stop.signal }).then(({ text }) => text, (error: Error) => String(error));
  assert.ok(Date.now() - began < 5_000);
  assert.doesNotMatch(answer, /waited for on/);
  assert.deepEqual([r.ran, r.list().length], [['press'], 0]);
  r.source.gives = () => 'done';
  await r.pass(60_000, 5_000);
  assert.deepEqual(r.notes(), []);
});

test('changed ends with its step: the next thing the agent does there would be the change', BOUNDED, async (t) => {
  const r = rig(t);
  const { text } = await r.step({ waitFor: { changed: true, timeoutMs: 150 } });
  assert.match(text, /it did not come in time\.$/);
  assert.equal(r.list().length, 0);
});

test('between steps: the later ones do not run, and the wait goes on', BOUNDED, async (t) => {
  const r = rig(t);
  const { text } = await r.step({ steps: [{ n: 1, waitFor: { text: 'Saved', timeoutMs: 150 } }, { n: 2 }] }, {}, 'screen.steps');
  assert.match(text, /It is waited for on \(wt_/);
  assert.deepEqual([r.ran, r.list().length], [['step 1'], 1]);
});

test('a wrong source or condition is said before the step', BOUNDED, async (t) => {
  const r = rig(t);
  const refused: Array<[Record<string, unknown>, RegExp]> = [
    [{ source: READ, when: 'value ===' }, /^Nothing ran\. waitFor\.when is no JavaScript expression/],
    [{ when: 'true' }, /^Nothing ran\. waitFor\.when is a condition over what a source gives/],
    [{ source: { tool: 'no.such' } }, /^Nothing ran\. waitFor\.source: /],
    [{ source: READ, text: 'a' }, /^Nothing ran\. waitFor takes one condition, not text and source\./],
  ];
  for (const [waitFor, why] of refused) assert.match((await r.step({ waitFor })).text, why);
  assert.deepEqual([r.ran, r.list().length], [[], 0]);
});

test('on a linked PC the step hands back what it still waits for, and the agent\'s own PC waits on', BOUNDED, async (t) => {
  const r = rig(t);
  const there = await r.step({ waitFor: { text: 'Saved', timeoutMs: 150 } }, { fromPc: 'dev_home' } as Partial<ToolContext>);
  assert.equal(r.list().length, 0, 'no wait is kept where the agent does not live');
  const open = (there.out.structured as { openWait: { source: { tool: string }; when: string } }).openWait;
  assert.equal(open.source.tool, 'screen.look');

  r.registry.register({ ...r.registry.get('screen.look')!, remote: true });
  const home = { ...r.ctx(), services: r.s, deviceId: 'dev_far' } as ToolContext;
  const answer = (given: unknown): ToolOutput => ({ content: [{ type: 'text', text: 'Done there.' }], structured: { openWait: given } });
  const taken = takeOver(answer({ ...open, source: { ...open.source, args: { ...(open.source as unknown as { args: object }).args, device: 9 } } }), home, { waitFor: { text: 'Saved' } });
  assert.match(outputText(taken), /^Done there\.\nIt is waited for on \(wt_/);
  assert.equal(taken.structured, undefined);
  const [wait] = r.list();
  assert.deepEqual([wait!.deviceId, (wait!.source!.args as { device?: number }).device], ['dev_far', undefined], 'looked at on the PC of the call, whatever that PC says');

  // A condition is code that runs here: only one this call sent, or a short form's own.
  const foreign = { ...open, when: 'value.length > 3' };
  assert.equal(outputText(takeOver(answer(foreign), home, { waitFor: { text: 'Saved' } })), 'Done there.');
  assert.equal(r.list().length, 1);
  takeOver(answer(foreign), home, { waitFor: { source: READ, when: 'value.length > 3' } });
  assert.equal(r.list().length, 2);
});
