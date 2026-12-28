// The first start on a device without a company, and the menu that stands there until there is one: which of its screens
// this window shows (home-model.ts), what the person pressed here, and the steps between them. Asks My ID once a screen
// needs it; until the answer is here nothing is drawn, so the wrong first question never flashes up.
// Owns: the press, the typed name while the window is open, and whether My ID has answered. Never: the rules
// (home-model.ts), the calls (shell/my-id/state.ts) or rendering (HomeCards.tsx, HomeMenu.tsx).

import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { userHomes } from '../../shared/model/my-id.ts';
import { platform } from '../lib/platform.ts';
import { settings } from '../lib/store.ts';
import { myIdHere } from '../shell/my-id/door.ts';
import { leaveRequest, loadMyId, myId, useMyId } from '../shell/my-id/state.ts';
import { homeStage, isHome, type HomePress, type HomeStage } from './home-model.ts';

const pressed = signal<HomePress | undefined>(undefined);
const asked = signal(false);
/** What was typed on "Create a new user": Back and forth keeps it, a new window does not. */
export const typedUser = signal<{ name: string; photo?: string }>({ name: '' });

/** Not once the setup is done: from then on the folder is a company, also while My ID still tells the older state. */
const homesHere = (): boolean => userHomes.on && platform === 'desktop' && settings.value?.onboarding.step !== 'done' && myIdHere();

/** The screen of this window now (reactive). */
export const homeNow = (): HomeStage => homeStage(homesHere(), myId.value, asked.value, pressed.value);
/** This window belongs to a user without a company (reactive). */
export const inHome = (): boolean => isHome(homeNow());

/** The same, and My ID is asked for and kept up to date while the screen stands. */
export function useHome(): HomeStage {
  useMyId();
  const here = homesHere();
  useEffect(() => { if (here) void loadMyId().then(() => { asked.value = true; }); }, [here]);
  return homeNow();
}

export function pressHome(press: HomePress): void { pressed.value = press; }

/** Back from the connection: the request ends, and the question stands there again. One that is proved goes on. */
export function backFromConnect(): void {
  if (myId.peek()?.joining?.proved) return;
  pressed.value = 'who';
  leaveRequest();
}
