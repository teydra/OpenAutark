// What carries a pairing (29.12.2026): the relays and the home network at once. Whatever is said goes both ways, and the first `got`
// counts; what came both ways is handed on once.
//   const paths = new Paths({ internet, home }, { began, takes: 'take', heard: (take) => asker.heard(take) });
//   const asker = new Asker(tools, paths, spec);
// Owns: the ways of one pairing root and of the talks that began under it. Never: a step of the ceremony, sockets.

import { hex, random } from '../../bytes.ts';
import type { Ask, Message, Take, Word } from '../find/messages.ts';
import { Words, type Path } from '../find/pieces.ts';
import type { Meeting } from '../find/roots.ts';
import type { Way, WaySpec } from '../find/way.ts';
import type { Ground, PathSpec } from './home.ts';
import type { Carrier, Lane, Line } from './rules.ts';

export interface PathsSpec {
  began: Meeting;
  /** Who lets others in hears `ask`, who wants in hears `take`. */
  takes: 'ask' | 'take';
  heard(body: Ask | Take, lane: Lane): void;
}

/** The relays as one of the two: both sides of a pairing listen at the same place. */
export const overRelays = (way: (spec: WaySpec) => Way | undefined): Ground =>
  ({ path: ({ meeting: { root, place }, takes, read }) => way({ root, mine: place, theirs: place, takes, read }) });

/** Words of a talk that are remembered, to know the same one from the other side. A whole talk has six. */
const MOST_WORDS = 16;

interface Stand { spec: Omit<PathSpec, 'read'>; paths: Map<Lane, Path>; read(message: Message, lane: Lane): void; opened?(lane: Lane, path: Path): void }

export class Paths implements Carrier {
  private readonly grounds: [Lane, Ground][];
  private readonly stands = new Set<Stand>();
  private readonly began: Stand;
  private readonly saying = new Set<Promise<boolean>>();

  constructor(grounds: Readonly<Record<Lane, Ground>>, { began, takes, heard }: PathsSpec) {
    this.grounds = Object.entries(grounds) as [Lane, Ground][];
    this.began = { spec: { meeting: began, takes: [takes] }, paths: new Map(), read: (message, lane) => heard(message as Message & (Ask | Take), lane) };
    this.stands.add(this.began);
    this.again();
  }

  /** One of the two was off and is on again: what it lost is opened anew. */
  again(): void { for (const stand of this.stands) this.open(stand); }

  send(body: Ask | Take): void { for (const path of this.began.paths.values()) void path.send(body); }

  talk(meeting: Meeting, word: (word: Word) => Promise<void>, sign: () => void): Line {
    const words = new Map<Lane, Words>();
    const came = new Map<string, Set<Lane>>();
    const stand: Stand = {
      spec: { meeting, takes: ['say', 'got'] },
      paths: new Map(),
      read: (message, lane) => { if (message.t === 'say') sign(); words.get(lane)?.read(message); },
      opened: (lane, path) => {
        words.set(lane, new Words(path, (one) => (isAgain(came, one, lane) ? undefined : word(one))));
        path.onEnd(() => words.delete(lane));
      },
    };
    this.stands.add(stand);
    this.open(stand);
    return {
      say: (one) => {
        const doc = hex(random(8));
        const said = firstYes([...words.values()].map((each) => each.say(one, doc)));
        this.saying.add(said);
        void said.then(() => this.saying.delete(said));
        return said;
      },
      close: () => this.shut(stand),
    };
  }

  /** Hears nobody new, and closes once the last words arrived or were given up: without a "no" the other side would wait on. */
  async end(): Promise<void> {
    this.shut(this.began);
    await Promise.all(this.saying);
    this.close();
  }
  close(): void { for (const stand of [...this.stands]) this.shut(stand); }

  private open(stand: Stand): void {
    for (const [lane, ground] of this.grounds) {
      if (stand.paths.has(lane)) continue;
      const path = ground.path({ ...stand.spec, read: (message) => stand.read(message, lane) });
      if (!path) continue;
      stand.paths.set(lane, path);
      path.onEnd(() => stand.paths.delete(lane));
      stand.opened?.(lane, path);
    }
  }
  private shut(stand: Stand): void {
    this.stands.delete(stand);
    for (const path of [...stand.paths.values()]) path.close();
  }
}

/** The same word by the other way. By the same way once more it was said again, and that is for the reader. */
function isAgain(came: Map<string, Set<Lane>>, word: Word, lane: Lane): boolean {
  const text = JSON.stringify(word);
  const lanes = came.get(text);
  if (lanes && !lanes.has(lane)) { lanes.add(lane); return true; }
  came.delete(text);
  came.set(text, new Set([lane]));
  if (came.size > MOST_WORDS) came.delete(came.keys().next().value!);
  return false;
}

const firstYes = (all: Promise<boolean>[]): Promise<boolean> => new Promise((resolve) => {
  let open = all.length;
  if (!open) resolve(false);
  for (const one of all) void one.then((yes) => { if (yes) resolve(true); else if (!--open) resolve(false); });
});
