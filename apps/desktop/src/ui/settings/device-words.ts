// Settings › Plugins, the words about other devices: what a yes comes to on each of them, how far an order is there, and why it
// was not done. The runtime sends fixed words only (shared/api/methods-plugin-devices.ts); a sentence is made here alone.
// Owns: these sentences, and which device a plugin cannot be chosen for. Never: decides what a PC does with an order
// (runtime/plugins/orders/rules.ts), or draws (InstallOn.tsx, PluginDevices.tsx, PluginOrders.tsx).

import type { PluginAsk, PluginDevice, PluginOrderWhy, PluginStanding, PluginThere, PluginWant } from '../../shared/api/methods-plugin-devices.ts';
import type { StoreLook } from '../../shared/api/methods-plugin-store.ts';
import { showsOn } from '../../shared/model/plugins.ts';
import { thePc } from './place.ts';
import { BIN } from './store-words.ts';

type DeviceOrder = PluginDevice['orders'][number];
type Fits = Pick<StoreLook, 'devices' | 'dashboard'>;

export const DEVICES_HINT = 'You can also install one on other devices. Choose them before you confirm.';
/** A program does there what the person of that PC can, so it is said once more for them. */
export const OTHERS_PROGRAM = 'On the PC of somebody else it can do the same with their files, their chats and their Autark.';
export const OTHERS_DASHBOARD = 'On the PC of somebody else its dashboard reads what that person can see.';

/** `here`: it is the device this window runs on. */
export const deviceName = ({ name, user }: PluginDevice, here: boolean): string => `${name}${here ? ' (this device)' : ''}${user ? ` · ${user}` : ''}`;

/** Why a plugin cannot be chosen for a device; undefined: it can. A PC also holds one that shows on phones only. */
export function notFor(device: PluginDevice, look: Fits): string | undefined {
  if (device.kind === 'pc') return device.install === 'no' ? 'cannot be installed there' : undefined;
  if (!look.dashboard) return 'has no dashboard to show there';
  if (!showsOn(look.devices, device.kind)) return look.devices === 'pc' ? 'not for phones' : 'only for phones';
  return undefined;
}

const only = (devices: NonNullable<Fits['devices']>): string => `shows on ${devices === 'pc' ? 'PCs' : 'phones'} only`;
/** Said before the yes when its dashboard is not for every kind of device: installed on a PC, one for phones shows on the phones. */
export const showsWhere = ({ devices, dashboard }: Fits): string[] => (dashboard && devices !== undefined ? [`Its dashboard ${only(devices)}.`] : []);

/** What the yes comes to on a device. */
export function comesTo(device: PluginDevice, look: Pick<StoreLook, 'id' | 'shown'> & Fits): string {
  const not = notFor(device, look);
  if (not) return not;
  if (device.kind !== 'pc') return device.id === undefined ? 'looks through another PC of yours: choose that PC too' : `shows its dashboard, from ${thePc}`;
  const there = device.plugins.find(({ store, is }) => store === look.id && is !== 'absent');
  const paused = there?.is === 'paused';
  if (there?.hash === look.shown) return `has this version already${paused ? ', paused' : ''}`;
  const does = there ? 'updates' : 'installs';
  const how = device.install === 'ask' ? `asks for a yes there${device.online ? '' : ' when it is back online'}` : `${does} ${device.online ? 'now' : 'when it is back online'}`;
  const text = paused ? `${how}; it stays paused` : how;
  return device.knows ? text : `${text}; it may need a newer Autark first`;
}

const DOES: Record<PluginWant, string> = { install: 'installs it', pause: 'pauses it', resume: 'switches it on again', remove: 'removes it' };
const DID: Record<PluginWant, string> = { install: 'installed', pause: 'paused', resume: 'switched on again', remove: 'removed' };
const WHY: Record<PluginOrderWhy, string> = {
  newer: 'the store has a newer version by now. Install that one', out: 'it was taken out of the store', gone: 'the store no longer lists it',
  changed: 'its files were changed there', more: 'it can access more than you were shown', offline: 'the store could not be reached',
  space: 'there is no room left', other: 'something went wrong there. Order it again; that PC wrote the reason into its log',
  no: 'somebody there said no', absent: 'it is not there', own: 'somebody there set it another way themselves',
};
const NOW: Record<NonNullable<DeviceOrder['now']>, string> = { on: 'it is enabled there again', paused: 'it is paused there', absent: 'it is not there any more' };

/** How far an order is at a device. */
export function stands({ want, stage, why, now }: DeviceOrder, { online, knows, install, user }: Pick<PluginDevice, 'online' | 'knows' | 'install' | 'user'>): string {
  switch (stage) {
    case 'waits': return !online ? `${install === 'ask' ? 'asks for a yes there' : DOES[want]} when it is back online` : knows ? 'has not answered yet' : 'has not answered yet; it may need a newer Autark first';
    case 'works': return why === 'offline' ? "can't reach the store, and tries again by itself" : online ? 'is working on it' : 'had begun, and goes on when it is back online';
    case 'asks': return 'waits for a yes there';
    case 'done': return why === 'own' && user !== undefined ? `was already installed by ${user}` : now === undefined ? DID[want] : `${DID[want]}, but ${want === 'remove' ? 'it is there again' : NOW[now]}`;
    case 'failed': return want === 'remove' && why === 'other'
      ? 'removal did not finish. Check the plugin and its data on that PC'
      : `not ${DID[want]}: ${WHY[why ?? 'other']}`;
    case 'ended': return `not ${DID[want]}: ${why === undefined ? 'another order counts there' : why === 'own' && want === 'install' ? `${user ?? 'somebody'} has their own there` : why === 'absent' && want === 'install' ? 'it was removed there meanwhile' : WHY[why]}`;
  }
}

