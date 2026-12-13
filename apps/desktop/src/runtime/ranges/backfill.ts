// The history from before tagging began: read oldest first, a few hours of all streams at a time, so tags
// form in the order things happened and a later piece reuses them. One call per round at most (the tagger's tick), only
// when nothing new waits. Where it stands is kept (kv 'ranges'/'backfill' and a position per stream), so a restart goes
// on. The production backfill is not wired; synthetic tests explicitly inject enablement.
// Owns: the order of the old history. Never: how a stretch is tagged (service.ts step).

import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { OWN_TURNS } from '../store/ranges.ts';
import { selfId } from '../devices/sync/home.ts';
import { activeStreams, startAt } from './streams.ts';
import type { RangeTagger } from './service.ts';

const BUCKET_MS = 6 * 3_600_000;
/** After a failed call or with no model to call, the old history rests this long: it has no hurry. */
export const PAUSE_MS = 10 * 60_000;
const NS = 'ranges';

export interface BackfillState {
  /** The start of the hours being read. */
  at: number;
  /** The streams of those hours not read to their end yet. */
  queue: string[];
  done?: true;
}

export class Backfill {
  private readonly tagger: RangeTagger;
  private readonly services: () => RuntimeServices;
  private readonly since: number;
  private readonly enabled: () => boolean;
  private notBefore = 0;

  constructor(tagger: RangeTagger, services: () => RuntimeServices, since: number, enabled: () => boolean) {
    this.tagger = tagger;
    this.services = services;
    this.since = since;
    this.enabled = enabled;
  }

  /** The first moment at or after `from` something was said or a turn ended. */
  private next(from: number): number | undefined {
    const row = this.services().db.get<{ at: number | null }>(
      `SELECT MIN(at) AS at FROM (SELECT MIN(created_at) AS at FROM messages WHERE created_at >= ? AND kind IN ('text', 'answer')
         UNION ALL SELECT MIN(ended_at) FROM runs WHERE ${OWN_TURNS} AND ended_at >= ?)`, [from, selfId(this.services().db), from]);
    return row?.at ?? undefined;
  }

  /** One batch of the old history; nothing when it is off or through. */
  async step(): Promise<void> {
    const s = this.services();
    if (!this.enabled() || s.clock.now() < this.notBefore) return;
    const self = selfId(s.db);
    const kv = new KvRepo(s.db);
    const state = kv.get<BackfillState>(NS, 'backfill') ?? { at: this.next(0) ?? this.since, queue: [] };
    if (state.done) return;
    const save = (): void => kv.set(NS, 'backfill', state, s.clock.now());
    while (!state.queue.length) {
      if (state.at >= this.since) {
        state.done = true;
        save();
        s.log.info('the older history is tagged');
        return;
      }
      const end = Math.min(state.at + BUCKET_MS, this.since);
      state.queue = activeStreams(s.db, self, state.at, end);
      if (!state.queue.length) state.at = this.next(end) ?? this.since;
    }
    const end = Math.min(state.at + BUCKET_MS, this.since);
    const stream = state.queue[0]!;
    const step = await this.tagger.step(stream, {
      key: `back:${stream}`, from: () => startAt(s.db, stream, 0), until: end, span: { before: this.since },
    });
    if (step === 'failed' || step === 'waiting') this.notBefore = s.clock.now() + PAUSE_MS;
    if (step === 'done') {
      state.queue.shift();
      if (!state.queue.length) state.at = end;
    }
    save();
  }
}
