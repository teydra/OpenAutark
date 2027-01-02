// Waits between the steps of one call, a wait before a reading tool's answer, and what an older linked PC is sent, through
// the real registry (waits/steps.ts, waits/step.ts, tools/registry.ts) with fake tools.
// Owns: these assertions only. Never: a real browser, screen or linked PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { readSteps, runWithWaits, type WithWait } from '../../../src/runtime/waits/steps.ts';
import { surfaceAnswer } from '../../../src/runtime/waits/short.ts';
import { ctxFor, setup, tool } from '../tools/helpers.ts';

const BOUNDED = { timeout: 15_000 };
const textOf = (out: ToolOutput) => out.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n');
const ONE = { tool: 'page.act', properties: { action: { type: 'string', enum: ['click', 'fill'] }, n: { type: 'integer' }, submit: { type: 'boolean' } }, required: ['action'], on: 'page' as const };
interface Press { action: string; n?: number; submit?: boolean }

/** A registry with a tool that takes steps; `shown` is the page, `on` what a step does to it. A step sends unless it says submit: false. */
function rig(on: (step: Press) => Partial<ToolOutput> | void = () => {}) {
  const h = setup();
  const registry = new Registry({ services: () => h.services });
  h.services.tools = registry;
  const shown = { text: '' };
  const ran: string[] = [];
  registry.register(tool('page.look', 'read', { watches: { surface: 'page', minMs: 20, maxMs: 1_000, stateMs: 5, args: ({ kind, value }, _step, ms) => ({ kind, value, ms }) },
    run: async (args) => {
      const { kind, value, ms } = args as { kind: string; value: string; ms: number };
      const there = () => shown.text.includes(value) === (kind !== 'gone');
      for (const end = Date.now() + ms; !there() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5));
      return { content: [{ type: 'text', text: surfaceAnswer(there() ? '' : undefined) }] };
    } }));
  const steps = (args: Record<string, unknown>) => readSteps<Press>(args.steps as unknown[], ONE);
  registry.register(tool('page.act', 'device', {
    inputSchema: { type: 'object', properties: { tab: { type: 'string' }, steps: { type: 'array', items: { type: 'object' } } }, additionalProperties: false },
    waitsOn: 'page', needs: {},
    describe: (args) => ({ summary: `${steps(args).length} steps`, external: true }),
    run: (args, ctx) => runWithWaits(steps(args), ctx, { place: { tab: args.tab }, sends: (step) => step.submit !== false }, async (part, before) => {
      let done = 0;
      let answer: Partial<ToolOutput> | void = undefined;
      for (const step of part) { ran.push(`${before + done + 1}:${step.action}${step.n ?? ''}${'waitFor' in step ? '!' : ''}`); answer = on(step); if (answer?.isError) break; done += 1; }
      return { content: [{ type: 'text', text: `did ${done} of ${part.length}` }], structured: { done, total: part.length, tab: 't' }, ...(part.some((step) => step.submit !== false) ? { effect: { status: answer?.isError ? 'failed' as const : 'confirmed' as const } } : {}), ...(answer?.isError && !done ? { isError: true } : {}) };
    }),
  }));
  let calls = 0;
  const call = async (name: string, args: Record<string, unknown>) => { const out = await registry.call(name, args, ctxFor(h), `call_${++calls}`); return { out, text: textOf(out) }; };
  return { h, registry, shown, ran, call };
}

test('a step waits before the next one runs; steps without a wait run together', BOUNDED, async () => {
  const r = rig((step) => { if (step.action === 'click') setTimeout(() => { r.shown.text = 'Saved'; }, 60); });
  const { out, text } = await r.call('page.act', { steps: [{ action: 'fill', n: '1' }, { action: 'click', waitFor: { text: 'Saved', timeoutMs: 5_000 } }, { action: 'fill', n: 2 }, { action: 'fill', n: 3 }] });
  assert.match(text, /^did 2 of 2\nWaited \d+(\.\d)? s: it came\.\ndid 2 of 2$/);
  assert.deepEqual(r.ran, ['1:fill1', '2:click', '3:fill2', '4:fill3'], 'read like single calls ("1" fits a number), and no step sees its waitFor');
  assert.deepEqual([out.structured, out.isError, out.effect], [{ done: 4, total: 4, tab: 't' }, undefined, { status: 'confirmed' }]);
});

