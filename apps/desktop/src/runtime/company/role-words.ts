// The signed words about who is a CEO (shared/company/proofs.ts RoleWord), the newest one per person, kept by every PC of the
// company and passed on at each link-up, a member's PC too: so a PC that was off hears a decision from whichever PC it meets
// first. The lines of the lists (devices/sync/kinds/assigned.ts) carry the same decisions between CEO users' PCs as before.
// - Who signed it counts, not who brings it: a CEO's device here, now. A person ends their own role too, but gives it to
//   themselves by no word. No word is about the first user, who is always a CEO.
// - A word signed before its signer's own role ended counts from a CEO's device that kept it: that device could decide the same now.
// - Of two words the one with the higher count holds; of two with the same count the end. Each counts above the line and the word
//   its signer knew.
// - After an end only a later word makes that person a CEO again, no line does (access.ts sends the end out above it).
// - They are kept in the order they were heard and go on in it: a word whose signer's own role ended after it counts elsewhere too.
// An app from before sends none and ignores them: without a word the lines alone decide.
// Owns: these words in kv (sync/kinds/assigned.ts' notes, gone with them when this PC joins another company) and these rules.
// Never: writes a role (deps.write), or sends anything (deps.tell, company/index.ts).

import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { Feed } from '../devices/sync/feed.ts';
import { ASSIGNED, personKey } from '../devices/sync/kinds/assigned.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { ROLE_COUNT_MAX, roleWordOk, roleWordText, type RoleWord } from '../../shared/company/index.ts';
import { isCeo, userOfKey } from './rules.ts';

const errorText = (error: unknown) => String((error as Error)?.message ?? error);
const WORDS = 'words';
/** At most this many are taken from one message. */
const MAX_ROLE_WORDS = 256;

/** The words this device keeps and passes on, in the order it heard them. */
export const roleWords = (db: Db): RoleWord[] => new KvRepo(db).get<RoleWord[]>(ASSIGNED, WORDS) ?? [];
const wordOf = (db: Db, ref: string): RoleWord | undefined => roleWords(db).find((word) => word.user === ref);
/** Whether the line with this key is about a person whose role as a CEO ended by the newest word. */
export const roleEnded = (db: Db, key: string): boolean => roleWords(db).some((word) => word.role === 'member' && personKey(word.user) === key);

export interface RoleWordsDeps {
  db: Db;
  bus: Bus;
  log: Logger;
  numbers(): Numbers | undefined;
  /** This device's own key (base64url). */
  selfKey: string;
  sign(text: string): string;
  now(): number;
  /** The role as a change made here (devices/sync/kinds/assigned.ts). */
  write(ref: string, role: RoleWord['role']): void;
  /** There are new words for the links; `taken`: heard from one of them. */
  tell(taken: boolean): void;
}

export class RoleWords {
  private readonly deps: RoleWordsDeps;
  constructor(deps: RoleWordsDeps) { this.deps = deps; }

  /** A person was made a CEO here or is one no longer: the links hear it signed, once the step it is a part of is through. Returns the off switch. */
  listen(): () => void {
    return this.deps.bus.on('person.role', ({ id, role }) => {
      const numbers = this.deps.numbers();
      if (numbers && this.decided(numbers, id, role)) queueMicrotask(() => this.deps.tell(false));
    });
  }

  /** The words the linked PC with the key `bringer` keeps, in its order; what is new here goes on. */
  async takeAll(values: unknown, bringer: string): Promise<void> {
    const numbers = this.deps.numbers();
    if (!numbers || !Array.isArray(values)) return;
    let fresh = false;
    for (const value of values.slice(0, MAX_ROLE_WORDS)) {
      try { fresh = await this.take(numbers, value, bringer) || fresh; } catch (error) { this.deps.log.warn('a word about a role was not taken', { error: errorText(error) }); }
    }
    if (fresh) this.deps.tell(true);
  }

  /** A role was decided on this device just now, its line is noted: signed and kept; whether there is a new word. */
  private decided(numbers: Numbers, ref: string, role: RoleWord['role']): boolean {
    const count = Math.min(Math.max(this.line(ref), (wordOf(this.deps.db, ref)?.l ?? 0) + 1), ROLE_COUNT_MAX);
    const body = { user: ref, role, l: count, by: this.deps.selfKey };
    if (!mayDecide(numbers, body)) return false;
    this.keep({ ...body, sig: this.deps.sign(roleWordText(body)) });
    return true;
  }

  /** Takes a word in (see the header); whether it is new here and goes on. */
  private async take(numbers: Numbers, value: unknown, bringer: string): Promise<boolean> {
    const said = value as Partial<RoleWord> | null;
    if (roleWords(this.deps.db).some((word) => word.user === said?.user && word.sig === said.sig)) return false;
    const word = await roleWordOk(value);
    if (!word || !(mayDecide(numbers, word) || keptByCeo(numbers, word, bringer))) return false;
    const kept = wordOf(this.deps.db, word.user);
    if (kept && (word.l < kept.l || (word.l === kept.l && !(word.role === 'member' && kept.role === 'ceo')))) return false;
    // after an end the line may stand above a later word only because this device answered a late line with that end
    const newer = word.role === 'member' || (kept?.role === 'member' && this.lineFromHere(numbers, word.user)) || word.l > this.line(word.user);
    if (newer && numbers.userOf(word.user)!.role !== word.role) this.deps.write(word.user, word.role);
    this.keep(word);
    return true;
  }

  /** The count of the newest line about this person's role here. */
  private line(ref: string): number { return Math.max(1, new Feed(this.deps.db, this.deps.now).get(ASSIGNED, personKey(ref))?.l ?? 0); }

  private lineFromHere(numbers: Numbers, ref: string): boolean {
    const by = new Feed(this.deps.db, this.deps.now).get(ASSIGNED, personKey(ref))?.by;
    return by !== undefined && by === numbers.deviceByKey(this.deps.selfKey)?.ref;
  }

  private keep(word: RoleWord): void {
    new KvRepo(this.deps.db).set(ASSIGNED, WORDS, [...roleWords(this.deps.db).filter((one) => one.user !== word.user), word], this.deps.now());
  }
}

/** Whether the device that signs this may decide it, for a person of the list here. */
function mayDecide(numbers: Numbers, word: Omit<RoleWord, 'sig'>): boolean {
  const signer = userOfKey(numbers, word.by);
  if (!signer || word.user === HUMAN_ID || numbers.userOf(word.user)?.kind !== 'human') return false;
  return signer.ref === word.user ? word.role === 'member' : isCeo(signer);
}

/** Whether a CEO's device brings what a listed device of somebody else signed about this person. */
function keptByCeo(numbers: Numbers, word: RoleWord, bringer: string): boolean {
  const signer = userOfKey(numbers, word.by);
  return signer !== undefined && signer.ref !== word.user && mayDecide(numbers, { ...word, by: bringer });
}
