// What the company needs of the rest of the app (index.ts).
// Owns: that list. Never: code.

import type { Bus } from '../bus.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { LinkKind } from '../devices/mesh-methods.ts';
import type { Host } from '../host.ts';
import type { Numbers } from '../numbers/types.ts';
import type { PeopleService } from '../people/service.ts';
import type { Removal } from '../../shared/company/index.ts';

export interface CompanyDeps {
  db: Db;
  host: Pick<Host, 'encrypt' | 'decrypt'>;
  clock: Clock;
  log: Logger;
  bus: Bus;
  identity: { publicKey: Uint8Array; sign(data: Uint8Array): Uint8Array };
  numbers(): Numbers | undefined;
  /** This folder is a company: its first run is done (devices/connect.ts isSetUp). */
  setUp(): boolean;
  /** A folder reserved for a tap cannot make a company of its own. */
  reserved?(): boolean;
  /** The linked devices: its peer methods, calls and who is online (devices/mesh.ts). */
  mesh: {
    register(method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds?: readonly LinkKind[]): void;
    call(deviceId: string, method: string, params: unknown, timeoutMs?: number): Promise<unknown>;
    online(deviceId: string): boolean;
    /** The device's line goes to the clients again (its person changed). */
    show?(deviceId: string): void;
  };
  /** The people of the company, once they are there (compose/people.ts). */
  people?(): PeopleService | undefined;
  /** A removal reached this device: the removed device's links end here, its tokens go (devices/connect.ts). */
  removeHere(key: string, at: number): void;
  /** This very device was removed from the company, as the device with key `first` said first (removed.ts). */
  removedHere?(removal: Removal, first: string): void;
  /** A person at this very device says that it was not (asks.ts): it goes on here. */
  backHere?(): void;
  /** Whether the device with this key went into another row of the same PC. */
  mergedAway?(key: string): boolean;
  /** A person's role by a signed word (role-words.ts), as a change made here. */
  writeRole?(ref: string, role: 'ceo' | 'member'): void;
}
