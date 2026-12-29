// How friends' messages leave this PC and come in (29.12.2026): the only place that knows the box for texts (rendezvous/texts.ts).
// A post is made anew each time this process takes the lock, and let go when it loses it: an old one would write over what the next
// process put into the same file.
// - A friend's device: a way for texts of its own (rendezvous/text-ways.ts), one per device of `pairs()`.
// - This person's own other devices: `box`, carried by the way they have already (person/found-others.ts), never by a second one.
// Owns: that joint. Never: what a message says or who may send it (said.ts), which devices these are (owed.ts).

import path from 'node:path';
import type { FriendSaid } from '../../../shared/model/friends.ts';
import type { Logger } from '../../contracts.ts';
import type { Finding } from '../../devices/finding.ts';
import { fromB64url } from '../../devices/keys.ts';
import { fileTexts } from '../../devices/rendezvous/text-store.ts';
import { TextWays } from '../../devices/rendezvous/text-ways.ts';
import { Texts, type Read } from '../../devices/rendezvous/texts.ts';
import type { Speaker } from '../speaker.ts';

export type { Read };
export type PostBox = Pick<Texts, 'due' | 'onChange' | 'take'>;
export interface Post {
  /** False: too large, it goes nowhere. The same id again while the first one waits changes nothing. `until`: seconds since 1970. */
  send(to: string, id: string, said: FriendSaid, more?: { until?: number }): boolean;
  forget(to: string, which?: (id: string) => boolean): void;
  /** `to` confirmed it: it is kept there, or refused. */
  onSent(run: (to: string, id: string) => void): void;
  /** One reader. It may be called twice for one message; a throw is 'later'. */
  reads(reader: (from: string, said: unknown) => Read): void;
  /** Now, by the relays' clock where one stands. */
  seconds(): number;
  /** pairs() are others now. */
  look(): void;
  close(): void;
  /** For the ways of this person's own devices. */
  box?: PostBox;
}

export interface PostDeps {
  folder: string;
  finding?: Finding;
  /** The key of this device. */
  me: string;
  speaker: Pick<Speaker, 'pairRoot'>;
  pairs(): Iterable<string>;
  seconds(): number;
  log: Pick<Logger, 'info' | 'warn'>;
}
export type OpenPost = (deps: PostDeps) => Post;

export const openPost: OpenPost = ({ folder, finding, me, speaker, pairs, seconds: clock, log }) => {
  const seconds = () => finding?.seconds() ?? clock();
  const texts = new Texts({ store: fileTexts(path.join(folder, 'outbox.json')), seconds, log });
  let ways: TextWays | undefined;
  let sent: (() => void) | undefined;
  return {
    send: (to, id, said, more) => texts.send(to, id, { ...said }, more),
    forget: (to, which) => texts.forget(to, which && ((_, id) => which(id))),
    onSent: (run) => { sent?.(); sent = texts.onSent(run); },
    reads: (reader) => texts.reads('friend', (from, msg) => reader(from, msg)),
    seconds,
    // The first look opens the ways: before it nobody reads, and a text that came would be put off for nothing.
    look: () => {
      if (ways) ways.look();
      else if (finding) ways = new TextWays({ finding, identity: { publicKey: fromB64url(me), pairRoot: (theirs) => speaker.pairRoot(theirs) }, texts, pairs, log });
    },
    close: () => { sent?.(); ways?.close(); ways = undefined; },
    box: texts,
  };
};
