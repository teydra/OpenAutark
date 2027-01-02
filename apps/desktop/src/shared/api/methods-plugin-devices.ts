// The calls for plugins on other devices than this one (runtime/plugins/orders/desk.ts): what stands on each device, ordering
// a pause or a removal there, the bar of another device, and the yes to what somebody ordered for this PC. Installing on
// other devices is plugins.install with `on` (methods-plugin-store.ts).
// A PC holds a plugin's folder and runs its program. A phone or a browser holds nothing: it shows the dashboards of the PC it
// looks through, so "on this phone" means that they stand in its bar.
// Owns: these shapes. Never: who may call (runtime/rpc/handlers/plugin-devices.ts) or what a PC does with an order.

import type { PluginDevices } from './methods-plugins.ts';

/** All devices of this person, every PC of the company (a CEO's click), or chosen devices by their `key` in plugins.devices. */
export type PluginTargets = 'mine' | 'company' | string[];

/** How far an order is at a PC. `waits`: it has not said anything of it yet, for example because it is off. */
export type PluginOrderStage = 'waits' | 'works' | 'asks' | 'done' | 'failed' | 'ended';

/**
 * Why a PC did not do it, or does it later (`offline`: it cannot reach the store). With `ended`: somebody there said `no`, the
 * plugin is `absent` there, or the person there did it their `own` way; without one of these another order counts there.
 * With `done` only `own`: the person there had installed it themselves, so it stays theirs.
 */
export type PluginOrderWhy = 'newer' | 'out' | 'gone' | 'changed' | 'more' | 'offline' | 'space' | 'other' | 'no' | 'absent' | 'own';

export type PluginWant = 'install' | 'pause' | 'resume' | 'remove';

/** One icon bar as a PC keeps it. `waits`: this person set it from elsewhere, and that PC has not done so yet. */
export interface PluginBarThere { key: string; off: string[]; order: string[]; waits?: true }

/** One plugin on a PC, as that PC says it. */
export interface PluginThere {
  /** Its folder's name there; the bars name it by that. */
  folder: string;
  /** Its id in the store. */
  store?: string;
  /** What a member installed themselves is `absent` for a CEO, whose order says that it is theirs (`own`). */
  is: 'on' | 'paused' | 'absent';
  /** The version there. */
  hash?: string;
  /** The store lists another version by now. */
  newer?: true;
  /** Only between PCs of one person, and not for an agent: the author wrote it. */
  title?: string;
  dashboard?: boolean;
  devices?: PluginDevices;
}

export interface PluginDevice {
  /** Its public key: the calls name it by that. */
  key: string;
  /** Its row in devices.list, when this PC has one; the settings here name its bar by that. */
  id?: string;
  /** Its number in the company. */
  n: number;
  name: string;
  kind: 'pc' | 'phone' | 'web';
  self?: true;
  online: boolean;
  /** Whose it is, when it is not this person's. */
  user?: string;
  /** What installing there comes to: it happens by itself, waits for a yes there, or the device holds no plugin. */
  install: 'run' | 'ask' | 'no';
  /** It has said how it is. Without that its Autark may be too old for orders, and one waits until it is newer. */
  knows: boolean;
  plugins: PluginThere[];
  /** The icon bars this PC keeps, by the public key of the device that shows them; only between PCs of one person. */
  bars: PluginBarThere[];
  /**
   * What this person ordered for it: of each plugin the order that counts there. `now`: it was done, and since then somebody
   * there changed it, so this is how the plugin stands there.
   */
  orders: { plugin: string; want: PluginWant; stage: PluginOrderStage; why?: PluginOrderWhy; now?: PluginThere['is'] }[];
}

/** What somebody ordered for this PC and what waits for this person's yes, or has it and is not done yet. */
export interface PluginAsk {
  /** Names exactly this order in plugins.answer. */
  mark: string;
  plugin: string;
  /** A readable form of its name in the store; the author's own title is not in it. */
  name: string;
  want: PluginWant;
  /**
   * The version a yes installs here: the hash plugins.install calls `shown`. Also with `pause` and `resume`, when this PC
   * missed the install they stand on.
   */
  shown?: string;
  /** It has a program or uses the internet, so the person ticks that once more (`agreed`). */
  ask: boolean;
  by: string;
  /** This person ordered it themselves, on another device. */
  own?: true;
  /** Whose PC brought it here, when that was a third person's. */
  over?: string;
  on: 'device' | 'mine' | 'company';
  /** This person said yes, and it is not done yet: it downloads, or the store cannot be reached. A no still ends it. */
  agreed?: true;
}

/** What this person ordered and what still counts: also a PC that is linked later follows it. */
export interface PluginStanding {
  /** Names it in plugins.cancel. */
  key: string;
  plugin: string;
  name: string;
  want: PluginWant;
  on: 'device' | 'mine' | 'company';
  /** With `on: 'device'`: its public key. */
  device?: string;
  at: number;
  /** It was ordered on a device that is not linked any more, so no PC follows it. */
  gone?: true;
}

export interface PluginDeviceList {
  /** This person is a CEO: the whole company and other people's PCs can be chosen. */
  company: boolean;
  /** This one first, then this person's, then everybody else's PCs (for a CEO). */
  devices: PluginDevice[];
  asks: PluginAsk[];
  orders: PluginStanding[];
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Every device a plugin can be set for from here, with what stands there. An agent gets it without the authors' titles. */
    'plugins.devices': { params: Record<string, never>; result: PluginDeviceList };
    /**
     * Pauses, continues or removes a plugin from the store on other PCs too; this PC does it at once when it is meant. A PC
     * that is off does it when it is back. What a CEO orders for others reaches only what came there by such an order.
     */
    'plugins.order': { params: { id: string; want: 'pause' | 'resume' | 'remove'; on: PluginTargets }; result: { ok: true } };
    /** Takes back an order of this person's own. Where it was done already, that stays. */
    'plugins.cancel': { params: { key: string }; result: { ok: true } };
    /** The icon bar of one of this person's own devices: what they unticked there, and the order. */
    'plugins.bar': { params: { key: string; off: string[]; order: string[] }; result: { ok: true } };
    /** The person's yes or no to an order that waits at this PC; in Secure mode only their own click. `agreed`: the tick, when `ask` was true. */
    'plugins.answer': { params: { mark: string; yes: boolean; agreed?: boolean }; result: { ok: true } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** An order or what a PC said about its plugins changed: plugins.devices answers anew (topic: system). */
    'plugins.devices': Record<string, never>;
  }
}
