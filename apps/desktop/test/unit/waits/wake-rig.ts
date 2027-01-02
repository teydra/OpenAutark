// A company with the real waits, clock, registry and wake queue, and one source whose value the test holds in its hand.
// Owns: that setup for the tests of runtime/waits. Never: an engine, or a model.

import { tempDir } from '../store/helpers.ts';
import { agent } from '../chat/harness.ts';
import { rpcFixture, settle } from '../rpc/s1-helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import { holds } from '../../../src/runtime/waits/when.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import type { EyeOptions } from '../../../src/runtime/waits/on/eye.ts';
import { wakeTools } from '../../../src/runtime/tools/builtin/wake.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import { outputText } from '../../../src/runtime/tools/outputs.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Db } from '../../../src/runtime/db/database.ts';

export const NODE = process.platform === 'win32' ? `& '${process.execPath}'` : `'${process.execPath}'`;

/** What the source does when it is looked at. */
export type Gives = (args: Record<string, unknown>, signal: AbortSignal) => string | ToolOutput | Promise<string | ToolOutput>;

export function wakeRig(t: { after(fn: () => void | Promise<void>): void }, options: { db?: Db; eyes?: EyeOptions } = {}) {
  const f = rpcFixture(options);
  if (!f.org.get('ag_ava')) f.org.add(agent('ag_ava', 'Ava'));
  const s = f.services as RuntimeServices;
  const masks = new Redactor(); // without one a command's output is withheld
  s.secrets ??= { list: () => [], redact: (text: string) => masks.redact(text), unfinished: (text: string) => masks.unfinished(text) } as unknown as RuntimeServices['secrets'];
  const registry = new Registry({ services: () => s });
  s.tools = registry;
  const source = { gives: (() => '') as Gives, looks: 0 };
  const probe: ToolDef = {
    name: 'probe.read', description: 'Reads the probe.', category: 'read', needs: {},
    inputSchema: { type: 'object', properties: { what: { type: 'string' } }, additionalProperties: false },
    run: async (args, ctx) => {
      source.looks++;
      const out = await source.gives(args as Record<string, unknown>, ctx.signal);
      return typeof out === 'string' ? { content: [{ type: 'text', text: out }] } : out;
    },
  };
  for (const tool of [...wakeTools, ...fileTools({}), probe]) registry.register(tool);
  const timers = { set: () => 0, clear: () => {} };
  let [clock, waits] = [] as unknown as [RuntimeClock, Waits];
  const start = () => {
    clock = new RuntimeClock(s, { timers });
    s.scheduler = clock;
    waits = new Waits(s, options.eyes).join(clock);
    s.waits = waits;
    clock.start();
    waits.start();
  };
  start();
  const stop = async () => { waits.stop(); await clock.stop(); };
  /** The app is closed, `meanwhile` happens, and it opens again on the same data. */
  const restart = async (meanwhile: () => void = () => {}) => { await stop(); meanwhile(); start(); };
  const off = async () => { await stop(); await gone(f.cleanup); };
  t.after(off);
  const temp = tempDir('wf-wake-');
  t.after(() => gone(temp.cleanup));

  const ctx = (extra: Partial<ToolContext> = {}) => ({ agent: s.org.get('ag_ava')!, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status() {}, ...extra }) as Omit<ToolContext, 'services'>;
  const call = async (args: Record<string, unknown>, extra?: Partial<ToolContext>) => {
    const out = await registry.call('wake.me', args, ctx(extra), `call_${Math.random()}`);
    return { text: outputText(out), error: out.isError === true };
  };
  /** Time passes; what is due then runs to its end. */
  const pass = async (ms: number, by = ms) => {
    for (let gone = 0; gone < ms; gone += by) {
      f.clock.advance(Math.min(by, ms - gone));
      clock.tick();
      for (let i = 0; i < 3; i++) { await settle(); await settle(); await holds('true', { value: '' }); } // conditions are judged in turn: what was asked before is judged by then
    }
  };
  const notes = () => s.wakes.list('ag_ava').map((wake) => wake.note ?? '');
  return { ...f, s, masks, registry, ctx, source, get clock() { return clock; }, get waits() { return waits; }, call, pass, notes, dir: temp.dir, off, restart, list: () => waits.list('ag_ava') };
}

/** A process that just ended holds its folder a moment longer on Windows. */
async function gone(remove: () => void): Promise<void> {
  for (let tries = 0; ; tries++) try { return remove(); } catch (error) { if (tries > 40) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
}

export async function until(came: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!came()) {
    if (Date.now() > end) throw new Error('it did not come in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
