// Starts one Moonwalk job on a phone: for the agents' tool (moon-tool.ts) and for a person's own start, in the same words.
// Owns: how the job's steps reach the phone, which apps a job leaves alone, opening the app it begins in, the screen it leaves
// behind in the words of phone.ui_tree, and that ✕ in the phone's bubble ends the whole job as a stop of the person.
// Never: asks a person's yes, picks the phone, or runs on a second screen – the job works on the screen the person holds.

import { WorkforceError } from '../../shared/errors.ts';
import type { RuntimeServices } from '../contracts.ts';
import { MOON_STOPPED } from '../browser/moon-live.ts';
import { MoonTabPage } from '../browser/moon-page.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { savedLogins } from '../moonwalk/saved-logins.ts';
import { moonActive, moonSeats, moonWords, workJob, type MoonWork, type MoonWorked } from '../moonwalk/work.ts';
import { modeOf } from '../security/policy.ts';
import type { PhoneDriver, PhoneStepOptions } from './driver.ts';
import { MoonBubble } from './moon-bubble.ts';
import { MoonPhone, type MoonPhoneSide } from './moon-run.ts';
import { PHONE_RULES } from './moon-rules.ts';
import type { MoonScreen } from './moon-touch.ts';
import { NO_MOON, OWN_APP } from './old-app.ts';
import { DUMP_FORMAT, renderDump } from './uiautomator.ts';

/** `say` puts the job's step into the phone's bubble; a phone without one does the job just the same. */
export type MoonDriver = Pick<PhoneDriver, 'moon'> & Partial<Pick<PhoneDriver, 'say' | 'key' | 'gesture' | 'screenshot'>>;

export interface PhoneMoonWork extends Omit<MoonWork, 'page' | 'rules' | 'cut' | 'url' | 'startApp'> {
  phone: MoonDriver;
  serial?: string;
  /** The app to begin in, by the name under its icon. Without it: the one in front. */
  app?: string;
  /** The person gave this job: when `app` doesn't come up, this runs and the job goes on from what is in front. Without it the job ends there. */
  without?: () => Promise<void>;
  /** The one app the job may work in, by its package and name. Without it: every app but the ones no job works in. */
  only?: { id: string; name: string };
  /** Who the phone shows at work and what stops it (step.ts). `signal` above ends each step too. */
  step?: PhoneStepOptions;
  /** What the bubble says at the end; '' when it leaves with the job. */
  last?: (worked: MoonWorked) => string;
}

const OWN = 'this is Autark itself, where the person answers: a job touches nothing here';
const PERMISSION = 'the phone asks here for a permission or an installation: that is not the job\'s to decide, stop with x and say what it asks';
/** Android's own questions, which a job answers in Trust AI: what an app may do from now on, what gets installed, which password or connection is used. Some makers
 *  ask in apps of their own. What the system itself shows is here too: recording the screen is asked there. */
const PERMITS = /(?:^|\.)(?:permissioncontroller|packageinstaller|systemui|vpndialogs|credentialmanager|companiondevicemanager|certinstaller|permissionmanager)$|^com\.(?:lbe\.security\.miui|miui\.securitycenter|coloros\.securitypermission|samsung\.android\.(?:biometrics\.app\.setting|authfw))$/;

/** The person tapped ✕ on the phone: from then on it refuses every step of this run (app-driver.ts). */
const isEnded = (error: unknown): boolean => error instanceof WorkforceError && (error.details as { ended?: unknown } | undefined)?.ended === true;

