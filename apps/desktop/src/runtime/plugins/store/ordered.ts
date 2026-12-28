// What the store (service.ts) and the orders between PCs (plugins/orders) say to each other about an install: what an order
// asks for, what a step that also means other PCs came to, and why a PC could not install it as it was ordered.
// Owns: these shapes. Never: installs, or decides whether an order counts (orders/rules.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import type { PluginParts } from '../../../shared/model/plugin-access.ts';
import type { StoreRecord } from './record.ts';
/** An install another PC ordered (plugins/orders): exactly this version with no more access than was said there, or nothing. */
export interface OrderedInstall {
  commit: string;
  hash: string;
  access: PluginParts;
  /** What stands from then on about how it came here, seen from what lies here already. */
  came(here: StoreRecord | undefined): StoreRecord['came'];
  /** Asked right before the folder gets its place, after every wait: throws when the order does not count any more. */
  still(): void;
  /** The person here said yes to exactly this order, with their own click: also the yes Secure mode asks for. */
  clicked?: boolean;
  /** Called once the folder has its place, before its program can start. */
  placed?(name: string): void;
}

/** What a step that also means other PCs came to: exactly the version its caller was shown, for the order that names it. */
export interface ForOthers {
  step: 'order';
  pin: { commit: string; hash: string };
  access: PluginParts;
  /** The folder on this PC, when it was meant too. */
  plugin?: string;
}

/** The preceding update left the old folder aside. Try the order once it is back. */
export class WaitingForFolder extends Error {}

/** This PC could install the plugin, but not as it was ordered. */
export class NotAsOrdered extends WorkforceError {
  readonly why: 'newer' | 'more' | 'changed';
  constructor(why: NotAsOrdered['why'], message: string) {
    super('conflict', message);
    this.why = why;
  }
}
