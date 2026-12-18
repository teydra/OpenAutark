// What the sync of this device gave up on until its cause changes, by kind and id (kv, so it outlives a restart):
// - 'unreadable': stored here, but it can never be read as it is (kinds/kind.ts Unreadable – a secret this PC's keychain
//   cannot decrypt). It is not sent and nobody asks for it again. pull.ts looks at it at each start and link-up and at each
//   change; once it reads, its line is sent again.
// - 'refused': another device's version that can never be applied here (Refused); a newer version or its removal ends it.
// STATUS.md's Sync line counts both (health.ts).
// Owns: those marks. Never: a value, or why beyond the state's name.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';

export type StuckState = 'unreadable' | 'refused';

const ns = (state: StuckState) => `sync.${state}`;

export class Stuck {
  private readonly kv: KvRepo;
  private readonly now: () => number;

  constructor(db: Db, now: () => number) {
    this.kv = new KvRepo(db);
    this.now = now;
  }

  /** True when it was not marked before (then it is worth one log line). */
  mark(state: StuckState, kind: string, id: string): boolean {
    return this.kv.insert(ns(state), `${kind}/${id}`, 1, this.now());
  }

  /** True when it was marked. */
  clear(state: StuckState, kind: string, id: string): boolean {
    return this.kv.delete(ns(state), `${kind}/${id}`);
  }

  list(state: StuckState): Array<[kind: string, id: string]> {
    return this.kv.list(ns(state)).map(({ key }) => [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)]);
  }
}
