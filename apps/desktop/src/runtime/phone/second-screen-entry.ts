// Opens a listed entry (a settings page, an app's shortcut, the home screen) on an agent's second screen. ADB starts it there by the
// screen's number and says only that Android took the start; the helper on the phone then says what really shows there.
// Owns: that start and the look after it. Never: chooses the screen or falls back to the person's (second-screen.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import type { AdbPhone } from './adb.ts';
import type { PhoneEntry, PhoneState, PhoneStepOptions } from './driver.ts';
import type { PhoneDisplay } from './second-screen-helper.ts';

const LOOK_MS = 250;
const LOOKS = 20;
/** A settings page may close itself after it came up (developer options that are off): it has to be there at so many looks in a row. */
const STAYS = 5;

/** `refused`: Android has it not on a second screen; `elsewhere`: it came up in front of the person; `front`: the app it led on to. */
export interface EntryOpened { opened?: string; front?: string; elsewhere?: string; nothing?: string; refused?: string }

export interface EntryDeps {
  display: Pick<PhoneDisplay, 'call' | 'id'>;
  start: AdbPhone['startEntry'];
  /** The phone as adb names it. */
  adb: string;
  /** The person's own screen. */
  state(): Promise<PhoneState>;
  timers: Timers;
  step?: PhoneStepOptions;
}

/** The app an entry shows, as far as the list says it. */
const appOf = (entry: PhoneEntry): string | undefined => (entry.kind === 'place' ? undefined : entry.kind === 'settings' ? entry.page : entry.package);

export async function openEntry(entry: PhoneEntry, { display, start, adb, state, timers, step }: EntryDeps): Promise<EntryOpened> {
  if (display.id === undefined) return { refused: 'The second screen did not say its number.' };
  const held = async (): Promise<string | undefined> => (await state().catch(() => undefined))?.front?.pkg;
  const top = async (): Promise<string | undefined> => (await display.call<{ package?: string }>('state', {}, { signal: step?.signal })).package;
  const app = appOf(entry);
  // Android may move an app's one window to where it is started: what the person has open stays with them.
  if (app !== undefined && await held() === app) throw new WorkforceError('conflict', `${app} is open in front of the person right now, so it stays with them. I wait until they are done with it, or open it on their screen with screen "main" when they agree.`);
  const before = await top();
  const started = await start(adb, entry, step, display.id);
  if ('refused' in started) return { refused: started.refused };
  let shows: string | undefined;
  const enough = entry.kind === 'settings' ? STAYS : 1;
  for (let look = 0, seen = 0; look < LOOKS + seen; look++) {
    await new Promise<void>((done) => { timers.set(done, LOOK_MS); });
    shows = await top();
    seen = shows === started.package ? seen + 1 : 0;
    if (seen === enough) return { opened: started.package };
  }
  if (await held() === started.package) return { elsewhere: started.package };
  return shows !== undefined && shows !== before ? { opened: started.package, front: shows } : { nothing: started.package };
}
