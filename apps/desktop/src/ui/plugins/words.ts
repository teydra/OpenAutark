// What a dashboard and a plugin's own program can read and do, in the words a person decides by, said the same wherever it is
// said (the explanation behind the plus, Settings › Plugins). For a dashboard it is what runtime/security/page-calls.ts gives
// a page: change both together (test/unit/ui/plugin-words.test.ts holds every call to a word here). A program has no limit of its own on the PC, so nothing here words one.
// Owns: these sentences. Never: a right itself.

import { securityOf } from '../../shared/model/system.ts';
import { settings } from '../lib/store.ts';
import { thePc } from '../settings/place.ts';

export const DASHBOARD_READS = `A dashboard can read what is in Autark: every chat you can see, with its messages and files, tasks, appointments, team, notes and skills, what your agents are doing, how much of your AI plans is left, and what ${thePc} and Autark's folder on it are called. The page can't change any of it or write as you.`;
export const DASHBOARD_WEB = 'It could also send out what it reads, even one without internet: a click in it can open a website. So add only plugins you trust.';

/** True of every plugin with a program, in every mode. */
export const PROGRAM_CAN = `It has a program of its own, and that can do everything on ${thePc} that you can: open, change and delete your files, also the ones with Autark's sign-ins, and reach the internet and the other devices in your home network. It can read all of Autark, in every company on ${thePc}, and send it out. It can write in chats and make tasks for you and your agents, whose work on them uses up your AI plan.`;

/** Secure mode: a program starts only with the person's yes to its files (runtime/plugins/code.ts). */
export const secureMode = (): boolean => securityOf(settings.value ?? undefined).mode === 'secure';

/** What the person reads before a folder with a program is copied, and the button that copies it. */
export const programQuestion = (path: string): { title: string; body: string; yes: string } => ({
  title: `Add ${path.split(/[\\/]/).filter(Boolean).pop() ?? 'this folder'}?`,
  body: `${PROGRAM_CAN} ${secureMode() ? 'It starts only after your yes in Settings › Plugins.' : 'It starts as soon as you add it.'}`,
  yes: secureMode() ? 'Add it' : 'Add and start it',
});

/** What a plugin's own text is: its words, not Autark's. */
export const saysOfItself = (about: string): string => `It says about itself: “${about}”`;
