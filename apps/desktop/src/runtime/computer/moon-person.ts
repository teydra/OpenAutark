// The person's own Moonwalk job in the programs of their PC: they say what to do, it works the window in front of them or opens
// the program the job names, and they watch, add a word, stop or take over. Their mouse always goes first (moon-side.ts).
// What is wrong before it runs (no words, no account, one is running) goes to the caller at once.
// Owns: that start, and the short look they get before something is sent or deleted.
// Never: works a window itself (moon-work.ts), or decides between browser and PC (moon-place.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { moonwalkLimits, type MoonwalkEnd } from '../../shared/model/moonwalk.ts';
import { moonLiveOf, type MoonHandle } from '../browser/moon-live.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { errorSpot, mayStart, shortId } from '../moonwalk/job-story.ts';
import { endOf, failedEnd, MOON_BUSY, personSeats, talksWith, type MoonOrdered } from '../moonwalk/person-end.ts';
import { withLateWords } from '../moonwalk/person-late.ts';
import { PC_PLACE, silence } from '../moonwalk/still-speaking.ts';
import { takeWarm } from '../moonwalk/warm.ts';
import { moonWords } from '../moonwalk/work.ts';
import { takeAhead } from './moon-ahead.ts';
import { personCaller, takeGlance } from './moon-early.ts';
import { beginsIn, computerFor } from './moon-place.ts';
import { PC_RULES } from './moon-rules.ts';
import { workPcMoon, type PcMoonComputer } from './moon-work.ts';

export const PC_READING = 'looking at the window';

/** Starts the job and comes back at once; the promise ends with it (nobody but a test has to wait for it). */
export function startPcMoon(services: RuntimeServices, words: string, options: MoonLineOptions & MoonOrdered & { computer?: PcMoonComputer; begun?: MoonHandle } = {}): Promise<void> {
  const { computer: given, begun, ...line } = options;
  const list = moonLiveOf(services);
  const computer = mayStart(services, 'pc', () => {
    const hands = given ?? working(services);
    if (!begun && list.mine()) throw new WorkforceError('conflict', MOON_BUSY);
    moonWords(services, words);
    personSeats(services);
    return hands;
  });
  const job = words.trim();
  const live = begun ?? list.begin({ job, program: '', step: PC_READING });
  live.program('');
  live.listen(); // opening the program takes seconds: what they say meanwhile is kept for the job
  const at: At = {};
  return withLateWords(live, job, (order) => work(services, computer, order, at, live, line).catch((error: unknown) => {
    services.log.warn('moonwalk: the person\'s job on the PC ended early', { job: shortId(live.id), ...errorSpot(error) });
    live.story.broke(error);
    return failedEnd(services, error, { stopped: live.signal.aborted });
  })).then(live.end);
}

/** The window the last order ended in: the next one begins there. */
interface At { window?: number }

/** The hands on this PC, or why there are none now. */
function working(services: RuntimeServices): PcMoonComputer {
  const computer = computerFor(services);
  if (!computer?.canControl()) throw new WorkforceError('unavailable', 'Moonwalk can\'t work in the programs of this PC. It can in the browser.');
  return computer;
}

async function work(services: RuntimeServices, computer: PcMoonComputer, job: string, at: At, live: MoonHandle, { alone, ...line }: MoonLineOptions & MoonOrdered): Promise<MoonwalkEnd> {
  const ahead = takeAhead(services);
  const worked = await workPcMoon(services, {
    computer, caller: personCaller(), early: () => takeGlance(services), asked: true, live, window: at.window, ahead, app: ahead?.name ?? beginsIn(job), // not first a look at what happens to be in front of them
    motion: 'instant', job, signal: live.signal, story: live.story, payer: HUMAN_ID, ref: `moonwalk:${live.id}`, limits: moonwalkLimits(services.settings.get().moonwalk?.model),
    onStep: live.step, ...talksWith(live, alone), silence: () => silence(services, PC_PLACE),
  }, { plan: takeWarm(services, PC_RULES), ...line });
  at.window = worked.window;
  return endOf(services, worked);
}
