// Words a person says in the instant their Moonwalk job ends: the job takes nothing more, but it still stands there as running.
// They become its next order, worked from where it ended, so nothing they said is lost.
// Owns: which ends go on with such words, and the one end the person reads of both orders. Never: works a page or a window, or
// keeps the words (browser/moon-live.ts).

import { answerOrder, orderOf, sessionOrder, type MoonwalkEnd } from '../../shared/model/moonwalk.ts';
import type { MoonHandle } from '../browser/moon-live.ts';

/** The same ends the loop itself goes on from (job.ts). After a limit or a fault "and add coffee" would hide that the first order is open. */
const GOES_ON = new Set<MoonwalkEnd['kind']>(['answer', 'stopped']);

/** Runs `job`, then what they said too late for it. `run` never rejects: what went wrong is an end too. `earlier`: what they ordered before in the same session. */
export async function withLateWords(live: Pick<MoonHandle, 'late' | 'order' | 'signal'>, job: string, run: (job: string) => Promise<MoonwalkEnd>, earlier: readonly string[] = []): Promise<MoonwalkEnd> {
  let order = orderOf({ job } as Parameters<typeof orderOf>[0]);
  let end = await run(job);
  for (let words = live.late(); words && GOES_ON.has(end.kind) && !end.yours && !live.signal.aborted; words = live.late()) {
    const next = end.asked ? sessionOrder(earlier, answerOrder(order, end.asked, words)) : sessionOrder([...earlier, order], words);
    order = `${order}\n${words}`;
    live.order(order);
    end = joined(end, await run(next));
  }
  return end;
}

function joined(first: MoonwalkEnd, next: MoonwalkEnd): MoonwalkEnd {
  const dollars = (first.dollars ?? 0) + (next.dollars ?? 0);
  return { ...next, text: first.asked ? next.text : `${first.text}\n${next.text}`, did: [...first.did, ...next.did], ms: first.ms + next.ms, ...(dollars ? { dollars } : {}) };
}
