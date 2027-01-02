// How a task's watch is looked at: one function per kind, asked by the engine when its time has come (service.ts). It says what it
// sees now and what of it is new; nothing comes back while there is nothing to look at – the gate keeps it closed to the owner,
// the phone is not to be used, the folder was quiet. Mail (mail.ts) and a URL's call (hook.ts) come by themselves.
// Owns: what an eye is, and which kind has which. Never: keeps what was seen, or tells anyone (service.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { Wait } from '../record.ts';
import { folderEye, type WatchFolder } from './folder.ts';
import { noticeEye } from './notification.ts';
import { pageEye, type PageFetch } from './page.ts';
import { isOn } from './tasks.ts';

/** `value`: what is kept to compare with; absent, the old one stays. `came`: each change in words. `failed`: it could not be seen, and why. */
export interface Sight { value?: string; came?: readonly string[]; failed?: string }
export type Eye = (wait: Wait) => Promise<Sight | undefined>;
/** For tests: how a page is fetched, a folder watched, and how long it has to be quiet. */
export interface EyeOptions { fetchPage?: PageFetch; watchFolder?: WatchFolder; quietMs?: number }

export const looksItself = (wait: Wait): boolean => isOn(wait, 'page') || isOn(wait, 'folder') || isOn(wait, 'notification');

/** `signal` ends it for good; `soon` asks for a look before its time. */
export function eyeOf(s: RuntimeServices, wait: Wait, signal: AbortSignal, soon: () => void, options: EyeOptions): Eye | undefined {
  if (isOn(wait, 'page')) return pageEye(s, wait.on, options.fetchPage);
  if (isOn(wait, 'folder')) return folderEye(s, wait.on.folder, signal, soon, options);
  if (isOn(wait, 'notification')) return noticeEye(s, wait.on, signal);
  return undefined;
}
