// The person's own Moonwalk job: they say what to do, it works in a tab of their side panel, and they watch, stop or go on.
// No agent and no turn stands behind it. What is wrong before it runs (no words, no account, one is running) goes to the
// caller at once; how it goes on and ends stands in the list of running jobs (moon-live.ts).
// Owns: which tab it takes, the wait until the person's hand is off it, its limits, and its end in a person's words.
// Never: works the page itself (moon-work.ts), asks for an approval, or puts the person's words into a web address.

import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import type { MoonwalkEnd, MoonwalkEndKind, MoonwalkStart } from '../../shared/model/moonwalk.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import type { MoonResult } from '../moonwalk/job-result.ts';
import { openingStep, readingStep } from '../moonwalk/job-steps.ts';
import { sitesIn } from '../moonwalk/job-text.ts';
import { personGate } from './moon-gate.ts';
import { moonLiveOf, type MoonHandle } from './moon-live.ts';
import { sideMoon } from './moon-side.ts';
import { moonSafe, moonSeats, moonStart, workMoon, type MoonWorked } from './moon-work.ts';
import type { SideCaller } from './side.ts';

/** Without a tab and without a site in the job's words it begins here. The words themselves never go into the address. */
export const MOON_HOME = 'https://www.google.com/';
/** The person watches and can stop at any time, so their job gets more room than an agent's. */
export const PERSON_LIMITS = { calls: 30, dollars: 0.25, seconds: 240 } as const;
/** They have just clicked Start in that very tab: so long the job waits for their hand to leave it. */
const HAND_WAIT_MS = 4000;
const HAND_LOOK_MS = 400;

const YOURS = 'You used the page yourself, so I stopped.';
const KINDS: Record<MoonResult['end'], MoonwalkEndKind> = {
  answer: 'answer', done: 'answer', ready: 'ready', stopped: 'stopped', limit: 'limit', broke: 'failed',
};

export interface PersonMoonOptions extends MoonLineOptions {
  /** Opens a tab of the person's panel at this address and gives its id (rpc/handlers/side-view.ts openInPane). */
  openTab: (url: string) => Promise<string | undefined>;
  wait?: (ms: number) => Promise<void>;
}

/** Starts the job and comes back at once; the promise ends with it (nobody but a test has to wait for it). */
export function startPersonMoon(services: RuntimeServices, args: MoonwalkStart, options: PersonMoonOptions): Promise<void> {
  const list = moonLiveOf(services);
  if (list.mine()) throw new WorkforceError('conflict', 'Moonwalk is already working for you. Stop that job first.');
  const url = moonStart(services, args);
  moonSeats(services);
  const job = args.job.trim();
  const own = args.tab === undefined;
  const start = url ?? (own ? homeOf(services, job) : undefined);
  const live = list.begin({ job, tab: args.tab, step: start ? openingStep(start) : readingStep('') });
  return work(services, { job, start, tab: args.tab }, live, options).then(live.end, (error: unknown) => {
    services.log.warn('moonwalk: the person\'s job ended early', { error: error instanceof Error ? error.message : String(error) });
    live.end(failed(services, error, live.signal));
  });
}

/** The first site the job names, else a search page with nothing typed yet. */
function homeOf(services: RuntimeServices, job: string): string {
  for (const site of sitesIn(job)) {
    try { return moonStart(services, { job, url: `https://${site}/` }) ?? MOON_HOME; } catch { /* closed to Moonwalk: the search page */ }
  }
  return MOON_HOME;
}

async function work(services: RuntimeServices, job: { job: string; start?: string; tab?: string }, live: MoonHandle, options: PersonMoonOptions): Promise<MoonwalkEnd> {
  const { openTab, wait = pause, ...line } = options;
  const { signal } = live;
  let { tab, start } = job;
  if (tab === undefined) {
    tab = await openTab(start ?? MOON_HOME);
    if (!tab) throw new WorkforceError('unavailable', 'The browser opened no tab for this job.');
    live.tab(tab);
    start = undefined; // the tab opened there and has loaded
  }
  const caller: SideCaller = { services, agent: { id: HUMAN_ID, name: 'Moonwalk' }, conversationId: undefined, person: true };
  const hand = { theirs: false };
  const run = afterHand(sideMoon(caller, { tab, space: GLOBAL_SPACE }, { onTab: live.tab }), hand, signal, wait);
  const worked = await workMoon(services, {
    job: job.job, url: start, signal, run, gate: personGate(services), payer: HUMAN_ID, ref: `moonwalk:${live.id}`,
    limits: PERSON_LIMITS, onStep: live.step,
  }, line);
  return endOf(services, worked, hand.theirs && !signal.aborted);
}

/** Before the job has begun it waits for the person's hand; once it works, their hand on the page ends it. */
function afterHand(run: MoonRun, hand: { theirs: boolean }, signal: AbortSignal, wait: (ms: number) => Promise<void>): MoonRun {
  let begun = false;
  return async (call) => {
    for (let waited = 0; ; waited += HAND_LOOK_MS) {
      try {
        const answer = await run(call);
        if (call.op === 'look') begun = true;
        return answer;
      } catch (error) {
        if (!(error instanceof WorkforceError) || error.code !== 'conflict' || call.op === 'end') throw error;
        if (begun || waited >= HAND_WAIT_MS || signal.aborted) { hand.theirs = true; throw error; }
        await wait(HAND_LOOK_MS);
      }
    }
  };
}

function endOf(services: RuntimeServices, { result: r, dollars }: MoonWorked, theirs: boolean): MoonwalkEnd {
  const safe = (value: string): string => moonSafe(services, value);
  return {
    kind: theirs ? 'stopped' : KINDS[r.end],
    text: theirs ? YOURS : safe(r.plain ?? r.answer),
    ...(r.shown && !theirs ? { quote: safe(r.shown) } : {}),
    did: r.did.map(safe),
    ...(r.url ? { url: safe(r.url) } : {}),
    ms: r.ms,
    ...(dollars > 0 ? { dollars } : {}), // a plan or a free model has no price to show
    ...(theirs ? { yours: true } : {}),
  };
}

/** It never got to work: the stop, a tab that is gone, or the person's hand that stayed on the page. */
function failed(services: RuntimeServices, error: unknown, signal: AbortSignal): MoonwalkEnd {
  const theirs = error instanceof WorkforceError && error.code === 'conflict' && !signal.aborted;
  const text = signal.aborted ? 'You stopped it.' : moonSafe(services, error instanceof Error ? error.message : String(error));
  return { kind: signal.aborted || theirs ? 'stopped' : 'failed', text, did: [], ms: 0, ...(theirs ? { yours: true } : {}) };
}

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
