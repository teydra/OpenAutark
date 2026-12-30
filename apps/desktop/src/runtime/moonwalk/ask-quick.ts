// Who answers a quick press (quick.ts): GPT-6 Luna over OpenAI's /v1/decisions, first in the list for a press wherever the company
// has an OpenAI key for it. That address takes an API key only, a ChatGPT plan's login does not open it (OpenAI's docs, 29.12.2026).
// It can only make a job faster: no key, a refusal, a used-up budget or a late answer is null at once, and the next model in the
// list takes that same press. An answer that comes too late is dropped, so nothing is ever pressed twice.
// Owns: the account and its lock on paid use, the open connection, the time limit, the rest after a refusal, what it cost.
// Never: which thing is pressed or how sure is sure enough (quick.ts), a word of the screen in a log.

import https from 'node:https';
import type { Account, RouteDecision } from '../../shared/model/providers.ts';
import { entryModels, servesAuto, type ProviderEntries } from '../../shared/model/provider-entries.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { assertChargeAllowed, paidAllowed, workCause } from '../accounts/paid-lock.ts';
import type { RuntimeServices } from '../contracts.ts';
import { streamOver } from '../engines/http/base.ts';
import { endpointFor, HttpEngineError, postJson, type FetchFn } from '../engines/http/common.ts';
import { defaultPolicy, excludes } from '../routing/policies.ts';
import type { MoonLineOptions } from './ask.ts';
import { QUICK_MODEL, quickBody, quickSaid, type QuickSaid } from './quick.ts';
import { appQuestions, appSure, openable } from './quick-app.ts';
import type { MoonQuick } from './types.ts';

/** So long a press waits for this answer before the next model is asked. The usual answer takes 110 to 340 ms. */
const WAIT_MS = 400;
/** The first press of a job waits longer: its answer sometimes took just over 400 ms, and the next model needs two seconds for it. */
const FIRST_MS = 700;
/** The next model is asked at the same moment and goes as soon as its first word is there: this only ends the wait of a job that has neither. */
const BESIDE_MS = 1500;
/** A late request still ends by itself, so that its connection stays open and what it cost is booked. */
const REQUEST_MS = 3000;
/** So long after an answer its connection still counts as open: seen open after 110 s. */
const OPEN_MS = 100_000;
/** After so many late or failed answers the job goes on without. */
const LATE_MOST = 2;
/** Dollars per token read; answers cost nothing (OpenAI's price list, 29.12.2026). */
const TOKEN_USD = 1e-7;
const MODEL = { id: `openai:${QUICK_MODEL}`, provider: 'openai', model: QUICK_MODEL } as const;

/** One connection for all jobs: opening it takes half a second, an answer over an open one a seventh of a second. */
const open = streamOver(new https.Agent({ keepAlive: true }));

interface Rest { tries: number; until: number }
const resting = new WeakMap<RuntimeServices, Map<string, Rest>>();
/** While its connection is being opened a press does not wait for it, the next model takes that one. */
const warming = new WeakSet<RuntimeServices>();
const answeredAt = new WeakMap<RuntimeServices, number>();

/** Whether a key is open for the quick press. Kept to other uses in settings.json, it is once its entry names this model. Named without
 *  uses the model does this and nothing else by itself: with `decision` every small helper call could go to the key too. */
const opens = (account: Account, entries: ProviderEntries | undefined): boolean => servesAuto(account, entries, 'decision', QUICK_MODEL)
  || servesAuto(account, entries, 'work', QUICK_MODEL) || entryModels(entries?.[account.id]).some(({ id, uses }) => id === QUICK_MODEL && !uses?.length);

/** The key a press may go to now, asked again for every one: a setting can change while a job runs. */
export function quickAccount(s: RuntimeServices): Account | undefined {
  try {
    if (excludes(defaultPolicy(s)?.avoid ?? [], MODEL)) return undefined;
    const now = s.clock.now();
    const { providers } = s.settings.get();
    return s.accounts.candidates('openai', QUICK_MODEL).find((account) => new URL(endpointFor(account)).hostname === 'api.openai.com'
      && opens(account, providers)
      && (paidAllowed(s.settings) || !workCause(account, now, QUICK_MODEL))
      && (resting.get(s)?.get(account.id)?.until ?? 0) <= now);
  } catch { return undefined; }
}

async function keyOf(s: RuntimeServices, account: Account): Promise<string> {
  const key = await s.accounts.apiKey(account.id);
  const current = s.accounts.get(account.id);
  if (!key || !current?.enabled || current.baseUrl !== account.baseUrl || current.secretId !== account.secretId) throw new Error('The connection changed.');
  assertChargeAllowed(s.settings, current, 'helper call', { now: s.clock.now(), model: QUICK_MODEL, work: true });
  return key;
}

/** Opens the connection before the first press needs it, with a request that costs nothing. Without a key it does nothing. */
export function warmQuick(s: RuntimeServices, fetch: FetchFn = open): void {
  const account = quickAccount(s);
  if (!account || warming.has(s) || performance.now() - (answeredAt.get(s) ?? -OPEN_MS) < OPEN_MS) return;
  warming.add(s);
  void (async () => {
    const response = await fetch(`${endpointFor(account)}/models/${QUICK_MODEL}`, {
      method: 'GET', headers: { Authorization: `Bearer ${await keyOf(s, account)}` }, redirect: 'error', signal: AbortSignal.timeout(REQUEST_MS),
    });
    await response.text(); // read to its end, else the connection is not free again
    answeredAt.set(s, performance.now());
  })().catch(() => {}).finally(() => { warming.delete(s); }); // what is wrong with the key, the first press shows
}

