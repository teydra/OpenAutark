// One request of a new device while the desk holds it (My ID, joining): from its first word until it is let in, refused or gone.
// Owns: what is known of it. Never: a rule (desk.ts).

import type { HeardAsk, Proven } from '../../../shared/link/index.ts';
import type { MyDeviceKind } from '../../../shared/model/my-id.ts';
import type { Timers } from '../../flow/timers.ts';
import type { SealedTalk, Word } from './sealed.ts';

export type Place = 'server' | 'near' | 'scan';
export interface Held {
  id: string;
  place: Place;
  heard: HeardAsk;
  talk: SealedTalk;
  kind: MyDeviceKind;
  /** When it came first, by whichever way. */
  came: number;
  until: number;
  address?: string;
  timer?: ReturnType<Timers['set']>;
  /** What it names of the same device's request without the server, and that this one is the other's shadow (devices/typed-twins.ts). */
  both?: string;
  hidden?: true;
  /** Digits were typed against it. */
  tried?: true;
  /** Our proof went out to it: from here on it has had its try. */
  answered?: true;
  asked?: true;
  finish?: (end: unknown) => Promise<Proven>;
  proven?: Proven;
  /** The next step of the other side came, or it is gone. */
  moved(): void;
  join?: Word;
  over?: true;
}
