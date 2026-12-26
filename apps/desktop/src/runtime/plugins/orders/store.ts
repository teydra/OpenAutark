// The orders and reports this PC holds, and what it has noted about the orders it carried out. Orders and reports travel
// (devices/sync/kinds/plugin-orders.ts); the notes never do, because no other PC may say what this one has done:
// - an order is carried out once, by the id its orderer gave it: cancelled and sent again, or brought by a second PC, it is
//   still the same one;
// - who brought an order is noted beside it, since a PC judges an order also by whose PC it came from (rules.ts);
// - that an order met its plugin here while it waited is noted, so that a removal in the meantime can be told from a plugin that
//   never was here (worker.ts).
// Owns: these rows (kv 'plugin-orders', 'plugin-orders-from', 'plugin-orders-done', 'plugin-orders-met', 'plugin-orders-paused',
// 'plugin-reports'), and saying that one changed. Never: whether an order counts (rules.ts), or doing what it says.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import {
  ORDERS, orderKey, orderState, readOrder, readReport, readReportKey, REPORTS, type Order, type Report, type Stage, type Why,
} from './order.ts';

const ROWS = 'plugin-orders';
const FROM = 'plugin-orders-from';
const DONE = 'plugin-orders-done';
const MET = 'plugin-orders-met';
const PAUSED = 'plugin-orders-paused';
const HERE = 'plugin-reports';

/** One row changed: made here, so it has to travel, or arrived. */
export interface RowChange { kind: typeof ORDERS | typeof REPORTS; key: string; gone: boolean; made: 'here' | 'came' }
type Listener = (change: RowChange) => void;
const listeners = new WeakMap<Db, Set<Listener>>();

/** Hears every change, also inside a transaction that is not through yet: whoever acts on one reads the rows again later. */
export function onOrderRows(db: Db, listener: Listener): () => void {
  let set = listeners.get(db);
  if (!set) listeners.set(db, (set = new Set()));
  set.add(listener);
  return () => { set.delete(listener); };
}

export interface HeldOrder {
  key: string;
  order: Order;
  /** The record id of the person whose PC brought it; none for an order made on this PC. */
  passer?: string;
  at: number;
}

/** What a note is about. An id is only that order's word, so it counts for nobody else's order and for no other plugin. */
export type OrderName = Pick<Order, 'id' | 'orderer' | 'plugin'>;
export const noteKey = ({ id, orderer, plugin }: OrderName): string => JSON.stringify([id, orderer, plugin]);

/** Where an order stands here. */
export interface OrderNote { stage: Stage; why?: Why; at: number }

export class OrderRows {
  private readonly db: Db;
  private readonly kv: KvRepo;
  constructor(db: Db) { this.db = db; this.kv = new KvRepo(db); }

  order(key: string): Order | undefined { return readOrder(key, this.kv.get(ROWS, key)); }
  orderKeys(): string[] { return this.kv.list(ROWS).map(({ key }) => key); }
  held(): HeldOrder[] {
    return this.kv.list<unknown>(ROWS).flatMap(({ key, value, updatedAt }) => {
      const order = readOrder(key, value);
      return order ? [{ ...this.with(key, order), at: updatedAt }] : [];
    });
  }
  /** One of them as it lies here now. */
  one(key: string): Omit<HeldOrder, 'at'> | undefined {
    const order = this.order(key);
    return order && this.with(key, order);
  }
  private with(key: string, order: Order): Omit<HeldOrder, 'at'> {
    const passer = this.kv.get<string>(FROM, key);
    return { key, order, ...(passer === undefined ? {} : { passer }) };
  }

  /** An order made on this PC. It takes the place of the same person's earlier one about the same plugin at the same place. */
  place(order: Order, at: number): void {
    const key = orderKey(order);
    this.db.tx(() => {
      this.kv.set(ROWS, key, orderState(order), at);
      this.kv.delete(FROM, key);
    });
    this.say({ kind: ORDERS, key, gone: false, made: 'here' });
  }

  /** An order that arrived. */
  take(order: Order, passer: string, at: number): void {
    const key = orderKey(order);
    this.db.tx(() => {
      this.kv.set(ROWS, key, orderState(order), at);
      this.kv.set(FROM, key, passer, at);
    });
    this.say({ kind: ORDERS, key, gone: false, made: 'came' });
  }

  /** An order goes: cancelled on this PC (`here`), or on another one. */
  drop(key: string, made: RowChange['made']): void {
    const had = this.db.tx(() => { this.kv.delete(FROM, key); return this.kv.delete(ROWS, key); });
    if (had) this.say({ kind: ORDERS, key, gone: true, made });
  }

  note(order: OrderName): OrderNote | undefined { return this.kv.get<OrderNote>(DONE, noteKey(order)); }
  setNote(order: OrderName, note: OrderNote): void { this.kv.set(DONE, noteKey(order), note, note.at); }

  /** The plugin lay here while this order waited. */
  met(order: OrderName): boolean { return this.kv.get(MET, noteKey(order)) !== undefined; }
  setMet(order: OrderName, at: number): void { if (!this.met(order)) this.kv.set(MET, noteKey(order), true, at); }
  dropMet(order: OrderName): void { this.kv.delete(MET, noteKey(order)); }

  /** The folders that somebody else's order paused here, each with that order's id. */
  paused(folder: string): string | undefined { return this.kv.get<string>(PAUSED, folder); }
  pausedFolders(): string[] { return this.kv.list(PAUSED).map(({ key }) => key); }
  setPaused(folder: string, id: string, at: number): void { this.kv.set(PAUSED, folder, id, at); }
  dropPaused(folder: string): void { this.kv.delete(PAUSED, folder); }

  report(key: string): Report | undefined {
    const at = readReportKey(key);
    return at && readReport(at.side, this.kv.get(HERE, key));
  }
  reportKeys(): string[] { return this.kv.list(HERE).map(({ key }) => key); }

  /** How this PC is (`here`), or another one: that arrived. The same again is no change. */
  setReport(key: string, report: Report, at: number, made: RowChange['made']): void {
    const before = this.kv.get<Report>(HERE, key);
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(report)) return;
    this.kv.set(HERE, key, report, at);
    this.say({ kind: REPORTS, key, gone: false, made });
  }
  dropReport(key: string, made: RowChange['made']): void {
    if (this.kv.delete(HERE, key)) this.say({ kind: REPORTS, key, gone: true, made });
  }

  private say(change: RowChange): void { for (const listener of listeners.get(this.db) ?? []) listener(change); }
}
