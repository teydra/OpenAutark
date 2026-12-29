// Asking a closed PC to start, over the public relays and the meeting server at once (29.12.2026): over the relays the signed wake goes to the inbox of that PC's wake helper
// (sleeper-relays.ts), and its answer comes to an inbox of this PC, both under the root the two keys share. The way closes after it.
//   const off = wakeOverRelays(finding, identity, mesh);   // then mesh.wake(deviceId) and rest-wake.ts ask over both (WakeWays)
// The meeting server stays beside them until it is switched off: a PC that was not updated yet hears only that.
// Owns: the asking side at the relays, and which answer counts. Never: when a PC is woken (mesh.ts, rest-wake.ts), the knocks of a link.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { Words } from '../../shared/link/find/pieces.ts';
import { hourOf, inboxPlace, topic } from '../../shared/link/find/roots.ts';
import type { Way, WaySpec } from '../../shared/link/find/way.ts';
import type { DeviceIdentity } from './identity.ts';
import { b64url, fromB64url } from './keys.ts';
import type { DeviceRecord } from './repo.ts';
import { notAccepted, sendWake, silent, wakeClosed, wakeKeyOf, WAKE_REPLY_MS, type Waker } from './wake.ts';
import { signWake, wakeFpOf } from './wake-sign.ts';

/** This PC's Finder; `way` gives nothing while finding is off. */
export interface WakeFinding { way(spec: WaySpec): Way | undefined; seconds(): number }
export interface WakeAsk { nonce: string; /** By itself, nobody pressed Start. */ auto?: boolean; signal?: AbortSignal }
type Said = 'taken' | 'closed' | 'silent';
interface Asking { auto: boolean; stop: AbortController; said: Promise<Said> }

export class RelayWaker {
  private readonly finding: WakeFinding;
  private readonly identity: Pick<DeviceIdentity, 'publicKey' | 'sign' | 'pairRoot'>;
  /** One ask per PC at a time: a root carries one way. */
  private readonly asking = new Map<string, Asking>();

  constructor(finding: WakeFinding, identity: Pick<DeviceIdentity, 'publicKey' | 'sign' | 'pairRoot'>) {
    this.finding = finding;
    this.identity = identity;
  }

  /** Resolves once the helper there starts the app; otherwise rejects like wake.ts sendWake. */
  async send(device: DeviceRecord | undefined, ask: WakeAsk): Promise<void> {
    const { record, pub } = wakeKeyOf(device);
    const auto = ask.auto === true;
    let one = this.asking.get(pub);
    while (one && one.auto && !auto) { // a person's start is another question: a company that was closed says no to the first only
      one.stop.abort();
      await one.said.catch(() => undefined);
      one = this.asking.get(pub);
    }
    one ??= this.begin(pub, auto, ask);
    const said = await one.said;
    if (said === 'taken') return;
    if (said === 'silent') throw silent(record);
    throw one.auto ? wakeClosed(record) : notAccepted(record);
  }

  private begin(pub: string, auto: boolean, { nonce, signal }: WakeAsk): Asking {
    const stop = new AbortController();
    const said = this.ask(pub, nonce, auto, stop.signal).finally(() => this.asking.delete(pub));
    const one = { auto, stop, said };
    this.asking.set(pub, one);
    signal?.addEventListener('abort', () => stop.abort(), { once: true });
    if (signal?.aborted) stop.abort();
    return one;
  }

  private async ask(pub: string, nonce: string, auto: boolean, signal: AbortSignal): Promise<Said> {
    const theirs = new Uint8Array(fromB64url(pub));
    const [root, mine, place] = await Promise.all([this.identity.pairRoot(theirs), inboxPlace(this.identity.publicKey), inboxPlace(theirs)]);
    const now = this.finding.seconds();
    const body = signWake((data) => this.identity.sign(data), wakeFpOf(pub), await topic(root, hourOf(now)), now * 1000, nonce, auto);
    if (signal.aborted) return 'silent';
    const way = this.finding.way({ root, mine, theirs: place, takes: ['say', 'got'], read: (message) => words.read(message) });
    if (!way) return 'silent';
    let closed = false;
    const words = new Words(way, (word) => { if (word.w === 'closed') { closed = true; way.close(); } });
    way.later(() => way.close(), WAKE_REPLY_MS);
    signal.addEventListener('abort', () => way.close(), { once: true });
    const got = await words.say({ w: 'wake', body: { ...body } });
    way.close();
    return got ? 'taken' : closed ? 'closed' : 'silent';
  }
}

/** The mesh's wakes go over the relays too, for as long as the app's Finder is open. */
export function wakeOverRelays(finding: WakeFinding & { readonly open: boolean; onChange(run: () => void): () => void }, identity: Pick<DeviceIdentity, 'publicKey' | 'sign' | 'pairRoot'>, mesh: { setRelayWaker(waker: RelayWaker | undefined): void }): () => void {
  const waker = new RelayWaker(finding, identity);
  const set = () => mesh.setRelayWaker(finding.open ? waker : undefined);
  const off = finding.onChange(set);
  set();
  return () => { off(); mesh.setRelayWaker(undefined); };
}

/**
 * One wake over every way at once, under one nonce. The first helper that takes it, or says that its company was closed, ends the
 * others. A mere refusal does not: a clock that is wrong here is right at the relays.
 */
export async function wakeEitherWay(ways: ReadonlyArray<(nonce: string, signal: AbortSignal) => Promise<void>>): Promise<void> {
  const nonce = b64url(randomBytes(18));
  const over = new AbortController();
  const says = (error: unknown, what: string) => error instanceof WorkforceError && error.details?.[what] === true;
  try {
    await new Promise<void>((resolve, reject) => {
      const errors: unknown[] = [];
      for (const way of ways) {
        way(nonce, over.signal).then(resolve, (error: unknown) => {
          errors.push(error);
          if (says(error, 'closed')) reject(error);
          else if (errors.length === ways.length) reject(errors.find((one) => says(one, 'answered')) ?? errors.find((one) => says(one, 'silent')) ?? errors[0]);
        });
      }
    });
  } finally { over.abort(); }
}

/** The ways this PC can ask a helper on; the mesh holds one. */
export class WakeWays {
  /** The connection to the meeting server; goes when that is switched off. */
  server?: Waker;
  relays?: Pick<RelayWaker, 'send'>;
  private readonly deps: { identity: Pick<DeviceIdentity, 'sign'>; clock: { now(): number } };

  constructor(deps: WakeWays['deps']) { this.deps = deps; }

  /** Could a wake go out now? The relays need no standing connection. */
  ready(): boolean { return Boolean(this.relays) || Boolean(this.server && (!this.server.state || this.server.state().status === 'connected')); }

  send(record: DeviceRecord | undefined, auto: boolean): Promise<void> {
    const { relays } = this;
    const byServer = (nonce?: string) => sendWake(this.server, record, (data) => this.deps.identity.sign(data), this.deps.clock.now(), auto, nonce);
    return relays ? wakeEitherWay([byServer, (nonce, signal) => relays.send(record, { nonce, auto, signal })]) : byServer();
  }
}
