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
/** While an app comes up in front of the person, their screen names none: so many looks for its name. */
const FRONT_LOOKS = 8;

/** `refused`: Android has it not on a second screen; `elsewhere`: it came up in front of the person; `front`: the app it led on to;
 *  `stateUnknown`: a window shows, but the requested page could not be confirmed. */
export interface EntryOpened { opened?: string; front?: string; stateUnknown?: boolean; elsewhere?: string; nothing?: string; refused?: string }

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
  const pause = () => new Promise<void>((done) => { timers.set(done, LOOK_MS); });
  const held = async (): Promise<string | undefined> => {
    for (let look = 1; ; look++) {
      const now = await state().catch(() => undefined);
      if (!now || now.front || now.locked || !now.interactive || look === FRONT_LOOKS) return now?.front?.pkg;
      await pause();
    }
  };
  const top = () => display.call<{ package?: string; activity?: string }>('state', {}, { signal: step?.signal });
  const app = appOf(entry);
  // Android may move an app's one window to where it is started: what the person has open stays with them.
  if (app !== undefined && await held() === app) throw new WorkforceError('conflict', `${app} is open in front of the person right now, so it stays with them. I wait until they are done with it, or open it on their screen with screen "main" when they agree.`);
  const before = await top();
  const started = await start(adb, entry, step, display.id);
  if ('refused' in started) return { refused: started.refused };
  let shows: string | undefined;
  const enough = entry.kind === 'settings' ? STAYS : 1;
  // PhoneDisplay.state omits both fields on an empty screen. Empty strings mean a window whose app Android could not name.
  const empty = before.package === undefined && before.activity === undefined;
  const page = entry.kind === 'settings' || entry.kind === 'shortcut';
  const again = page && !empty && (!before.package || before.package === started.package);
  for (let look = 0, seen = 0, old = 0; look < LOOKS + seen + old; look++) {
    await pause();
    const now = await top();
    shows = now.package ?? (now.activity === undefined ? undefined : '');
    // A page can close itself and leave the old one there again. Only two known, different activities rule that out.
    const same = again && (!before.package || !before.activity || !now.activity || now.activity === before.activity);
    seen = shows === started.package && !same ? seen + 1 : 0;
    old = shows === started.package && same ? old + 1 : 0;
    if (seen === enough) return { opened: started.package };
    // Not asked whether it is in front of the person instead: what they opened there meanwhile would draw my steps to their screen.
    if (old === STAYS) return { opened: started.package, stateUnknown: true };
  }
  // A place has no app of its own: the person's home screen in front of them is theirs, not this one gone astray.
  if (app !== undefined && await held() === started.package) return { elsewhere: started.package };
  if (shows === '' || shows === started.package) return { opened: started.package, stateUnknown: true }; // it still changed at the last look
  return shows !== undefined && shows !== before.package ? { opened: started.package, front: shows } : { nothing: started.package };
}
