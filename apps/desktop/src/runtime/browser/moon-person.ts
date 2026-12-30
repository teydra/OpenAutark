// The person's own Moonwalk job: they say what to do, it works in a tab of their side panel, and they watch, stop or go on.
// No agent and no turn stands behind it. What is wrong before it runs (no words, no account, one is running) goes to the
// caller at once; how it goes on and ends stands in the list of running jobs (moon-live.ts).
// Owns: which tab it takes and the wait until the person's hand is off it. Its end in a person's words: moonwalk/person-end.ts.
// Never: works the page itself (moon-work.ts), asks for an approval, or puts the person's words into a web address.

import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import { moonwalkLimits, moonwalkSpeed, withInstructions, type MoonwalkEnd, type MoonwalkStart } from '../../shared/model/moonwalk.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { openingStep, readingStep } from '../moonwalk/job-steps.ts';
import { sitesIn } from '../moonwalk/job-text.ts';
import { errorSpot, mayStart, shortId } from '../moonwalk/job-story.ts';
import { endOf, failedEnd, MOON_BUSY, personSeats } from '../moonwalk/person-end.ts';
import { withLateWords } from '../moonwalk/person-late.ts';
import { personGate } from './moon-gate.ts';
import { moonLiveOf, type MoonHandle } from './moon-live.ts';
import { sideMoon } from './moon-side.ts';
import { moonStart, workMoon } from './moon-work.ts';
import type { SideCaller } from './side.ts';

/** Without a tab and without a site in the job's words it begins here. The words themselves never go into the address. */
export const MOON_HOME = 'https://www.google.com/';
/** They have just clicked Start in that very tab: so long the job waits for their hand to leave it. */
const HAND_WAIT_MS = 4000;
const HAND_LOOK_MS = 400;

const YOURS = 'You used the page yourself, so I stopped.';

export interface PersonMoonOptions extends MoonLineOptions {
  /** Opens a tab of the person's panel at this address and gives its id (rpc/handlers/side-view.ts openInPane). */
  openTab: (url: string) => Promise<string | undefined>;
  wait?: (ms: number) => Promise<void>;
  /** The job stands in the list already (computer/moon-start.ts). */
  begun?: MoonHandle;
}

/** Starts the job and comes back at once; the promise ends with it (nobody but a test has to wait for it). */
export function startPersonMoon(services: RuntimeServices, args: MoonwalkStart, options: PersonMoonOptions): Promise<void> {
  const list = moonLiveOf(services);
  const url = mayStart(services, 'browser', () => {
    if (!options.begun && list.mine()) throw new WorkforceError('conflict', MOON_BUSY);
    const page = moonStart(services, args);
    personSeats(services);
    return page;
  });
  const job = args.job.trim();
  const own = args.tab === undefined;
  const start = url ?? (own ? homeOf(services, job) : undefined);
  const step = start ? openingStep(start) : readingStep('');
  const live = options.begun ?? list.begin({ job, tab: args.tab, step });
  live.step(step);
  live.listen(); // the page still opens: what they say meanwhile is kept for the job
  const hand = { theirs: false };
  const at: At = { start, tab: args.tab };
  return withLateWords(live, job, (order) => work(services, order, at, live, hand, options).catch((error: unknown) => {
    services.log.warn('moonwalk: the person\'s job ended early', { job: shortId(live.id), ...errorSpot(error) });
    live.story.broke(error);
    return failedEnd(services, closedTab(error), { stopped: live.signal.aborted, yours: hand.theirs ? YOURS : undefined });
  })).then(live.end);
}

/** Where an order begins. The next one goes on in the tab of the last, on the page that stands there. */
interface At { start?: string; tab?: string }

/** The first site the job names, else a search page with nothing typed yet. */
function homeOf(services: RuntimeServices, job: string): string {
  for (const site of sitesIn(job)) {
    try { return moonStart(services, { job, url: `https://${site}/` }) ?? MOON_HOME; } catch { /* closed to Moonwalk: the search page */ }
  }
  return MOON_HOME;
}

async function work(services: RuntimeServices, job: string, at: At, live: MoonHandle, hand: { theirs: boolean }, options: PersonMoonOptions): Promise<MoonwalkEnd> {
  const { openTab, wait = pause, begun: _begun, ...line } = options;
  const { signal } = live;
  let { start } = at;
  at.start = undefined;
  if (at.tab === undefined) {
    at.tab = await Promise.race([openTab(start ?? MOON_HOME), stopped(signal)]);
    if (!at.tab) throw new WorkforceError('unavailable', 'The browser opened no tab for this job.');
    live.tab(at.tab);
    start = undefined; // the tab opened there and has loaded
  }
  const caller: SideCaller = { services, agent: { id: HUMAN_ID, name: 'Moonwalk' }, conversationId: undefined, person: true };
  const run = afterHand(sideMoon(caller, { tab: at.tab, space: GLOBAL_SPACE }, { onTab: (id) => { at.tab = id; live.tab(id); } }), hand, signal, wait);
  const own = services.settings.get().moonwalk; // read as each job starts: a change counts from the next one
  const worked = await workMoon(services, {
    job: withInstructions(job, own), url: start, signal, run, gate: personGate(services), story: live.story, payer: HUMAN_ID, ref: `moonwalk:${live.id}`,
    limits: moonwalkLimits(own), human: moonwalkSpeed(own) === 'deliberate', onStep: live.step,
    onAsk: live.ask, listen: live.listen, parts: true,
  }, line);
  return endOf(services, worked, hand.theirs && !signal.aborted ? YOURS : undefined);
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

/** The browser names the tab by its id; the person knows it only as the one they closed. */
const closedTab = (error: unknown): unknown => (error instanceof Error && /^There is no side-browser tab /.test(error.message) ? new Error('This tab was closed.') : error);

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/** Rejects at the person's Stop: a slow page that still opens does not hold their job. */
const stopped = (signal: AbortSignal): Promise<never> => new Promise((_done, stop) => {
  if (signal.aborted) stop(signal.reason);
  else signal.addEventListener('abort', () => { stop(signal.reason); }, { once: true });
});