test('the effect is that of the whole run: nothing went out before the sending step, and it is open once one ran', BOUNDED, async () => {
  const wait = { text: 'never', timeoutMs: 100 };
  const status = async (steps: Array<Record<string, unknown>>, on?: (step: Press) => Partial<ToolOutput> | void) => (await rig(on).call('page.act', { steps })).out.effect?.status;
  assert.equal(await status([{ action: 'fill', submit: false, waitFor: wait }, { action: 'click' }]), 'failed', 'stopped before the step that sends');
  assert.equal(await status([{ action: 'click', waitFor: wait }, { action: 'fill', submit: false }]), 'unknown', 'it sent, then the run stopped');
  assert.equal(await status([{ action: 'click', waitFor: { timeoutMs: 100 } }, { action: 'click', n: 2 }], (step) => (step.n === 2 ? { isError: true } : undefined)), 'unknown', 'the first went out, the second failed');
  assert.equal(await status([{ action: 'click', waitFor: { timeoutMs: 100 } }, { action: 'fill', submit: false }]), 'confirmed');
  assert.equal(await status([{ action: 'fill', submit: false, waitFor: wait }, { action: 'fill', submit: false }]), undefined, 'no step sends: no outside effect');
});

test('a wait that does not come ends the run, says what did not run, and the call\'s own wait does not start', BOUNDED, async () => {
  const r = rig();
  const { out, text } = await r.call('page.act', { waitFor: { text: 'never', timeoutMs: 9_000 }, steps: [{ action: 'click', waitFor: { text: 'Saved', timeoutMs: 100 } }, { action: 'fill' }, { action: 'fill' }] });
  assert.match(text, /^did 1 of 1\nWaited 0\.\d s: it did not come in time\.\nSteps 2–3 did not run\.$/);
  assert.deepEqual([r.ran, out.structured, out.isError], [['1:click'], { done: 1, total: 3, tab: 't' }, undefined]);
});

test('after the last step the call\'s own wait runs too; a pause between steps goes on', BOUNDED, async () => {
  const r = rig();
  r.shown.text = 'Saved';
  const { text } = await r.call('page.act', { waitFor: { text: 'Saved' }, steps: [{ action: 'click', waitFor: { timeoutMs: 100 } }, { action: 'fill' }] });
  assert.match(text, /^did 1 of 1\nWaited 0\.\d s\.\ndid 1 of 1\nWaited 0(\.\d)? s: it came\.$/);
});

test('a step that fails ends the run before its wait; a failure after steps that ran is no failed call', BOUNDED, async () => {
  const r = rig((step) => (step.n === 7 ? { isError: true } : undefined));
  const later = await r.call('page.act', { steps: [{ action: 'click', waitFor: { timeoutMs: 100 } }, { action: 'click', n: 7, waitFor: { text: 'x' } }, { action: 'fill' }] });
  assert.match(later.text, /^did 1 of 1\nWaited 0\.\d s\.\ndid 0 of 1$/);
  assert.deepEqual([later.out.isError, (later.out.structured as { done: number }).done], [undefined, 1]);
  const first = await r.call('page.act', { steps: [{ action: 'click', n: 7, waitFor: { text: 'x' } }, { action: 'fill' }] });
  assert.deepEqual([first.out.isError, first.text], [true, 'did 0 of 1']);
});

test('a wrong step is named with its field, and none runs', BOUNDED, async () => {
  const r = rig();
  const wrong = async (...steps: unknown[]) => (await r.call('page.act', { steps })).text;
  assert.match(await wrong({ action: 'click' }, { action: 'jump' }), /steps\[1\]\.action: /);
  assert.match(await wrong({ n: 1 }), /steps\[0\]\.action: required/);
  assert.match(await wrong({ action: 'click', colour: 'red' }), /steps\[0\]\.colour: unknown property – a step takes action, n, submit, waitFor/);
  assert.match(await wrong({ action: 'click' }, { action: 'click', waitFor: { text: 'a', gone: 'b' } }), /steps\[1\]: waitFor takes one condition, not text and gone\./);
  assert.match(await wrong({ action: 'click', waitFor: { file: 'out.txt' } }), /steps\[0\]: waitFor\.file needs a full path\./);
  assert.deepEqual(r.ran, []);
});

