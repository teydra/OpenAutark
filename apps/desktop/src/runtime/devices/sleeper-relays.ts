// The wake helper at the public relays (29.12.2026): it stands there with an inbox of its own, by its wake key, and shares a root
// with each device in its pins. The app stands there by the device key, which the helper never has: the two never share a root,
// and a wake that arrives while one ends and the other starts is sent again by its sender until somebody answers.
// It hears one word, `wake`, and answers `got` or the word `closed`. Everything else is dropped unread, also from a device it knows.
// Owns: those ways. Never: what a wake may do (wake-judge.ts), the meeting server (sleeper.ts), or a line of its own per device.

import type { Finder } from '../../shared/link/find/finder.ts';
import { cutWord, joinWord, readWord, writeWord, type Say } from '../../shared/link/find/messages.ts';
import { findKey, hourOf, inboxPlace, pairRoot, topic } from '../../shared/link/find/roots.ts';
import type { Way } from '../../shared/link/find/way.ts';
import { hex, random } from '../../shared/bytes.ts';
import { fromB64url } from './keys.ts';
import type { Verdict } from './wake-judge.ts';
import type { WakeFile } from './wake-sign.ts';

/** After the first relay took `got`: the others get it too, for the asker may not listen at that one. */
const OTHERS_MS = 2_000;

export interface AtRelaysDeps {
  file: WakeFile;
  /** `own`: what the Finder knows its own messages by (find/finder.ts). */
  open(own: Uint8Array<ArrayBuffer>): Pick<Finder, 'way' | 'seconds' | 'stop'>;
  /** Judges a wake and starts the app if it may. `now`: in ms, by the relays' clock. */
  take(body: unknown, from: string, box: string, now: number): Verdict;
  /** A person's wake was answered: nothing is left to wait for. */
  done(): void;
  log?(line: string): void;
}

/** Listens until the returned function is called. */
export function waitAtRelays(deps: AtRelaysDeps): () => void {
  const failed = (what: string) => (error: unknown) => deps.log?.(`${what}: ${String(error)}`);
  let finder: ReturnType<AtRelaysDeps['open']> | undefined;
  let ended = false;

  async function hear(open: Pick<Finder, 'seconds'>, way: Way, fp: string, piece: Say): Promise<void> {
    if (piece.of !== 1) return; // a wake fits one piece
    const json = joinWord([piece]);
    const word = json && readWord(json);
    if (word?.w !== 'wake') return;
    const signedAt = Number(word.body.at);
    const box = Number.isFinite(signedAt) ? await topic(way.root, hourOf(signedAt / 1000)) : '';
    if (ended) return;
    const { answer, start } = deps.take(word.body, fp, box, open.seconds() * 1000);
    if (answer !== 'ok') {
      for (const one of cutWord(writeWord({ w: 'closed' }), hex(random(8)))) void way.send(one);
      return;
    }
    const left = await way.send({ t: 'got', doc: piece.doc });
    if (!start || start.restOnly) return; // a rest-only start can still be declined: it listens on
    if (left) way.later(deps.done, OTHERS_MS); else deps.done();
  }

  async function stand(): Promise<void> {
    const pub = new Uint8Array(fromB64url(deps.file.key.pub));
    // The last 32 bytes of an Ed25519 key's PKCS#8 are its seed.
    const { privateKey } = await findKey(new Uint8Array(Buffer.from(deps.file.key.pkcs8, 'base64').subarray(-32)));
    const mine = await inboxPlace(pub);
    const own = await pairRoot(privateKey, pub, pub);
    const pairs = await Promise.all(deps.file.pins.map(async (pin) => {
      const theirs = new Uint8Array(fromB64url(pin.pub));
      return { fp: pin.fp, root: await pairRoot(privateKey, pub, theirs), theirs: await inboxPlace(theirs) };
    }));
    if (ended) return;
    const open = finder = deps.open(own);
    for (const { fp, root, theirs } of pairs) {
      const way: Way = open.way({
        root, mine, theirs, takes: ['say'],
        read: (message) => { if (message.t === 'say') hear(open, way, fp, message).catch(failed('a wake at the relays failed')); },
      });
    }
    deps.log?.('waiting for a wake at the public relays');
  }

  stand().catch(failed('not at the public relays'));
  return () => { ended = true; finder?.stop(); };
}
