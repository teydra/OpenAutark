// The first start on a device without a company, and the menu that stands there until there is one: which of its screens
// this window shows (home-model.ts), what the person pressed here, and the steps between them. Asks My ID once a screen
// needs it; until the answer is here no question is drawn, so the wrong first one never flashes up.
// Owns: the press and the typed name while the window is open. Never: the rules
// (home-model.ts), the calls (shell/my-id/state.ts) or rendering (HomeCards.tsx, HomeMenu.tsx).

import { signal } from '@preact/signals';
import { userHomes } from '../../shared/model/my-id.ts';
import { platform } from '../lib/platform.ts';
import { settings } from '../lib/store.ts';
import { myIdHere } from '../shell/my-id/door.ts';
import { leaveRequest, myId, myIdUnread, useMyId } from '../shell/my-id/state.ts';
import { phoneHome } from './phone-home.ts';
import { homeStage, isHome, type HomePress, type HomeStage } from './home-model.ts';

const pressed = signal<HomePress | undefined>(undefined);
/** What was typed on "Create a new user": Back and forth keeps it, a new window does not. */
export const typedUser = signal<{ name: string; photo?: string }>({ name: '' });
/** The chosen picture is being made small. It goes on after Back, so the card that opens again waits for it too. */
export const photoReading = signal(false);

/** Not once the setup is done: from then on the folder is a company, also while My ID still tells the older state. On a phone the
 *  app says it (phone-home.ts). */
const homesHere = (): boolean => userHomes.on && myIdHere() && (phoneHome.value || (platform === 'desktop' && settings.value?.onboarding.step !== 'done'));

/** The screen of this window now (reactive). */
export const homeNow = (): HomeStage => homeStage(homesHere(), myId.value, myIdUnread.value, pressed.value);
/** This window belongs to a user without a company (reactive). */
export const inHome = (): boolean => isHome(homeNow());

/** The same, and My ID is asked for and kept up to date while the screen stands. */
export function useHome(): HomeStage {
  useMyId();
  return homeNow();
}

export function pressHome(press: HomePress): void { pressed.value = press; }

/** Back from the connection: the request ends, and the question stands there again. One that is proved goes on. */
export function backFromConnect(): void {
  if (myId.peek()?.joining?.proved) return;
  pressed.value = 'who';
  leaveRequest();
}
