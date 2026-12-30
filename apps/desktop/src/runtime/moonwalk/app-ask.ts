// Asks the quick model which app a person wants, from the words they said so far: for a PC (computer/moon-ahead.ts) and for a phone
// (phone/moon-ahead.ts) alike.
// Owns: when a question goes out at all, and who pays. Never: which names count as said and how sure is sure (app-said.ts), or opens an app.

import { HUMAN_ID } from '../../shared/ids.ts';
import { bookTurnCost, priceAttempt } from '../agents/turn-cost.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { FetchFn } from '../engines/http/common.ts';
import { combineCosts } from '../models/pricing.ts';
import { appBody, appSaid, namedApps } from './app-said.ts';
import { decide, quickAccount } from './ask-quick.ts';
import { moonSafe } from './work.ts';

const REF = 'moonwalk:ahead';
/** Later than this the sentence is over, and the job opens the app itself. */
const ASK_MS = 4_000;

/** The app of `names` they surely want by now, and how long the answer took. Nothing is asked without a name in the words, without the quick
 *  model's key, or when the words hold a secret. It never rejects: without an answer the job opens the app itself. */
export async function askApp(s: RuntimeServices, words: string, names: readonly string[], on: 'pc' | 'phone', fetch?: FetchFn): Promise<{ app: string; sure: number; asked: number } | undefined> {
  const named = namedApps(names, words);
  const account = named.length ? quickAccount(s) : undefined;
  if (!account || moonSafe(s, words) !== words) return undefined;
  const from = performance.now();
  try {
    const said = appSaid(await decide(s, account, appBody(words, named, on), AbortSignal.timeout(ASK_MS), {
      fetch, onUsage: (used) => bookTurnCost(s, HUMAN_ID, REF, combineCosts([priceAttempt(s, used, used.usage, REF)])),
    }), named);
    return said && { ...said, asked: Math.round(performance.now() - from) };
  } catch { return undefined; }
}
