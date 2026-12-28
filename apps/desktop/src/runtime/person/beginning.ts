// Beginning a My ID on this PC (26.12.2026). Other windows may be doing the same for another profile of the same person.
// Owns: checking all profiles, then writing the first record while only one process can do so. Never: whose companies count
// (companies.ts), who may press (own-screen.ts), how the current device leaves (service.ts), or contacting the number server.

import { WorkforceError } from '../../shared/errors.ts';
import type { MyId } from '../../shared/model/my-id.ts';
import type { MyIdDeps } from './deps.ts';
import type { Holder } from './holder.ts';
import type { Joining } from './joining.ts';
import { entryId } from './line.ts';
import type { Look } from './look.ts';
import type { Notes } from './notes.ts';
import type { Speaker } from './speaker.ts';

interface Beginning {
  is: Look['is'];
  /** The person gives up the My ID this device has. */
  instead: boolean;
  /** The profiles on this PC whose My ID the person said is not theirs. */
  apart: readonly string[];
  /** The key can't be opened right now. */
  sealed: boolean;
  /** This device's own request has gone out. */
  joins: boolean;
}

export const newer = () => new WorkforceError('conflict', 'A newer version of Autark wrote the list of your devices. Update Autark on this PC.');

export const unreadable = () => new WorkforceError('unavailable', 'Autark can’t check the profiles on this PC. Try again before setting up My ID.');

/** `others`: the profiles on this PC that have a My ID now. One that the person was not asked about stops it: one person has one. */
function mayBegin({ is, instead, apart, sealed, joins }: Beginning, { others = [], incomplete }: Pick<MyId, 'others' | 'incomplete'>): void {
  if (is === 'newer') throw newer();
  if (incomplete) throw unreadable();
  if (is !== 'in' && !others.every((profile) => apart.includes(profile))) throw new WorkforceError('conflict', 'There is a My ID on this PC already. Say first whether it is yours.');
  if (!instead && sealed && is !== 'none') throw new WorkforceError('unavailable', 'The key of this device can\'t be opened right now. Try again in a minute.');
  if (!instead && is === 'in') throw new WorkforceError('conflict', 'This device already has a My ID.');
  if (joins) throw new WorkforceError('conflict', 'This device is joining a My ID right now.');
}

interface Window {
  holder: Holder;
  notes: Notes;
  joining: Joining;
  current(): Speaker | undefined;
  sealed(): boolean;
  ensureOpen(): void;
  leave(): Promise<void>;
  quiet(): void;
}

/** Never wait for a profile lock inside the shared lock. Neither a busy PC nor a failed check or seal can make a device leave. */
export async function beginOnPress(deps: MyIdDeps, here: Window, { instead, apart }: Pick<Beginning, 'instead' | 'apart'>, agent?: string): Promise<Speaker> {
  const { store } = deps;
  const { is, me } = store.look();
  const check = () => {
    here.ensureOpen();
    const now = store.look();
    if (now.is !== is || now.me !== me) throw new WorkforceError('conflict', 'My ID has changed. Try again.');
    mayBegin({ is, instead, apart, sealed: here.sealed(), joins: here.joining.run.bound || !!now.joining?.by }, deps.profiles?.() ?? {});
  };
  check();
  here.joining.run.cancel();
  const current = here.current();
  const speaker = current ?? await here.holder.take({ anew: true, wait: agent !== undefined });
  try {
    const lock = store.beginning();
    try {
      check(); // another window may already have begun one while this one waited for the key
      const begin = await speaker.prepareBeginning();
      check();
      if (current && current !== here.current()) throw new WorkforceError('conflict', 'My ID has changed. Try again.');
      if (is === 'lost' || is === 'damaged') speaker.startOver();
      if (is === 'in' && !speaker.silent) {
        // Explicit replacement only: keep both locks through the short farewell on existing lines.
        if (current) await here.leave();
        else here.notes.signed(entryId(speaker.leave()), agent);
      }
      here.ensureOpen();
      here.quiet();
      begin();
      return speaker;
    } finally { lock.release(); }
  } catch (error) {
    if (here.current() !== speaker) here.holder.release(speaker);
    throw error;
  }
}

/** With the profile lock held. Check again after preparing the key: a company may have appeared in the meantime. */
export async function beginAlone(deps: MyIdDeps, speaker: Speaker, stopped: () => boolean): Promise<void> {
  const lock = deps.store.beginning();
  try {
    const alone = () => {
      const here = deps.store.look();
      return !stopped() && here.is === 'none' && !here.joining?.by && deps.alone();
    };
    if (!alone()) return;
    const begin = await speaker.prepareBeginning();
    if (alone()) begin();
  } finally { lock.release(); }
}
