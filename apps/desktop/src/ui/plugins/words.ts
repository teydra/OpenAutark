// What a dashboard and a plugin's own program can read and do, in the words a person decides by, said the same wherever it is
// said (the explanation behind the plus, Settings › Plugins). What each can access is shared/model/plugin-access.ts, for the
// runtime too; here are the questions of this window around it.
// Owns: these questions. Never: a right itself.

import { dashboardReads, programCan } from '../../shared/model/plugin-access.ts';
import { securityOf } from '../../shared/model/system.ts';
import { settings } from '../lib/store.ts';
import { thePc } from '../settings/place.ts';

export { DASHBOARD_WEB, PLUGIN_READS_SHORT } from '../../shared/model/plugin-access.ts';

export const DASHBOARD_READS = dashboardReads(thePc);

/** True of every plugin with a program, in every mode. */
export const PROGRAM_CAN = programCan(thePc);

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