/** The job's hands on one phone. `trust`: Trust AI, Android's own questions are read and answered like any app. `ended` hears when the person ended it there. */
export function phoneSide(work: Pick<PhoneMoonWork, 'phone' | 'serial' | 'only' | 'step' | 'signal'> & { trust?: boolean }, ended: () => void = () => {}): MoonPhoneSide {
  const { phone, serial, only, signal } = work;
  const step: PhoneStepOptions = { ...work.step, signal, screen: undefined };
  const heard = (error: unknown): never => {
    if (isEnded(error)) ended();
    throw error;
  };
  return {
    ...(phone.key && !only ? { home: () => phone.key!(serial, 'home', step).catch(heard) } : {}),
    // The app touches nothing when another app came in front or the phone turned since the look.
    ...(phone.gesture ? {
      gesture: (strokes, { pkg, width, height }) => phone.gesture!(serial, strokes, { pkg, locked: false, width, height }, step)
        .then(() => undefined, (error: unknown) => (error instanceof WorkforceError && error.code === 'conflict' ? error.message : heard(error))),
    } : {}),
    ...(phone.screenshot ? {
      picture: () => phone.screenshot!(serial, { ...step, bubble: undefined })
        .then(({ data, mime, width, height }) => ({ data: Buffer.from(data).toString('base64'), mime, width, height }), heard),
    } : {}),
    async step(args) {
      if (!phone.moon) throw new WorkforceError('unavailable', NO_MOON);
      if (args.act === 'open' && only && args.app?.toLowerCase() !== only.name.toLowerCase()) throw new WorkforceError('forbidden', `this job may only work in ${only.name}`);
      return phone.moon(serial, { ...args }, step).catch(heard);
    },
    closed(pkg) {
      if (OWN_APP.test(pkg)) return OWN;
      if (!work.trust && PERMITS.test(pkg)) return PERMISSION;
      return only && pkg !== only.id ? `this job may only work in ${only.name}` : undefined;
    },
  };
}

const CUT = { answer: 'An interrupted step may have taken effect. Look at the phone before trying again.', plain: 'The last step may still have reached the phone.' };
const ENDED = `${MOON_STOPPED} They tapped ✕ on the phone, so it takes no more steps for this task.`;

export interface PhoneMoonWorked extends MoonWorked {
  /** What stands on the phone after the job, as phone.ui_tree writes it. Null when nobody can say it or nobody may read it. */
  screen: string | null;
}

/** An empty field shows its hint, and the agent finds the field by it. */
function written({ nodes, width, height }: MoonScreen): string {
  const { text, count, truncated } = renderDump(nodes.map((node) => ({ ...node, desc: node.desc ?? node.hint })));
  return `${width}×${height} · ${count} elements${truncated ? ' (truncated)' : ''}. ${DUMP_FORMAT}\n${text}`;
}

/** Resolves when the job ended; rejects when it could not begin, the phone is away or the signal stopped it before its first look. */
export async function workPhoneMoon(services: RuntimeServices, work: PhoneMoonWork, options: MoonLineOptions = {}): Promise<PhoneMoonWorked> {
  const { phone, serial, app, without, only, step, onStep, last, ...rest } = work;
  moonActive(work.signal);
  moonWords(services, work.job, app ?? '');
  moonSeats(services);
  const there = new AbortController();
  const signal = AbortSignal.any([work.signal, there.signal]);
  const side = phoneSide({ ...work, signal, trust: modeOf(services.security) === 'trust' }, () => there.abort(new WorkforceError('cancelled', ENDED)));
  const bubble = new MoonBubble(phone, serial, step);
  let said: string | undefined;
  try {
    const hand = new MoonPhone(side);
    // One request opens the app and brings its first screen. Autark's app refuses before anything opens when it is too old or the
    // person paused it; behind a lock the app opens and the screen says so (moon-run.ts).
    const page = new MoonTabPage(hand.run, { apps: true, signal });
    const worked = await workJob(services, {
      logins: savedLogins(services, work.payer), ...rest, url: undefined, signal, page, rules: PHONE_RULES, cut: CUT,
      // An agent hears that its app is missing. A person's job goes on, like one that names none; ✕ and Stop still end it.
      ...(app ? { startApp: () => hand.start(app).catch((error: unknown) => {
        if (!without || signal.aborted) throw error;
        return without();
      }) } : {}),
      onStep: (said) => { bubble.tell(said); onStep?.(said); },
    }, options);
    // After a stop the person has the phone in hand: what stood there before says nothing any more.
    const left = signal.aborted ? null : hand.left;
    said = last?.(worked);
    return { ...worked, screen: left && written(left) };
  } catch (error) {
    moonActive(signal); // a stop while the app opens comes back in the phone line's words, not in the person's
    throw error;
  } finally {
    bubble.end(said);
  }
}
