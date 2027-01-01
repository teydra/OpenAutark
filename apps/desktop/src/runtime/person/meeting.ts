// The connection to our meeting server that belongs to the person and to no company (My ID, 23.12.2026). It carries the
// person's key alone, never a company's certificate, name or address: whoever knows the number would otherwise see which
// company belongs to it. It goes to our own server whatever server is set for the companies, because numbers come from
// there only, and to a server that gives out no numbers it says nothing at all (relay-client.ts `numbersOnly`).
// After every hello it says `have` again (number.ts); before that yes nobody finds it.
// Owns: this one connection and the rounds for the number. Never: what the devices say to each other (line.ts).

import type { Box } from '../../shared/link/index.ts';
import { DEFAULT_RELAY } from '../../shared/model/relay.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { SocketLike } from '../devices/channel.ts';
import { fromB64url } from '../devices/keys.ts';
import type { Timers } from '../devices/mesh.ts';
import { RelayClient, type RelayClientDeps } from '../devices/rendezvous/relay-client.ts';
import type { Knock } from '../devices/rendezvous/relay-shapes.ts';
import type { Found } from './join/request.ts';
import type { Notes } from './notes.ts';
import { takeNumber } from './number.ts';
import type { Pin } from './whom.ts';
import type { PersonStore, Speaker } from './index.ts';

export interface MeetingDeps {
  store: Pick<PersonStore, 'look'>;
  speaker: Speaker;
  notes: Notes;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Tests: their own server and socket. */
  url?: string;
  socket?: RelayClientDeps['socket'];
  door?: RelayClientDeps['door'];
  random?: () => number;
  pins(): Pin[];
  /** A device came online or went. */
  presence(): void;
  incoming(wire: SocketLike): void;
  /** A new device asks to join; `full`: the server had no place left for one. */
  ask(knock: Knock): void;
  full(): void;
  /** New devices find this one by its number now, or not any more. */
  reached(at: boolean): void;
  /** The number belonged to somebody else: there is a new key, so this connection is over and a new one is needed. */
  other(): void;
  changed(): void;
}

export class PersonMeeting {
  readonly #deps: MeetingDeps;
  readonly #client: RelayClient;
  #timer: ReturnType<Timers['set']> | undefined;
  /** Counts connections: an answer that belongs to an older one is dropped. */
  #round = 0;
  #asking = false;
  #connected = false;
  #have = false;
  #waits: 'offline' | 'soon' | undefined = 'offline';
  #stopped = false;

  constructor(deps: MeetingDeps) {
    this.#deps = deps;
    const { speaker } = deps;
    this.#client = new RelayClient({
      identity: { publicKey: fromB64url(deps.store.look().me ?? ''), sign: (data) => fromB64url(speaker.sign(data)) },
      numbersOnly: true, door: deps.door, log: deps.log, timers: deps.timers, ...(deps.socket ? { socket: deps.socket } : {}), ...(deps.random ? { random: deps.random } : {}),
      events: {
        changed: () => this.#moved(),
        hello: () => { this.#have = false; this.#deps.reached(false); this.#client.setPeers(this.#deps.pins(), false); },
        presence: () => this.#deps.presence(),
        incoming: (tunnel) => this.#deps.incoming(tunnel),
        pair: () => Promise.reject(new Error('no pairing here')), // a person's device is asked with `ask`; the server sends it no `pair`
        ask: (knock) => this.#deps.ask(knock),
        full: () => this.#deps.full(),
      },
    });
  }

  start(): void { this.#client.configure(this.#deps.url ?? DEFAULT_RELAY); }

  /** Why there is no number yet; undefined once the server said yes twice. */
  get waits(): 'offline' | 'soon' | undefined { return this.#waits; }

  /** The list changed: the server hears whom this device wants to meet now. */
  refresh(): void { if (!this.#stopped) this.#client.setPeers(this.#deps.pins(), this.#have); }

  /** What new devices seal their request to, for this session. */
  get box(): Promise<Box> { return this.#client.ownBox; }

  /** Who answers for that number, and how each is asked. It throws when the server refuses or is away. */
  async find(number: string): Promise<Found | undefined> {
    const person = await this.#client.findPerson(number);
    return person && { person, ask: (fp, first) => this.#client.askPerson(fp, first) };
  }

  way = (fp: string): Promise<SocketLike> | undefined => this.#client.online(fp) ? this.#client.open(fp) : undefined;

  /** The PC woke or its network changed. */
  nudge(): void { this.#client.networkChanged(); }

  stop(): void {
    this.#stopped = true;
    this.#round++;
    this.#clear();
    this.#client.stop();
  }

  #clear(): void { if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer); this.#timer = undefined; }

  #moved(): void {
    if (this.#stopped) return;
    const connected = this.#client.state().status === 'connected';
    if (connected === this.#connected) return;
    if (!connected) this.#deps.reached(false);
    this.#connected = connected;
    this.#round++;
    this.#clear();
    if (connected) void this.#ask(); else this.#say('offline');
  }

  #say(waits: 'offline' | 'soon' | undefined): void {
    if (waits === this.#waits) return;
    this.#waits = waits;
    this.#deps.changed();
  }

  async #ask(): Promise<void> {
    if (this.#asking) return; // its answer looks at #round and asks again
    this.#asking = true;
    const round = this.#round;
    const { store, speaker, notes, clock } = this.#deps;
    let took: Awaited<ReturnType<typeof takeNumber>>;
    try { took = await takeNumber({ store, speaker, notes, clock, ask: (command, person) => this.#client.number(command, person) }); } catch {
      took = { is: 'wait', why: 'soon', ms: 30_000 }; // the record is held by a scanner, or this device is not in any more
    } finally { this.#asking = false; }
    if (this.#stopped) return;
    if (took?.is === 'other') { this.#deps.other(); return; }
    if (round !== this.#round) { if (this.#connected) void this.#ask(); return; }
    if (!took) return;
    if (took.is === 'have') {
      this.#have = true;
      this.#deps.reached(true);
      this.refresh();
      this.#say(undefined);
      return;
    }
    this.#say(took.why);
    this.#timer = this.#deps.timers.set(() => { this.#timer = undefined; void this.#ask(); }, took.ms);
  }
}
