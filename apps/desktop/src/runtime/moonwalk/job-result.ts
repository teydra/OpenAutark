// What a Moonwalk job comes back with, and the text the agent reads of it.
// Owns: the shape of a result and its words. Never: runs a job (job.ts).

import type { MoonBill } from './types.ts';
import { quote } from '../../shared/model/moon-look.ts';

/**
 * answer = the worker returned an answer, not confirmation of a final action; stopped = handed back with the reason or with the
 * question the worker needs answered; limit = the steps, the money or the time ran out; broke = an error ended it.
 */
export type MoonEndKind = 'answer' | 'stopped' | 'limit' | 'broke';

export interface MoonEnd {
  end: MoonEndKind;
  /** Why, as a short code for the log (job-story.ts). Nobody else reads it. */
  code?: string;
  /** The program's words; for `answer` the worker's. */
  answer: string;
  /** What the worker said beside them. The agent reads it as a quote and never as something the program saw. */
  claim?: string;
  /** The same for the person who ordered the job, where `answer` tells an agent what to do next. */
  plain?: string;
  /** The worker's question that nobody answered. */
  question?: string;
  /** Nothing the model says after it changes this end. */
  fixed?: boolean;
  /** The piece of the page that shows the answer, and the address it stands on. */
  shown?: string | null;
  shownAt?: string | null;
  /** What the display of a pad showed when its number was handed on: the program saw it, whatever the worker says. */
  handed?: string[];
  /** What the page said after the last press. */
  said?: string[];
}

export interface MoonResult extends MoonEnd {
  /** Where `shown` stands on the tab now, when it can still be seen. */
  where: unknown;
  did: string[];
  url: string;
  title: string;
  ms: number;
  dollars: number;
  calls: number;
  bill: MoonBill[];
  messages: { role: 'user' | 'assistant'; content: string }[];
}

const TITLE: Record<MoonEndKind, string> = {
  answer: 'ANSWER (no final action confirmed)', stopped: 'STOPPED', limit: 'NOT FINISHED', broke: 'BROKE OFF',
};

/** One piece stays on one line, so no words of a page or of the worker can stand there as a line of the program. */
const flat = (line: string): string => line.replace(/[\r\n\u2028\u2029\u0085\v\f]+/g, ' ');

/** What the agent reads: the answer first, then what shows it, what was done and where the tab stands now. `below`: the screen as it is now follows the report. */
export function report(r: MoonResult, on: 'tab' | 'phone' | 'PC' = 'tab', below = false): string {
  const page = on === 'tab' ? 'page' : on === 'PC' ? 'program' : 'phone';
  const claim = r.end === 'answer' ? r.answer : r.claim;
  return [
    r.end === 'answer' ? `${TITLE.answer}: check the ${below ? 'screen below' : on} before acting on any claim of success.` : `${TITLE[r.end]}: ${r.answer}`,
    r.handed?.length ? `Seen by the program: ${r.handed.join(' ')}` : '',
    claim || r.end === 'answer' ? `Worker said: ${JSON.stringify(claim)}` : '',
    r.shown ? `${r.end === 'answer' ? 'Cited text' : 'Shown by'}: ${quote(r.shown)}${r.shownAt && r.shownAt !== r.url ? ` (${r.shownAt})` : ''}` : '',
    r.said?.length ? `The ${page} then said: ${r.said.map(quote).join(' / ')}` : '',
    r.did.length ? `What was done: ${r.did.join('; ')}` : r.end === 'answer' ? 'No input steps recorded.' : '',
    on === 'tab' ? `The tab stands at ${r.url}` : `The ${on} shows ${(r.title || r.url).replace(/^PAGE /, '')}`,
  ].filter(Boolean).map(flat).join('\n');
}