test('a wait that cannot be made ready: before the first step a failure, later it names what did not run', BOUNDED, async () => {
  const reply: WithWait<Press> = { action: 'click', waitFor: { reply: 'chat_unknown' } };
  const r = rig();
  const first = await r.call('page.act', { steps: [reply, { action: 'fill' }] });
  assert.ok(first.out.isError);
  assert.match(first.text, /^Nothing ran\. /);
  assert.deepEqual(r.ran, []);
  const later = await r.call('page.act', { steps: [{ action: 'click', waitFor: { timeoutMs: 100 } }, reply, { action: 'fill' }] });
  assert.match(later.text, /\nSteps 2–3 did not run\. (?!Nothing ran)/);
  assert.deepEqual(r.ran, ['1:click']);
});

test('a throw after steps that ran keeps what they did', BOUNDED, async () => {
  const r = rig((step) => { if (step.n === 7) throw new Error('tab closed'); });
  const { out, text } = await r.call('page.act', { steps: [{ action: 'click', waitFor: { timeoutMs: 100 } }, { action: 'click', n: 7 }] });
  assert.match(text, /^did 1 of 1\nWaited 0\.\d s\.\n1 of 2 steps done, then: /);
  assert.deepEqual([out.isError, out.effect?.status, (out.structured as { done: number }).done], [undefined, 'unknown', 1]);
});

test('a tool that waits first gets waitFor with the call and waits itself', BOUNDED, async () => {
  const r = rig();
  const seen: unknown[] = [];
  const reads: ToolDef['run'] = async (args, ctx) => {
    seen.push(args);
    const ready = ctx.stepWait!(args);
    if (!ready || 'refused' in ready) return { content: [{ type: 'text', text: ready ? ready.refused : 'at once' }] };
    const { line, came } = await ready.wait({ content: [] });
    return { content: [{ type: 'text', text: `${line} ${came}` }] };
  };
  r.registry.register(tool('page.read', 'read', { waitsOn: 'page', waitsFirst: true, needs: {}, inputSchema: { type: 'object', properties: {}, additionalProperties: false }, run: reads }));
  assert.equal((await r.call('page.read', {})).text, 'at once');
  r.shown.text = 'there';
  assert.match((await r.call('page.read', { waitFor: { text: 'there' } })).text, /^Waited 0(\.\d)? s: it came\. true$/);
  assert.match((await r.call('page.read', { waitFor: { text: 'a', url: 'b' } })).text, /^Nothing ran\. waitFor takes one condition/);
  assert.deepEqual(seen[1], { waitFor: { text: 'there' } });
});

test('a linked PC too old for a call gets none, and the answer says so', BOUNDED, async () => {
  const r = rig();
  const sent: unknown[] = [];
  const tower = { id: 'dev_tower', n: 3, name: 'Tower', kind: 'pc', status: 'online', caps: { version: '0.3.69' } };
  r.h.services.devices = {
    self: () => ({ id: 'dev_self' }), list: () => [tower],
    call: async (_id: string, _method: string, { name, args }: { name: string; args: unknown }) => { sent.push({ name, args }); return { content: [{ type: 'text', text: 'Done there.' }] }; },
  } as never;
  r.registry.register(tool('far.press', 'device', {
    remote: true, needs: {}, inputSchema: { type: 'object', properties: { twice: { type: 'boolean' } }, additionalProperties: false },
    wire: (args) => (args.twice ? { name: 'far.press', args, since: '0.3.70' } : { name: 'far.tap', args }),
  }));
  assert.equal((await r.call('far.press', { device: 3 })).text, 'Done there.');
  const old = await r.call('far.press', { device: 3, twice: true });
  assert.deepEqual([old.out.isError, old.text], [true, 'PC Tower runs Autark 0.3.69, and this needs 0.3.70 there – nothing ran. The same in single calls works, or update that PC.']);
  tower.caps.version = '0.3.70';
  assert.equal((await r.call('far.press', { device: 3, twice: true })).text, 'Done there.');
  assert.deepEqual(sent, [{ name: 'far.tap', args: {} }, { name: 'far.press', args: { twice: true } }], 'since never travels');
});
