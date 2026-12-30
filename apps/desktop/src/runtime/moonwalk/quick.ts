// The next press as a choice: a decision model gets the job and the things of the screen as a list and says which one comes next
// and how sure it is (OpenAI /v1/decisions). It writes nothing, so it answers in a fraction of the time a worker needs.
// A wrong press costs more than a slow one: one goes only where every sign says sure, everything else is the worker's step.
// The limits were set on 22 phone screens and then tried on others (29.12.2026). What the model never noticed there is two people
// with the same first name: it takes one of them and is sure, so the program looks for namesakes itself.
// Owns: the questions, the limits, and what the answers mean. Never: sends, waits or presses (ask-quick.ts, job.ts).

import type { MoonMove, MoonNow, MoonPage } from './types.ts';

export const QUICK_MODEL = 'gpt-6-luna';

/** From here on a press goes out: how sure the choice is, its share against the runner-up, and the two questions beside it. */
const SURE = { confidence: 0.6, share: 0.85, ready: 0.9, several: 0.1 };
/** The same for a box or pick that is off and stands in the job by its whole name: its neighbours on a form always get a part, "ready" came
 *  as 0.81 to 1.00 on one and the same page, and one press takes it back. "Without vanilla" names it too; there the model itself is not
 *  sure (0.2 to 0.3, 30.12.2026). */
const NAMED = { share: 0.7, ready: 0.75 };
/** For a move (MOVES): it presses nothing, and "ready" asks about presses. */
const MOVE = { confidence: 0.5, share: 0.6 };
/** Every box and pick that is off is asked for by itself as well, yes or no. Which of 27 things comes next swung from 0.26 to 0.79 on one page with the
 *  name of a browser tab, while yes or no stayed at 1.00 for the two the job wanted and 0.00 for the rest (30.12.2026). From `alone` on it is enough;
 *  below `beside` no box goes, however sure the choice is. From `asks` or `back` on the job holds every box (HOLDS). */
const WANTED = { alone: 0.9, beside: 0.5, asks: 0.3, back: 0.5 };
/** So many boxes and picks are asked for one by one; what is left over is the worker's. */
const MOST_WANTED = 24;
/** From here on the next press counts as one that cannot be taken back. */
const LAST_STEP = 0.5;
/** A screen with more things than this is the worker's. */
const MOST_THINGS = 150;
/** So many of the last steps say where the job stands. */
const DID_MOST = 12;

const OTHER = [
  { value: 'write', description: 'Text has to be written into a field first, or a search is the way.' },
  { value: 'unclear', description: 'Two or more people or things here fit the name in the JOB, and nothing says which one is meant.' },
  { value: 'finished', description: 'The JOB is done already, or the answer it asks for stands on this screen.' },
  { value: 'nothing', description: 'This is the wrong app or page for the JOB, or it has to be scrolled.' },
];

/** What a phone can do on every screen. Its orders are often just that: "out of here", "further down". */
const MOVES: { value: MoonMove; description: string }[] = [
  { value: 'back', description: 'One step back, out of this page or chat: the JOB asks to leave it, go back or close it.' },
  { value: 'home', description: 'To the home screen: the JOB asks for that, or to leave the app altogether.' },
  { value: 'down', description: 'Scroll down: the JOB asks for that, or what it names is not on this screen but further down in this list.' },
  { value: 'up', description: 'Scroll up: the JOB asks for that, or what it names stands further up in this list.' },
];
const moves = (page: Pick<MoonPage, 'apps' | 'pc'>): boolean => !!page.apps && !page.pc;
const WRONG_PLACE = { value: 'nothing', description: 'This is the wrong app or page for the JOB.' };

/** Questions of one request are answered independently of each other, so each one stands for itself. */
const PRESS = 'What comes next to get the JOB done? One press on this screen, or one of the last ones. A notice over the page is closed without agreeing to it.';
const BESIDE = [
  { type: 'predicate', name: 'final', instructions: 'The next press that gets the JOB done sends, posts, calls, pays, orders, books, deletes or agrees to something, so that it cannot simply be taken back.' },
  { type: 'predicate', name: 'several', instructions: 'The JOB names a person or thing, and two or more different entries on this screen fit that name equally well, so one would have to guess which is meant.' },
  { type: 'predicate', name: 'ready', instructions: 'One press on a button or row of this screen, with nothing written first, is the right next step for the JOB, and it is clear which one.' },
];
/** For the boxes: "is vibration on?" must not switch it on, and "card, no, cash" not choose the card. */
const HOLDS = [
  { type: 'predicate', name: 'asks', instructions: 'The JOB only asks a question, to be answered with words. It does not want anything on this screen set, chosen or filled in.' },
  { type: 'predicate', name: 'back', instructions: 'The JOB corrects itself: it names one thing and then takes it back or puts another in its place, as in "the red one, no, the blue one".' },
];
const wanted = (name: string): string => `To get the JOB done, "${name}" on this screen has to be switched on, and the JOB says so.`;

