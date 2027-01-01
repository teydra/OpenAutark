// What My ID needs from the Autark around it: the record on disk, the clock, this device's name, and the two ways to its others.
// Owns: the shape only. Never: who fills it in (start.ts; the tests), and what is done with it (service.ts, joining.ts).

import type { MyId } from '../../shared/model/my-id.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Finding } from '../devices/finding.ts';
import type { Pairing } from '../devices/typed.ts';
import type { Timers } from '../devices/mesh.ts';
import type { RelayClientDeps } from '../devices/rendezvous/relay-shapes.ts';
import type { Host } from '../host.ts';
import type { FoundRtc } from './found-others.ts';
import type { Friends } from './friends/index.ts';
import type { NearFind } from './joining.ts';
import type { Near, NearHear } from './near.ts';
import type { Card } from './notes.ts';
import type { PersonStore } from './store.ts';
import type { Kinds } from './talk.ts';

export interface MyIdDeps {
  store: PersonStore;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Ways to other devices over the public relays (devices/finding.ts). Absent: none. */
  finding?: Finding;
  /** What a line over them runs on (found-others.ts): the STUN servers of the settings; a test brings its own connections. */
  relays?: { stun?(): readonly string[] | undefined; rtc?: FoundRtc };
  /** Pairing over them and in the home network (devices/typed.ts). Absent: only the old way. */
  pairing?: Pairing;
  /** The people this person writes with (friends/index.ts). Absent: none, and nobody can ask to be one. */
  friends?: Pick<Friends, 'open' | 'look' | 'door' | 'free'>;
  /** This company's id, for the other windows; null: the first one of this PC. */
  company: string | null;
  card(): Card;
  /** This device is the one of the person's that begins: no other PC of theirs comes before it in any company (alone.ts). */
  alone(): boolean;
  /** What the companies here say about the person's other devices: the one this PC waits for, or one with another My ID. */
  linked?(is: MyId['is']): Pick<MyId, 'from' | 'twin'>;
  /** This folder is not a company yet: what is known of its user (home.ts). */
  home?(): Pick<MyId, 'home'>;
  /** Companies of this person on this device. */
  companies(): number;
  /** The other local profiles that have a My ID on this PC and may be the same person's (start.ts). */
  profiles?(): Pick<MyId, 'others' | 'incomplete'>;
  changed(): void;
  /** Who deals with further kinds of messages from the person's other devices (own-devices.ts). */
  kinds?: Kinds;
  warn?(from: string, given: unknown): number;
  /** The own network, when this PC may listen there without a question (near.ts). */
  near?: (hear: NearHear) => Pick<Near, 'way' | 'refresh' | 'stop' | 'places'>;
  /** Who has a number on the own network (join/near-ask.ts). */
  nearFind?: NearFind;
  /** Tells the person that a new device asks while no menu is open (notice.ts). */
  host?: Pick<Host, 'notify' | 'unnotify'>;
  relay?: { url?: string; socket?: RelayClientDeps['socket']; random?: () => number; door?: RelayClientDeps['door'] };
}
