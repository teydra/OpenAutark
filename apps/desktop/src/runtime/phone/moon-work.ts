// Starts one Moonwalk job on a phone: for the agents' tool (moon-tool.ts) and for a person's own start, in the same words.
// Owns: how the job's steps reach the phone, which apps a job leaves alone, opening the app it begins in, and that ✕ in the phone's
// bubble ends the whole job as a stop of the person.
// Never: asks a person's yes, picks the phone, or runs on a second screen – the job works on the screen the person holds.

import { WorkforceError } from '../../shared/errors.ts';
import type { RuntimeServices } from '../contracts.ts';
import { MOON_STOPPED } from '../browser/moon-live.ts';
import { MoonTabPage } from '../browser/moon-page.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { moonActive, moonSeats, moonWords, workJob, type MoonWork, type MoonWorked } from '../moonwalk/work.ts';
import type { PhoneDriver, PhoneStepOptions } from './driver.ts';
import { MoonBubble } from './moon-bubble.ts';
import { MoonPhone, type MoonPhoneSide } from './moon-run.ts';
import { PHONE_RULES } from './moon-rules.ts';
import { NO_MOON, OWN_APP } from './old-app.ts';

/** `say` puts the job's step into the phone's bubble; a phone without one does the job just the same. */
export type MoonDriver = Pick<PhoneDriver, 'moon' | 'open'> & Partial<Pick<PhoneDriver, 'say'>>;

export interface PhoneMoonWork extends Omit<MoonWork, 'page' | 'rules' | 'cut' | 'url' | 'send'> {
  phone: MoonDriver;
  serial?: string;
  /** The app to begin in, by the name under its icon. Without it: the one in front. */
  app?: string;
  /** The one app the job may work in, by its package and name. Without it: every app but the ones no job works in. */
  only?: { id: string; name: string };
  /** Who the phone shows at work and what stops it (step.ts). `signal` above ends each step too. */
  step?: PhoneStepOptions;
}

const OWN = 'this is Autark itself, where the person answers: a job touches nothing here';
const PERMISSION = 'the phone asks here for a permission or an installation: that is not the job\'s to decide, stop with x and say what it asks';
/** Android's own questions: what an app may do from now on, what gets installed, which password or connection is used. Some makers
 *  ask in apps of their own. What the system itself shows is here too: recording the screen is asked there. */
const PERMITS = /(?:^|\.)(?:permissioncontroller|packageinstaller|systemui|vpndialogs|credentialmanager|companiondevicemanager|certinstaller|permissionmanager)$|^com\.(?:lbe\.security\.miui|miui\.securitycenter|coloros\.securitypermission|samsung\.android\.(?:biometrics\.app\.setting|authfw))$/;

/** The app's words for a screen that shows it nothing. */
const NO_WINDOW = /no readable window/i;

/** The person tapped ✕ on the phone: from then on it refuses every step of this run (app-driver.ts). */
const isEnded = (error: unknown): boolean => error instanceof WorkforceError && (error.details as { ended?: unknown } | undefined)?.ended === true;

/** The job's hands on one phone. `ended` hears when the person ended it there. */
export function phoneSide(work: Pick<PhoneMoonWork, 'phone' | 'serial' | 'only' | 'step' | 'signal'>, ended: () => void = () => {}): MoonPhoneSide {
  const { phone, serial, only, signal } = work;
  const step: PhoneStepOptions = { ...work.step, signal, screen: undefined };
  const heard = (error: unknown): never => {
    if (isEnded(error)) ended();
    throw error;
  };
  return {
    async step(args) {
      if (!phone.moon) throw new WorkforceError('unavailable', NO_MOON);
      return phone.moon(serial, { ...args }, step).catch(heard);
    },
    async open(app) {
      if (only && app.toLowerCase() !== only.name.toLowerCase()) throw new WorkforceError('forbidden', `this job may only work in ${only.name}`);
      await phone.open(serial, { app, screen: 'main' }, step).catch(heard);
    },
    closed(pkg) {
      if (OWN_APP.test(pkg)) return OWN;
      if (PERMITS.test(pkg)) return PERMISSION;
      return only && pkg !== only.id ? `this job may only work in ${only.name}` : undefined;
    },
  };
}

const CUT = { answer: 'An interrupted step may have taken effect. Look at the phone before trying again.', plain: 'The last step may still have reached the phone.' };
const ENDED = `${MOON_STOPPED} They tapped ✕ on the phone, so it takes no more steps for this task.`;

/** Resolves when the job ended; rejects when it could not begin, the phone is away or the signal stopped it before its first look. */
export async function workPhoneMoon(services: RuntimeServices, work: PhoneMoonWork, options: MoonLineOptions = {}): Promise<MoonWorked> {
  const { phone, serial, app, only, step, onStep, ...rest } = work;
  moonActive(work.signal);
  moonWords(services, work.job, app ?? '');
  moonSeats(services);
  const there = new AbortController();
  const signal = AbortSignal.any([work.signal, there.signal]);
  const side = phoneSide({ ...work, signal }, () => there.abort(new WorkforceError('cancelled', ENDED)));
  const bubble = new MoonBubble(phone, serial, step);
  try {
    if (app) {
      // Whoever can't or may not do this says so before anything opens: an old app, a person who paused it, a phone that is away. Only a
      // screen with nothing to read, a game for one, may be over once the app is open.
      await side.step({}).catch((error) => { if (!(error instanceof Error && NO_WINDOW.test(error.message))) throw error; });
      moonActive(signal);
      await side.open?.(app);
    }
    const page = new MoonTabPage(new MoonPhone(side).run, { apps: true, signal });
    return await workJob(services, {
      // No permission for a final press: a phone's "no" can follow a touch that had its effect (moonwalk/job-state.ts).
      ...rest, url: undefined, send: undefined, signal, page, rules: PHONE_RULES, cut: CUT,
      onStep: (said) => { bubble.tell(said); onStep?.(said); },
    }, options);
  } catch (error) {
    moonActive(there.signal);
    throw error;
  } finally {
    bubble.end();
  }
}