/** On a form several presses are right at once and text may come after them. Asked as above, the model is sure of none of them. */
const FORM = {
  press: PRESS.replace('done? ', 'done? Where several presses are left, the one the JOB names first. '),
  ready: 'One press on a button, row, box or pick of this screen is a right next step for the JOB, and it is clear which one. That is so while a box or pick the JOB names is not set yet, also when text is written later. It is not so when text has to be written before that press.',
};

const lineOf = (lines: readonly string[], n: number): string => lines.find((line) => new RegExp(`\\[(?:[a-z ]+ )?${n}\\b`).test(line)) ?? '';

/** The boxes and picks that are off, in the order of the page: the ones asked for one by one. */
const offOf = ({ order, kinds, names, state }: Pick<MoonPage, 'order' | 'kinds' | 'names' | 'state'>): number[] => order
  .filter((n) => /^(?:box|pick)$/.test(kinds[n] ?? '') && state[n] === 'off' && names[n]).slice(0, MOST_WANTED);

/** The request for this screen, or null where nothing on it can be chosen. `safe` takes secrets out of what goes to the model. */
export function quickBody({ job, look, page, did, last }: Pick<MoonNow, 'job' | 'look' | 'page' | 'did' | 'last'>, safe: (text: string) => string = String): Record<string, unknown> | null {
  const seen = new Set<string>();
  const things = page.order.filter((n) => {
    if (page.kinds[n] === 'field') return false;
    if (!page.names[n]) return true;
    const same = `${page.names[n]}|${lineOf(look.lines, n).replace(/\d{3,4}/g, '')}`; // one button drawn twice, as Reply above and below a mail
    return !seen.has(same) && !!seen.add(same);
  });
  if (!things.length || things.length > MOST_THINGS) return null;
  const describe = (n: number): string => {
    const own = page.names[n] || 'button without a name';
    const line = lineOf(look.lines, n).replace(/\[(?:[a-z ]+ )?\d{3,4} ?/g, '[').slice(0, 90);
    return safe(line && line !== `[${own}]` ? `${own} – in the line: ${line}` : own);
  };
  const off = offOf(page);
  const form = off.length > 0;
  const steps = did.slice(last?.did ?? 0);
  const other = moves(page) ? [...MOVES, ...OTHER.slice(0, -1), WRONG_PLACE] : OTHER;
  return {
    model: QUICK_MODEL,
    input: safe(`An assistant works ${page.apps ? (page.pc ? 'a window on a Windows PC' : 'an Android phone') : 'a web page in a browser'} for a person, one press at a time.
${last ? `BEFORE THIS JOB the person said: ${last.before.replaceAll('\n', ' / ')}
What was done then: ${did.slice(0, last.did).slice(-DID_MOST).join(', ') || 'nothing'}

Now they say something new, and only that is the JOB.
` : ''}JOB: ${last?.words ?? job}
DONE SO FAR for the JOB: ${steps.length ? steps.slice(-DID_MOST).join(', ') : 'nothing yet'}

THE SCREEN NOW, line by line. [923 Edit] is a button or row with its number, "field" takes text, "box" is on or off, "pick" is one of several:
${look.head}
${look.lines.join('\n')}`),
    questions: [
      { type: 'choice', name: 'press', instructions: form ? FORM.press : PRESS, choices: [...things.map((n) => ({ value: String(n), description: describe(n) })), ...other] },
      ...(form ? BESIDE.map((one) => (one.name === 'ready' ? { ...one, instructions: FORM.ready } : one)) : BESIDE),
      ...(form ? [...HOLDS, ...off.map((n) => ({ type: 'predicate', name: `on_${n}`, instructions: safe(wanted(page.names[n]!)) }))] : []),
    ],
  };
}

/** What the answers say. `n`, `move` or `app` (quick-app.ts) only where the step may go; `why` in a word where it may not, for the log. `sure`: 0 to 1. */
export interface QuickSaid { n?: number; move?: MoonMove; app?: string; sure?: number; why?: string }

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {});
const rate = (value: unknown): number => (typeof value === 'number' && value >= 0 && value <= 1 ? value : NaN);

