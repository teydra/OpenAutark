// How this person gets a number (My ID, 23.12.2026). `take` = "I take this number", `have` = "I have it, I am set up"; it is shown
// after the second yes, and `have` is said again on every new connection, because by it other devices find this one.
// - A no: somebody else has this number. A new root and again, five times at most; that is counted on the disk, so a restart
//   in the middle neither counts anew nor makes a second one.
// - No connection, a busy or a resting server, a lost answer: neither yes nor no. The same question is asked again later.
// Owns: these steps and what they wait for. Never: the connection (meeting.ts), anything on a screen, the number in a log.

import { standingOf } from '../../shared/person/index.ts';
import type { NumberReply } from '../devices/rendezvous/relay-shapes.ts';
import type { Clock } from '../contracts.ts';
import type { Notes } from './notes.ts';
import type { PersonStore, Speaker } from './index.ts';

export const MAX_TAKEN = 5;
const DAY_MS = 86_400_000;
const LATER_MS = 30_000;
const OFFLINE_MS = 5_000;
const LONGEST_MS = 3_600_000;

/** `have`: the server knows this device under the number. `other`: a new root and key, so the connection has to begin anew. */
export type Took = { is: 'have' } | { is: 'other' } | { is: 'wait'; why: 'offline' | 'soon'; ms: number };

interface Deps {
  store: Pick<PersonStore, 'look'>;
  speaker: Pick<Speaker, 'proof' | 'begin'>;
  notes: Notes;
  clock: Clock;
  ask(command: 'take' | 'have', person: object): Promise<NumberReply>;
}

const soon = (ms: number): Took => ({ is: 'wait', why: 'soon', ms });

/** One round on a connection that stands. Undefined: this device is in no My ID, so there is nothing to ask. */
export async function takeNumber({ store, speaker, notes, clock, ask }: Deps): Promise<Took | undefined> {
  const { root, me, list } = store.look();
  const person = speaker.proof();
  if (!person || !root || !list) return undefined;
  const said = async (command: 'take' | 'have'): Promise<boolean | Took> => {
    let reply: NumberReply;
    try { reply = await ask(command, person); } catch { return { is: 'wait', why: 'offline', ms: OFFLINE_MS }; }
    return reply.yes ?? soon(Math.min(LONGEST_MS, Math.max(1_000, (reply.wait ?? 0) * 1_000 || LATER_MS)));
  };
  const known = notes.read().number === root;
  if (!known && standingOf(list).first === me) {
    const { taken } = notes.read();
    const count = taken && clock.now() - taken.at < DAY_MS ? taken.count : 0;
    if (count >= MAX_TAKEN) return soon(LONGEST_MS);
    const yes = await said('take');
    if (typeof yes === 'object') return yes;
    if (!yes) {
      const at = clock.now();
      notes.change((kept) => { kept.taken = { count: count + 1, at }; }, 'taken');
      if (count + 1 >= MAX_TAKEN || list.length > 1) return soon(LONGEST_MS); // another device is in: its My ID is not thrown away
      await speaker.begin({ another: true });
      return { is: 'other' };
    }
  }
  const yes = await said('have');
  if (typeof yes === 'object') return yes;
  if (!yes) return soon(LONGEST_MS);
  notes.change((kept) => { kept.number = root; delete kept.taken; }, 'number'); // a disk that fails is no missing yes: only the note waits (missed.ts)
  return { is: 'have' };
}
