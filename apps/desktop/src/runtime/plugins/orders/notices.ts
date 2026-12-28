// What the person at a PC reads of an order somebody else made for it: that it was done here, or that it waits for their yes.
// A plugin goes by its name in the store, never by the author's own title: nobody here chose it.
// Owns: these words. Never: when one is said (worker.ts), or the words of the Settings page (ui/settings).

import { pluginLink } from '../../../shared/model/plugins.ts';
import type { NotificationInput } from '../../contracts.ts';
import { readableName } from '../folder.ts';
import { nameOf } from '../store/list.ts';
import type { Order } from './order.ts';
import type { HeldOrder } from './store.ts';

export type OrderNotice = Pick<NotificationInput, 'kind' | 'title' | 'body' | 'route' | 'tag'>;
/** What doing an order changed here. */
export type Changed = 'installed' | 'updated' | 'paused' | 'resumed' | 'removed';

/** Who reads it, by record id, and how the people of the company are called. */
export interface Reader { me: string | undefined; person(ref: string): string }

function byWhom({ order, passer }: HeldOrder, { me, person }: Reader): string {
  const over = passer !== undefined && passer !== order.orderer && passer !== me ? ` It came over a PC of ${person(passer)}.` : '';
  const where = order.scope.on === 'company' ? 'for the whole company' : order.scope.on === 'user' ? 'for all your PCs' : 'for this PC';
  return `${person(order.orderer)} ordered this ${where}.${over}`;
}

function accessOf(order: Order): string {
  const { access } = order.first ?? order;
  if (access?.program) return 'It has a program of its own that can do everything on this PC that you can.';
  return access?.internet ? 'Its dashboard can read what is in Autark and uses the internet.' : 'Its dashboard can read what is in Autark.';
}

export function doneNotice(held: HeldOrder, changed: Changed, folder: string | undefined, reader: Reader): OrderNotice {
  const { order } = held;
  const name = readableName(nameOf(order.plugin));
  const now: Record<Changed, string> = {
    installed: `“${name}” was installed on this PC`, updated: `“${name}” was updated on this PC`, paused: `“${name}” was paused on this PC`,
    resumed: `“${name}” is enabled again on this PC`, removed: `“${name}” was removed from this PC`,
  };
  const then: Record<Changed, string> = {
    installed: `${accessOf(order)} ${order.want === 'pause' ? 'It is paused; you can switch it on' : 'You can pause'} or remove it in Settings, Plugins.`,
    updated: `${accessOf(order)} You can pause or remove it in Settings, Plugins.`,
    paused: 'You can switch it on again in Settings, Plugins.', resumed: 'You can pause or remove it in Settings, Plugins.', removed: 'Its folder is in the trash, or in plugins/.removed on a PC without one.',
  };
  return {
    kind: 'todo', title: now[changed], body: `${byWhom(held, reader)} ${then[changed]}`,
    route: changed === 'removed' || folder === undefined ? '#/settings/plugins' : pluginLink(folder), tag: `plugin-order:${order.id}`,
  };
}

/** Only for the person here. No names of keys, paths or errors, not even on a lock screen. */
export function removalNotice(plugin: string, issue: 'keys' | 'files'): OrderNotice {
  const name = readableName(nameOf(plugin));
  return issue === 'keys' ? {
    kind: 'todo', title: `Keys for “${name}” stayed in Secrets`, route: '#/settings/secrets',
    body: 'Autark removed the plugin on this PC. Check whether you still use its keys before deleting them.',
  } : {
    kind: 'todo', title: `Some data of “${name}” could not be deleted`, route: '#/settings/plugins',
    body: 'The plugin was removed from this PC. Check its settings, its folder in plugin-data and its keys in Settings › Secrets before installing it again.',
  };
}

/** `installs`: a yes puts the plugin on this PC, also when the order is a pause. */
export function askNotice(held: HeldOrder, installs: boolean, reader: Reader): OrderNotice {
  const { order } = held;
  const name = readableName(nameOf(order.plugin));
  const wants = { install: `install “${name}”`, pause: `pause “${name}”`, resume: `switch “${name}” on again`, remove: `remove “${name}”`, bar: '' };
  return {
    kind: 'todo', title: `May Autark ${wants[installs ? 'install' : order.want]} on this PC?`,
    body: `${byWhom(held, reader)} In the store it is ${order.plugin}. Nothing happens before your yes in Settings, Plugins.`,
    route: '#/settings/plugins', tag: `plugin-order:${order.id}`,
  };
}