/** Reads the answers to `quickBody`. A shape it does not know, a refusal and every doubt are the worker's step. */
export function quickSaid(answer: unknown, whole: Pick<MoonNow, 'job' | 'look' | 'page' | 'last'>): QuickSaid {
  const now = { ...whole, job: whole.last?.words ?? whole.job };
  const twin = (n: number): boolean => namesake(now, n) || (!!whole.last && namesake(whole, n));
  const { answers } = record(answer);
  const off = offOf(now.page);
  if (!Array.isArray(answers) || answers.length !== 1 + BESIDE.length + (off.length && HOLDS.length + off.length)) return { why: 'unreadable' };
  const [press, final, several, ready, ...rest] = answers.map(record);
  if (answers.some((one) => record(one).type === 'refusal')) return { why: 'refused' };
  const sure = rate(press.confidence);
  const chances = (Array.isArray(press.probabilities) ? press.probabilities : []).map((one) => rate(record(one).probability)).sort((a, b) => b - a);
  const share = chances.length > 1 ? chances[0] / (chances[0] + chances[1]) : NaN;
  if (typeof press.choice !== 'string' || [sure, share, rate(final.probability), rate(several.probability), rate(ready.probability)].some(Number.isNaN)) return { why: 'unreadable' };
  const [asks, back, ...yes] = rest.map((one) => rate(one.probability));
  const held = off.length > 0 && !(asks < WANTED.asks && back < WANTED.back); // an answer that is no number holds too
  const want = (n: number): number => yes[off.indexOf(n)] ?? 0;
  const n = Number(press.choice);
  if (!held && rate(several.probability) < SURE.several) {
    const sureOf = off.filter((one) => want(one) >= WANTED.alone && !rival(now, one, off.filter((other) => want(other) >= WANTED.beside))
      && (now.page.kinds[one] === 'pick' || rate(final.probability) < LAST_STEP) && !twin(one));
    const next = sureOf.includes(n) ? n : sureOf[0];
    if (next !== undefined) return { n: next, sure: want(next) };
  }
  if (OTHER.some((one) => one.value === press.choice)) return { sure, why: press.choice };
  const move = moves(now.page) && MOVES.find((one) => one.value === press.choice)?.value;
  if (move) return sure >= MOVE.confidence && share >= MOVE.share && rate(final.probability) < LAST_STEP ? { move, sure } : { sure, why: 'unsure' };
  if (!now.page.order.includes(n) || now.page.kinds[n] === 'field') return { sure, why: 'unreadable' };
  if (rate(final.probability) >= LAST_STEP) return { sure, why: 'last step' };
  const least = /^(?:box|pick)$/.test(now.page.kinds[n] ?? '') && now.page.state[n] === 'off' && named(now, n) ? NAMED : SURE;
  if (sure < SURE.confidence || share < least.share || rate(ready.probability) < least.ready || rate(several.probability) >= SURE.several) return { sure, why: 'unsure' };
  if (off.includes(n) && (held || want(n) < WANTED.beside || rival(now, n, []))) return { sure, why: held ? 'held' : 'unsure' };
  if (twin(n)) return { sure, why: 'namesake' };
  return { n, sure };
}

/** Whether another pick of the same group could be the one meant: it stands in the job by its name too, or is wanted as well. A group is
 *  the picks in lines that follow each other; a heading between them starts the next one. */
function rival({ job, look, page }: { job: string; look: Pick<MoonNow['look'], 'lines'>; page: Pick<MoonPage, 'order' | 'kinds' | 'names'> }, n: number, also: readonly number[]): boolean {
  if (page.kinds[n] !== 'pick') return false;
  let group: number[] = [];
  for (const line of look.lines) {
    const picks = [...line.matchAll(/\[pick (\d+)/g)].map((one) => Number(one[1]));
    if (!picks.length && group.includes(n)) break;
    group = picks.length ? [...group, ...picks] : [];
  }
  return group.includes(n) && group.some((one) => one !== n && (also.includes(one) || named({ job, page }, one)));
}

/** The words of a text, "Anna's" and "Annas" as "anna". */
const wordsOf = (text: string): string[] => (text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’]s)?/gu) ?? [])
  .map((word) => word.replace(/['’]s$/, '')).filter((word) => word.length > 2).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));

/** Whether the whole name of this thing stands in the job, and nothing else here has that name. German bends it: "die große Größe" is Groß. */
function named({ job, page }: { job: string; page: Pick<MoonPage, 'order' | 'kinds' | 'names'> }, n: number): boolean {
  const own = wordsOf(page.names[n] ?? '').join(' ');
  return !!own && new RegExp(` ${own.replaceAll(' ', '(?:e|e?[mnrs])? ')}(?:e|e?[mnrs])? `).test(` ${wordsOf(job).join(' ')} `)
    && !page.order.some((one) => one !== n && page.kinds[one] !== 'field' && wordsOf(page.names[one] ?? '').join(' ') === own);
}

/**
 * Whether something else on the screen could be meant just as well: in another line, with the words of the job the chosen thing
 * was taken for, or with one the job writes as a name. A thing whose whole name stands in the job, and only once here, is meant.
 */
export function namesake({ job, look, page }: { job: string; look: Pick<MoonNow['look'], 'lines'>; page: Pick<MoonPage, 'order' | 'kinds' | 'names'> }, n: number): boolean {
  const ordered = wordsOf(job);
  const asked = new Set(ordered);
  const names = new Set(wordsOf((job.match(/\p{Lu}[\p{L}\p{N}]*(?:['’]s)?/gu) ?? []).join(' ')));
  const own = wordsOf(page.names[n] ?? '');
  const shared = [...new Set(own)].filter((word) => asked.has(word));
  if (!shared.length) return false;
  const mine = lineOf(look.lines, n);
  const others = page.order.filter((one) => one !== n && page.kinds[one] !== 'field' && lineOf(look.lines, one) !== mine).map((one) => wordsOf(page.names[one] ?? ''));
  const whole = ` ${ordered.join(' ')} `.includes(` ${own.join(' ')} `) && !others.some((other) => other.join(' ') === own.join(' '));
  if (whole) return false;
  return others.some((other) => shared.every((word) => other.includes(word)) || shared.some((word) => names.has(word) && other.includes(word)));
}
