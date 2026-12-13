// Fixtures of the history tagger tests: the chat harness with agents in the database, the real run journal,
// a scripted small model and the tagger on them. Never: a real model.

import { applyRangeSchema } from './schema.ts';
import { agent, harness } from '../chat/harness.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { RangeTagger } from '../../../src/runtime/ranges/service.ts';
import { RangeRepo } from '../../../src/runtime/store/ranges.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { ScopeOf } from '../../../src/runtime/ranges/scope.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

export type Call = Parameters<StructuredRunner>[0];
/** The next answer of the small model: a value, an error to throw, or made from the call and its number of lines. */
export type Reply = object | ((call: Call, lines: number) => object);

export const piece = (from: number, to: number, extra: Record<string, unknown> = {}) => ({
  from, to, piece: 'new', kind: 'result', gist: `lines ${from}-${to}`, tags: [{ name: 'mosaics', kind: 'topic' }], keywords: ['grout'], aliases: [], ...extra,
});
export const answer = (segments: object[], decisions: object[] = []) => ({ segments, decisions });
export const lineCount = (prompt: string): number => (prompt.slice(prompt.indexOf('NEW LINES:')).match(/^\d+\| /gm) ?? []).length;

/** A tool call that records words: one line of its own. */
export const said = (title: string, extra: Record<string, unknown> = {}): [string, Record<string, unknown>] => ['tasks.update', { args: { title }, ...extra }];

export function rig(options: { scopeOf?: ScopeOf; started?: boolean } = {}) {
  const h = harness();
  applyRangeSchema(h.db);
  const services = h.services as unknown as RuntimeServices;
  const settings = { profile: { name: 'Alex' } };
  const controls = { backfill: false };
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  Object.assign(services, {
    settings: { get: () => settings },
    catalog: { get: (id: string) => (id === 'codex:gpt-6.2-sol' ? { name: 'GPT-6.2-Sol' } : undefined) },
    runs: journal,
  });
  for (const [id, name] of [['ag_alpha', 'Alpha'], ['ag_beta', 'Beta']] as const) {
    h.org.add(agent(id, name));
    h.db.run('INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, name, '{}', HUMAN_ID, 0, 0]);
  }
  const calls: Call[] = [];
  const replies: Array<Reply | Error> = [];
  const run: StructuredRunner = async (call) => {
    calls.push(call);
    const next = replies.shift() ?? ((_: Call, lines: number) => answer([piece(1, lines)]));
    if (next instanceof Error) throw next;
    return { text: '', structured: typeof next === 'function' ? next(call, lineCount(call.prompt)) : next, by: 'fake' };
  };
  const make = (injectRunner = true): RangeTagger => new RangeTagger({
    services: () => services,
    backfillEnabled: () => controls.backfill,
    ...(injectRunner ? { helper: () => ({ run, local: false }) } : {}),
    scopeOf: options.scopeOf ?? (() => 'company'), // synthetic test fixture, never a production default
  });
  const tagger = make();
  if (options.started !== false) tagger.start();

  let turns = 0;
  /** One finished turn of an agent: its tool calls in order. */
  const turn = (agentId: string, tools: Array<[string, Record<string, unknown>]>, extra: Partial<Run> = {}) => {
    turns += 1;
    const id = `run_${turns}`;
    journal.start({ id, agentId, trigger: 'message' as Run['trigger'], engine: 'claude' as Run['engine'], ...extra });
    const items = tools.map(([name, data]) => journal.item(id, { kind: 'tool_call', name, data }));
    journal.finish(id, { status: 'done' });
    h.clock.advance(1000);
    return { id, items };
  };
  return { ...h, controls, journal, tagger, make, calls, replies, turn, repo: new RangeRepo(h.db), kv: new KvRepo(h.db) };
}
