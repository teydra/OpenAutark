// The parcels of this PC on the public relays (29.12.2026): a company that was left here is gone, and its parcel (company/parcels.ts)
// holds what this PC shared with each device still to be told. With it that device hears the leave or goodbye as the word `gone`,
// at once, about every 30 min and as soon as it knocks, until it confirmed it or the parcel is over.
//   const ways = new CourierWays({ dir, finding, log, now, heard: () => courier.look() });
//   ways.look(parcels);   // the parcels as they are now: opens what is missing, closes what is over
//   ways.close();         // finding went on or off, or another Autark carries
// Owns: one way per device of these parcels. Never: a private key of a device, a link, a phone (the phone apps do not read this word
// yet), or which Autark of this PC carries (courier.ts).

import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { Plain, Word } from '../../../shared/link/find/messages.ts';
import { inboxPlace } from '../../../shared/link/find/roots.ts';
import { docOf } from '../../company/gone-words.ts';
import { deliverable, heardBy, readParcels, type Parcel } from '../../company/parcels.ts';
import type { Logger } from '../../contracts.ts';
import type { Finding } from '../finding.ts';
import { fromB64url } from '../keys.ts';
import { carryFrame } from './carry.ts';
import { GoneWay } from './gone-way.ts';
import type { Due } from './until-got.ts';

export interface CourierWaysDeps {
  dir: string;
  finding: Finding;
  companies?: AppInfo['companies'];
  log: Logger;
  now(): number;
  /** A device confirmed: its parcel changed. */
  heard(): void;
}

/** `from`: this PC's key in that company. */
interface Pair { from: string; to: string }

export class CourierWays {
  private readonly deps: CourierWaysDeps;
  /** By root: two parcels for one device share its way. */
  private readonly ways = new Map<string, GoneWay>();
  constructor(deps: CourierWaysDeps) { this.deps = deps; }

  look(parcels: readonly Parcel[]): void {
    const wanted = new Map<string, Pair>();
    for (const { from, to } of parcels) if (from) for (const { key, kind, root } of to) if (root && kind === 'pc') wanted.set(root, { from, to: key });
    for (const [root, way] of this.ways) {
      if (wanted.has(root)) { way.fresh(); continue; }
      way.close();
      this.ways.delete(root);
    }
    for (const [root, pair] of wanted) if (!this.ways.has(root)) this.ways.set(root, this.open(root, pair));
  }
  close(): void {
    for (const way of this.ways.values()) way.close();
    this.ways.clear();
  }

  private open(root: string, pair: Pair): GoneWay {
    const roots = async () => {
      const [mine, theirs] = await Promise.all([inboxPlace(fromB64url(pair.from)), inboxPlace(fromB64url(pair.to))]);
      return { root: fromB64url(root), mine, theirs };
    };
    const way = new GoneWay(this.deps.finding, roots, {
      answer: () => this.due(pair)[0], due: () => this.due(pair),
      shows: { ...pair, rows: () => this.parcels(pair).flatMap(({ rows }) => rows.filter((row) => row.device.key === pair.from)) as unknown as Plain[] },
    });
    way.ready.catch((error: unknown) => { // the next look tries again
      this.deps.log.debug('no way over the public relays to a device of a parcel', { error: String(error) });
      if (this.ways.get(root) === way) this.ways.delete(root);
    });
    return way;
  }

  /** Read again each time: a parcel may be over or taken back, or that device was told another way. */
  private parcels({ from, to }: Pair): Parcel[] {
    const { dir, companies, log, now } = this.deps;
    try {
      return readParcels(dir, now()).filter((parcel) => parcel.from === from && parcel.to.some(({ key }) => key === to) && deliverable(dir, parcel, companies));
    } catch (error) { log.debug('the parcels could not be read', { error: String(error) }); return []; }
  }
  private due(pair: Pair): Due[] {
    return this.parcels(pair).map(({ leave, rows, told }) => {
      const { left, ...beside } = JSON.parse(carryFrame(leave, rows, told)) as { left: Plain; rows?: Plain[]; told?: string[] };
      const word: Word = { w: 'gone', entry: left, ...(beside.rows ? { rows: beside.rows } : {}), ...(beside.told ? { told: beside.told } : {}) };
      return { doc: docOf(leave), word, told: () => this.told(leave, pair.to) };
    });
  }
  private told(leave: Parcel['leave'], key: string): void {
    this.deps.log.info('a device that was off heard the leave over the public relays', {});
    heardBy(this.deps.dir, leave, key);
    this.deps.heard();
  }
}
