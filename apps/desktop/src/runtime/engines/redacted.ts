// The one choke point between Autark and a model: every engine the registry hands out (engines/registry.ts) passes what
// it is about to send through the vault's redactor first – every stored secret value becomes its handle `secret://<id>`.
// That is the whole input of a model call: the system prompt and the turn's live context, the turn's input (the full
// history for an engine without sessions), the subconscious's trace, each tool output that goes back (callTool), a steer,
// a told call, a kept conversation's start and a rebuilt session's history. One pass of the vault's known values over each
// text (secrets/redact.ts: a value under 8 characters only right after a secret label); nothing else is changed, and an
// engine's own tools' outputs never pass Autark (their CLI reads them itself).
// Every mode alike. A redactor that fails leaves the text as it is (the other redaction points still ran before).
// Owns: the redacting wrapper. Never: changes a non-text part (images, ids, signatures, paths of attached files) or logs a value.

import type { ToolOutput } from '../tools/types.ts';
import type { TraceCall } from '../../shared/model/subconscious.ts';
import type { Engine, EngineTurnInput, RebuildItem, TurnInputItem } from './types.ts';

/** What the wrapper reads at each call: the vault's redactor, or undefined (nothing known – the text goes as it is). */
export type RedactLookup = () => ((text: string) => string) | undefined;

const MAX_DEPTH = 12;

type Args<K extends 'steer' | 'tell' | 'keepOpen' | 'rebuild'> = Parameters<NonNullable<Engine[K]>>;

/** `engine` with every text it would send to its model passed through `lookup`'s redactor first. */
export function redactedEngine(engine: Engine, lookup: RedactLookup): Engine {
  const clean = (text: string): string => {
    if (!text) return text;
    try { return lookup()?.(text) ?? text; } catch { return text; }
  };
  const deep = (value: unknown, depth = 0): unknown => {
    if (typeof value === 'string') return clean(value);
    if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => deep(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item, depth + 1)]));
  };
  const item = (one: TurnInputItem): TurnInputItem => ('text' in one && typeof one.text === 'string' ? { ...one, text: clean(one.text) } : one);
  const call = (one: TraceCall): TraceCall => ({ ...one, args: deep(one.args) as Record<string, unknown>, output: clean(one.output) });
  const output = (out: ToolOutput): ToolOutput => ({
    ...out,
    content: out.content.map((part) => (part.type === 'text' ? { ...part, text: clean(part.text) } : part)),
    ...(out.structured === undefined ? {} : { structured: deep(out.structured) }),
  });
  const system = (prompt: { stable: string; volatile: string }) => ({ stable: clean(prompt.stable), volatile: clean(prompt.volatile) });
  const rebuilt = (one: RebuildItem): RebuildItem => ({
    ...one, text: clean(one.text), ...(one.stamp !== undefined ? { stamp: clean(one.stamp) } : {}), ...(one.calls !== undefined ? { calls: clean(one.calls) } : {}),
    ...(one.call ? { call: { ...one.call, args: deep(one.call.args), output: clean(one.call.output) } } : {}),
  });

  const run = (input: EngineTurnInput) => engine.run({
    ...input,
    system: system(input.system),
    input: input.input.map(item),
    ...(input.trace ? { trace: { ...input.trace, calls: input.trace.calls.map(call) } } : {}),
    callTool: async (name, args, callId) => output(await input.callTool(name, args, callId)),
  });
  const own: Partial<Engine> = {
    run,
    // Each method changes its text and hands every other argument on as it came (`rest`). Listed by hand, steer lost `taken`:
    // no steered line counted as read, its chat ran a second turn, and the person got "I had already answered …" (08.12.2026).
    ...(engine.steer ? { steer: (...[runId, text, ...rest]: Args<'steer'>) => engine.steer!(runId, clean(text), ...rest) } : {}),
    ...(engine.tell ? { tell: (...[runId, told, ...rest]: Args<'tell'>) => engine.tell!(runId, call(told), ...rest) } : {}),
    ...(engine.keepOpen ? { keepOpen: (...[input, ...rest]: Args<'keepOpen'>) => engine.keepOpen!({ ...input, system: system(input.system) }, ...rest) } : {}),
    ...(engine.rebuild ? { rebuild: (...[input, ...rest]: Args<'rebuild'>) => engine.rebuild!({ ...input, system: system(input.system), items: input.items.map(rebuilt) }, ...rest) } : {}),
  };
  return new Proxy(engine, {
    get(target, key) {
      if (typeof key === 'string' && Object.hasOwn(own, key)) return own[key as keyof Engine];
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
