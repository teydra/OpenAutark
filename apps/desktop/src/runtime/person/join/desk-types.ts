// What the desk for new devices needs and says (desk.ts, taking.ts). Types only.
// Owns: the shape of a waiting request, of an entry and its answer. Never: a rule or a step.

import type { Box } from '../../../shared/link/index.ts';
import type { MyDeviceKind } from '../../../shared/model/my-id.ts';
import type { Add, ScanCode } from '../../../shared/person/index.ts';
import type { Clock } from '../../contracts.ts';
import type { Talk } from '../../devices/rendezvous/talk.ts';
import type { Twins } from '../../devices/typed-twins.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Card } from '../notes.ts';
import type { Speaker } from '../speaker.ts';
import type { PersonStore } from '../store.ts';
import type { Reach } from './reach.ts';
import type { Tries } from './tries.ts';

/** `digits`: it asks without the server and shows four (taking.ts), else two. `left`: tries. `tap`: it came with a copied link and waits for a yes. */
export interface DeskState { count: number; kind: MyDeviceKind | 'both'; until: number; scanned?: true; full?: true; quiet?: true; digits?: 4; left?: number; tap?: { id: string; name?: string } }
export type Entered = { ok: true; key: string; name?: string; kind: MyDeviceKind } | { no: 'no-match' | 'two' | 'full' | 'none' | 'scan'; left?: number };
/** `unsaid`: the person said nothing about what asks here. `typed`: an agent's entry was wrong, so the next one is hers. */
export type AgentEntered = Entered | { no: 'unsaid' | 'typed' };
/** `address`: who sent it, on the own network; the server counts addresses itself and names none. */
export interface Knocked { talk: Talk; e: string; c: string; address?: string }

export interface DeskDeps {
  speaker: Pick<Speaker, 'letIn' | 'give' | 'trusts' | 'meet'>;
  store: Pick<PersonStore, 'look'>;
  tries: Tries;
  /** The same new device asks without the server as well: that request is the one the person sees. */
  twins: Pick<Twins, 'of'>;
  /** Whether new devices find this one at the server; the desk hears of changes. */
  reach: Pick<Reach, 'is' | 'from' | 'changed'>;
  clock: Clock;
  timers: Timers;
  /** The box this device signed for its session at the server; the own network uses the same one. */
  box(): Promise<Box>;
  card(): Card;
  /** What the code says beside its value; undefined: there is no number yet. */
  place(): Omit<ScanCode, 'value'> | undefined;
  /** `met`: a device that was let in while this one was off stands in the list now. */
  events: { changed(): void; ring(kind: MyDeviceKind): void; came(add: Add, card: Card | undefined, kind: MyDeviceKind): void; met(key: string): void };
}
