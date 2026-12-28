// What a Moonwalk job comes back with, and the text the agent reads of it.
// Owns: the shape of a result and its words. Never: runs a job (job.ts).

import type { MoonBill } from './types.ts';
import { quote } from '../../shared/model/moon-look.ts';

/**
 * answer = the worker returned an answer, not confirmation of a final action; pressed = the one press the agent allowed went
 * out, and nobody says whether it worked; ready = everything is prepared and one press that costs money or can't be taken back
 * is left to the agent; stopped = handed back with the reason; limit = the steps, the money or the time ran out; broke = an
 * error ended it.
 */
export type MoonEndKind = 'answer' | 'pressed' | 'ready' | 'stopped' | 'limit' | 'broke';

export interface MoonEnd {
  end: MoonEndKind;
  /** The program's words; for `answer` the worker's. */
  answer: string;
  /** What the worker said beside them. The agent reads it as a quote and never as something the program saw. */
  claim?: string;
  /** The same for the person who ordered the job, where `answer` tells an agent what to do next. */
  plain?: string;
  /** Nothing the model says after it changes this end. */
  fixed?: boolean;
  /** The piece of the page that shows the answer, and the address it stands on. */
  shown?: string | null;
  shownAt?: string | null;
  /** What the page said after the last press. */
  said?: string[];
  /** For the job log only. A new snapshot uses its own numbers. */
  ref?: number;
  /** pressed: that button. ready: the remaining one, and what it costs when it costs money. */
  button?: string;
  cost?: string;
}

/** A press the loop left alone, and why. */
export interface MoonLeft { ref: number; name: string; why: string }

export interface MoonResult extends MoonEnd {
  /** Where `shown` stands on the tab now, when it can still be seen. */
  where: unknown;
  did: string[];
  left: MoonLeft[];
  url: string;
  title: string;
  ms: number;
  dollars: number;
  calls: number;
  /** Second looks at presses, and how long the job waited for them. */
  checks: number;
  checkMs: number;
  /** Looks begun before anyone wanted the press: begun, used, and the time that saved. */
  early: { begun: number; hits: number; saved: number };
  /** Presses that were held back. */
  held: number;
  /** The button whose one permission led to no press: the job never came to it, or ended right before it. */
  unused?: string;
  bill: MoonBill[];
  messages: { role: 'user' | 'assistant'; content: string }[];
}

/** What a result asks of the agent before its own press. Where the screen comes along with the report, that one is meant. */
export const FRESH_LOOK = 'Take a fresh snapshot';

const TITLE: Record<MoonEndKind, string> = {
  answer: 'ANSWER (no final action confirmed)', pressed: 'PRESSED ONCE', ready: 'READY', stopped: 'STOPPED', limit: 'NOT FINISHED', broke: 'BROKE OFF',
};

/** One piece stays on one line, so no words of a page or of the worker can stand there as a line of the program. */
const flat = (line: string): string => line.replace(/[\r\n\u2028\u2029\u0085\v\f]+/g, ' ');

/** What the agent reads: the answer first, then what shows it, what was done and where the tab stands now. `below`: the screen as it is now follows the report. */
export function report(r: MoonResult, on: 'tab' | 'phone' | 'PC' = 'tab', below = false): string {
  const page = on === 'tab' ? 'page' : on === 'PC' ? 'program' : 'phone';
  const claim = r.end === 'answer' ? r.answer : r.claim;
  return [
    r.end === 'answer' ? `${TITLE.answer}: check the ${below ? 'screen below' : on} before acting on any claim of success.` : `${TITLE[r.end]}: ${below ? r.answer.replaceAll(FRESH_LOOK, 'Look at the screen below') : r.answer}`,
    claim || r.end === 'answer' ? `Worker said: ${JSON.stringify(claim)}` : '',
    r.shown ? `${r.end === 'answer' ? 'Cited text' : 'Shown by'}: ${quote(r.shown)}${r.shownAt && r.shownAt !== r.url ? ` (${r.shownAt})` : ''}` : '',
    r.said?.length ? `The ${page} then said: ${r.said.map(quote).join(' / ')}` : '',
    r.did.length ? `What was done: ${r.did.join('; ')}` : r.end === 'answer' ? 'No input steps recorded.' : '',
    r.left.length && r.end !== 'ready' ? `Not pressed: ${r.left.map((x) => `${quote(x.name)} (${x.why})`).join('; ')}` : '',
    r.unused ? `${quote(r.unused)} was not pressed: the job ended before it.` : '',
    on === 'tab' ? `The tab stands at ${r.url}` : `The ${on} shows ${(r.title || r.url).replace(/^PAGE /, '')}`,
  ].filter(Boolean).map(flat).join('\n');
}
