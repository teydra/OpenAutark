// The person's own Moonwalk job on the phone in their hand: they say in Autark's app what to do, Autark steps aside, and
// Moonwalk works the phone's apps while the bubble shows its step. ✕ there or Stop in Autark ends it, Pause gives the phone back.
// What is wrong before it runs (no words, no account, phone use off) goes to the caller while Autark is still in front.
// Owns: that start, and how the answer reaches the phone: in the bubble's open session, else one notice. The bubble leaves for it, both stand at the top of the screen.
// Never: works the screen itself (moon-work.ts), or takes another phone than the one that asked.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { moonwalkLimits, sessionOrder, withInstructions, type MoonwalkEnd, type MoonwalkEndKind } from '../../shared/model/moonwalk.ts';
import { moonLiveOf, type MoonHandle } from '../browser/moon-live.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { PHONE_READING } from '../moonwalk/job-steps.ts';
import { errorSpot, mayStart, shortId } from '../moonwalk/job-story.ts';
import { endOf, failedEnd, MOON_BUSY, personSeats } from '../moonwalk/person-end.ts';
import { withLateWords } from '../moonwalk/person-late.ts';
import { silence } from '../moonwalk/still-speaking.ts';
import { takeWarm } from '../moonwalk/warm.ts';
import { moonWords } from '../moonwalk/work.ts';
import type { AppPhones } from './app-driver.ts';
import { MOONWALK } from './bubble-input.ts';
import type { PhoneDriver, PhoneStepOptions } from './driver.ts';
import { appsOn, takeApp } from './moon-ahead.ts';
import { OWN_APP } from './old-app.ts';
import { PHONE_RULES } from './moon-rules.ts';
import { screenOf as readScreen } from './moon-run.ts';
import { workPhoneMoon, type MoonDriver } from './moon-work.ts';

type Screen = Pick<PhoneDriver, 'moon' | 'say' | 'key'> & Partial<Pick<AppPhones, 'holdMoon'>>;
/** What the person did on the phone while the job had it. */
interface Hand { paused: boolean; ended: boolean }

const YOURS = 'You paused it on the phone, so I stopped.';
const TITLES: Record<MoonwalkEndKind, string> = {
  answer: 'Moonwalk is done', stopped: 'Moonwalk stopped', limit: 'Moonwalk stopped', failed: 'Moonwalk could not do it',
};

/** The open bubble on the phone talks with the person and shows the answer itself. `earlier`: what they ordered in it before. */
export interface PhoneSession { earlier: readonly string[] }

/** Starts the job on the phone `device` and comes back at once; the promise ends with it (nobody but a test has to wait for it). */
export function startPhoneMoon(services: RuntimeServices, words: string, device: { id: string; name: string }, options: MoonLineOptions = {}, session?: PhoneSession): Promise<void> {
  const list = moonLiveOf(services);
  const order = session ? sessionOrder(session.earlier, words) : words.trim();
  const screen = mayStart(services, 'phone', () => {
    if (list.mine()) throw new WorkforceError('conflict', MOON_BUSY);
    moonWords(services, order);
    const there = screenOf(services, device.id);
    personSeats(services);
    return there;
  });
  const job = words.trim();
  let app = takeApp(services, device.id); // they named it, and the phone has it open or opening
  const live = list.begin({ job, phone: device.name, device: device.id, step: PHONE_READING });
  live.listen(); // the phone still opens: what they say meanwhile is kept for the job
  const hand: Hand = { paused: false, ended: false };
  const begins = (): string | undefined => { const first = app; app = undefined; return first; }; // what they add later goes on where the job stands
  const late = (): string => (hand.ended ? '' : live.late()); // ✕ on the phone is a stop too
  return withLateWords({ late, order: live.order, signal: live.signal }, order, (next) => work(services, screen, { job: next, id: device.id, app: begins() }, live, hand, options).catch((error: unknown) => {
    services.log.warn('moonwalk: the person\'s job on the phone ended early', { job: shortId(live.id), ...errorSpot(error) });
    live.story.broke(error);
    return failedEnd(services, error, { stopped: live.signal.aborted || hand.ended, yours: hand.paused ? YOURS : undefined });
  }), session?.earlier).then((end) => {
    live.end(live.signal.aborted && end.kind !== 'stopped' ? { kind: 'stopped', text: 'You stopped it.', did: end.did, ms: end.ms } : end);
    if (!session && !live.signal.aborted && !hand.ended) notice(services, device.id, end);
  });
}