/** One request to its end, whoever still waits for it: its cost is told, and a refusal lets the key rest. */
export async function decide(s: RuntimeServices, account: Account, body: Record<string, unknown>, signal: AbortSignal, { onUsage, fetch = open }: Pick<QuickOptions, 'onUsage' | 'fetch'> = {}): Promise<unknown> {
  try {
    const headers = { Authorization: `Bearer ${await keyOf(s, account)}` };
    const response = await postJson(fetch, `${endpointFor(account)}/decisions`, headers, body, AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]));
    const answer = await response.json() as { usage?: { input_tokens?: unknown } } | null;
    answeredAt.set(s, performance.now());
    const tokens = answer?.usage?.input_tokens;
    if (typeof tokens === 'number' && tokens > 0) onUsage?.({ account, route: routeOf(account), usage: { inputTokens: tokens, outputTokens: 0, costUsd: tokens * TOKEN_USD } });
    resting.get(s)?.delete(account.id);
    return answer;
  } catch (error) {
    rest(s, account, error);
    throw error;
  }
}

export interface QuickOptions {
  onUsage?: MoonLineOptions['onUsage'];
  /** The apps on the phone it works on, by the names under their icons. */
  apps?: () => readonly string[];
  /** Takes stored secrets out of what goes to the model. */
  safe?: (text: string) => string;
  /** The log of the job it presses for. */
  log?: Pick<RuntimeServices['log'], 'info'>;
  /** Tests: the request itself, and how long a press waits for it. */
  fetch?: FetchFn;
  waitMs?: number;
}

/** The quick presses of one job, on a phone, a PC or a web page. */
export function quickAsker(s: RuntimeServices, options: QuickOptions = {}): MoonQuick {
  const { waitMs, log = s.log } = options;
  const pressed = new Set<string>();
  let first = true;
  let late = 0;
  let words: string | undefined;

  return async ({ job, look, page, did, last, signal, beside }) => {
    if (words !== last?.words) late = 0; // a new order gets its own tries
    words = last?.words;
    if (late >= LATE_MOST || signal.aborted) return null;
    const account = quickAccount(s);
    const body = account && quickBody({ job, look, page, did, last }, options.safe);
    if (!account || !body) return null;
    const apps = openable({ job, look, page, did, last }, options.apps?.() ?? []);
    const questions = [...body.questions as unknown[], ...appQuestions(apps)];
    if (warming.has(s) && !beside) {
      log.info('moonwalk quick passed on', { model: QUICK_MODEL, asked: 0, why: 'opening' });
      return null;
    }
    const from = performance.now();
    const most = waitMs ?? (beside ? BESIDE_MS : first ? FIRST_MS : WAIT_MS);
    first = false;
    let timer: NodeJS.Timeout | undefined;
    const tooLate = new Promise<QuickSaid>((done) => { timer = setTimeout(() => done({ why: 'late' }), most); });
    const said = await Promise.race([
      decide(s, account, { ...body, questions }, signal, options).then((answer) => {
        const { answers } = (answer ?? {}) as { answers?: unknown };
        if (!apps.length || !Array.isArray(answers) || answers.length !== questions.length) return quickSaid(answer, { job, look, page, last });
        const own = questions.length - apps.length - 1;
        const said = quickSaid({ answers: answers.slice(0, own) }, { job, look, page, last });
        return said.n === undefined && said.why !== 'refused' ? appSure(answers.slice(own), apps) ?? said : said;
      }, (): QuickSaid => ({ why: 'failed' })),
      tooLate,
    ]);
    clearTimeout(timer);
    const ms = Math.round(performance.now() - from);
    const screen = `${said.n ?? said.move ?? said.app}\n${last?.did ?? 0}\n${look.head}\n${look.lines.join('\n')}`;
    // The same press on the same screen a second time led nowhere the first time.
    const why = said.why ?? (pressed.has(screen) ? 'again' : undefined);
    if (why === 'failed' || (why === 'late' && !beside)) late += 1;
    if ((said.n === undefined && !said.move && !said.app) || why) {
      log.info('moonwalk quick passed on', { model: QUICK_MODEL, asked: ms, ...(said.sure === undefined ? {} : { sure: said.sure }), why });
      return null;
    }
    pressed.add(screen);
    return { ...(said.app ? { app: said.app } : said.move ? { move: said.move } : { n: said.n }), model: QUICK_MODEL, asked: ms, sure: said.sure };
  };
}

/** After a refusal by the provider the key rests, longer each time, so that a wrong key or a used-up budget costs no press anything. The account's own
 *  state stays as it is: a key can be good for everything else and closed for this one address. */
function rest(s: RuntimeServices, account: Account, error: unknown): void {
  if (!(error instanceof HttpEngineError) || error.data.code === 'cancelled' || error.data.details?.unreachable) return; // a lost connection says nothing about the key
  const { code, retryAfterMs } = error.data;
  const all = resting.get(s) ?? new Map<string, Rest>();
  const tries = (all.get(account.id)?.tries ?? 0) + 1;
  const wait = againIn(tries, PACE.work, retryAfterMs);
  all.set(account.id, { tries, until: s.clock.now() + wait });
  resting.set(s, all);
  s.log.warn('moonwalk quick press rests', { account: account.id, code, wait });
}

function routeOf(account: Account): RouteDecision {
  return { modelId: MODEL.id, engine: 'openai', accountId: account.id, effort: 'none', category: 'moonwalk', reason: 'moonwalk', by: 'rules', alternatives: [] };
}