/** The same as a line under the plugin's name. */
export const yourOrder = (order: DeviceOrder, device: PluginDevice): string => `Your order: ${stands(order, device)}`;

// ---- the page of another device ----

export const WHICH_HINT = 'Each device has its own bar and its own plugins. What you set for one that is off is done when it is back online.';
export const THEIR_BAR = 'Switch off what you do not want to see on that device; its plugin goes on working. This counts for that device alone.';
export const OWN_FOLDER = 'Not from the store, so it can be paused or removed only on that PC';
const WHAT_GOES = 'Autark deletes its settings, saved state and data folder. Keys chosen from Secrets or still needed elsewhere stay. So do chats, tasks and anything the plugin put or started elsewhere.';
export const GOES_THERE = `Its folder goes to the trash there, or to plugins/.removed without a trash folder. ${WHAT_GOES}`;
export const GOES_HERE = `Its folder goes to ${BIN}. ${WHAT_GOES}`;
/** How a plugin is there now; a dashboard that is not for every kind of device is looked for in vain on the others, so it is said. */
export const runsThere = ({ is, dashboard, devices }: Pick<PluginThere, 'is' | 'dashboard' | 'devices'>): string =>
  is === 'paused' ? 'Paused there' : !dashboard ? 'Enabled there' : devices === undefined ? 'Enabled there, and has a dashboard' : `Enabled there; its dashboard ${only(devices)}`;
/** For a plugin that an order for several devices would still bring there. */
export const NOT_THERE = 'Do not install there';
export const STAYS_WIDE = 'Your order goes on counting for the other devices.';
const NOT_SAID = 'It has not told this PC what it has. It may need a newer Autark first, or to be online once.';

/** The bar was set from here, and the PC that keeps it has not done so yet. */
export const barWaits = ({ kind, online }: PluginDevice): string =>
  kind !== 'pc' ? 'The PC it looks through has not taken this over yet.' : online ? 'It has not taken this over yet.' : 'It takes this over when it is back online.';

/** Why no dashboard stands in the list for its bar. `kept`: a PC of this person keeps its bar. */
export const noBar = ({ kind, knows }: PluginDevice, kept: boolean): string =>
  !kept ? 'It looks through no PC that is linked here' : kind === 'pc' && !knows ? NOT_SAID : 'No plugin there has a dashboard for it';

/** What the list of its plugins says while it is empty. */
export function noPlugins({ kind, knows, user }: PluginDevice): string {
  if (kind !== 'pc') return 'Plugins are kept on a PC. A phone or a browser shows the dashboards of the PC it looks through.';
  return knows ? `${user === undefined ? 'Install' : 'None came by an order. Install'} one from Discover` : NOT_SAID;
}

export const pluginsHint = ({ user }: PluginDevice): string => (user === undefined
  ? 'What you change here is done there by itself.'
  : `You see only what was ordered there for the company. What ${user} installed is not shown.`);

// ---- orders ----

export const ORDERS_HINT = 'A PC that is linked later follows an order for all devices too. When you take an order back, what it did already stays.';
/** A name in the store can be anybody's, so whose it is stands beside it. */
export const byOwner = (name: string, plugin: string): string => `${name} by ${plugin.split('.')[0]}`;
export const WANTS: Record<PluginWant, string> = { install: 'Install', pause: 'Pause', resume: 'Resume', remove: 'Remove' };

const placeOf = (want: PluginWant, on: PluginStanding['on']): string =>
  on === 'company' ? 'in the whole company' : `${want === 'remove' ? 'from' : 'on'} ${on === 'mine' ? 'all your devices' : 'one device'}`;

/** What an order over several devices says, whatever each of them did with it. */
export const standsWide = ({ want, on, gone }: Pick<PluginStanding, 'want' | 'on' | 'gone'>): string =>
  `${WANTS[want]} ${placeOf(want, on)}${gone ? '. It was ordered on a device that is not linked any more, so no PC follows it' : ''}`;

/** Who wants it, and for what; also when it came here over the PC of a third person. */
export const askedBy = ({ by, own, over, on }: Pick<PluginAsk, 'by' | 'own' | 'over' | 'on'>): string =>
  `${own ? 'You ordered this on another device, for' : `Ordered by ${by} for`} ${on === 'company' ? 'the whole company' : on === 'mine' ? `all ${own ? 'your' : 'their'} devices` : thePc}${over === undefined ? '' : `. It came here over a PC of ${over}`}`;