/** The phone's screen, or why no job can work there now. */
function screenOf(services: RuntimeServices, id: string): Screen {
  const { phones } = services;
  if (services.devices.list().some((device) => device.id === id && device.commOnly)) throw new WorkforceError('forbidden', 'Agents are off on this phone. Turn them on in its settings, then Moonwalk can work here.');
  const use = phones?.useOf(id);
  if (!phones?.moon || !use) throw new WorkforceError('unavailable', 'This phone is not connected for phone use right now. Keep Autark open for a moment and try again.');
  if (use === 'off') throw new WorkforceError('unavailable', 'Phone use is off on this phone. Turn it on in its settings, then Moonwalk can work here.');
  return phones.moon;
}

async function work(services: RuntimeServices, screen: Screen, { job, id, app }: { job: string; id: string; app?: string }, live: MoonHandle, hand: Hand, options: MoonLineOptions): Promise<MoonwalkEnd> {
  const { signal } = live;
  const run = `moonwalk:${live.id}`;
  const release = screen.holdMoon?.(id, run);
  try {
    return await onPhone(services, screen, { job, id, app }, live, hand, options, { job: run, by: MOONWALK, signal });
  } finally { release?.(); }
}

async function onPhone(services: RuntimeServices, screen: Screen, { job, id, app }: { job: string; id: string; app?: string }, live: MoonHandle, hand: Hand, options: MoonLineOptions, step: PhoneStepOptions): Promise<MoonwalkEnd> {
  const { signal } = live;
  const phone = watched(screen, hand);
  // Too old, paused or switched off: said while Autark is still in front.
  const look = () => phone.moon!(id, { still: true }, step) as Promise<{ screen?: unknown }>;
  // A start from the floating bubble or by voice keeps the person's app, unlike the sheet in Autark.
  const aside = async (now: { screen?: unknown }): Promise<boolean> => {
    const own = OWN_APP.test(readScreen(now?.screen)?.pkg ?? '');
    if (own) await phone.key(id, 'home', step);
    return own;
  };
  const first = await look();
  // Where the job stays on that screen, this look is its first one too: no second way to the phone.
  let kept = app || await aside(first) ? undefined : first;
  const hands: typeof phone = { ...phone, moon: async (serial, args, at) => {
    const had = args.act ? undefined : kept;
    kept = undefined;
    return had ?? phone.moon!(serial, args, at);
  } };
  const yours = (): string | undefined => (hand.paused && !signal.aborted ? YOURS : undefined);
  const worked = await workPhoneMoon(services, {
    job: withInstructions(job, services.settings.get().moonwalk), phone: hands, serial: id, app, without: async () => { await aside(await look()); }, step, signal, story: live.story, payer: HUMAN_ID, ref: `moonwalk:${live.id}`,
    limits: moonwalkLimits(services.settings.get().moonwalk), onStep: live.step, last: () => '',
    onAsk: live.ask, listen: live.listen, parts: true, silence: () => silence(services, id), apps: () => appsOn(services, id),
  }, { plan: takeWarm(services, PHONE_RULES), ...options });
  return endOf(services, worked, yours());
}

/** Remembers why the phone refused a step: ✕ is the person's stop, Pause their hand on the phone. */
function watched(screen: Screen, hand: Hand): MoonDriver & Pick<Screen, 'key'> {
  const refused = (error: unknown): never => {
    if (error instanceof WorkforceError) {
      if (error.details?.paused === true) hand.paused = true;
      if (error.details?.ended === true) hand.ended = true;
    }
    throw error;
  };
  return {
    moon: (serial, args, step) => screen.moon!(serial, args, step).catch(refused),
    key: (serial, name, step) => screen.key(serial, name, step).catch(refused),
    say: (serial, line, buttons, step) => screen.say(serial, line, buttons, step).catch(refused),
  };
}

/** The person is in the app where the job ended, not in Autark: this one phone shows the answer. In Autark itself it stands in Moonwalk's line. */
function notice(services: RuntimeServices, id: string, end: MoonwalkEnd): void {
  services.bus.emit('notify', { kind: 'done', title: TITLES[end.kind], body: end.text.slice(0, 400), route: '#/chats', tag: 'moonwalk', to: 'phone', onlyDevice: id });
}
