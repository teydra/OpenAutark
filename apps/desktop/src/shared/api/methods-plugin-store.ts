// RPC contract part: the store of plugins other people made (services/plugins writes its list, runtime/plugins/store reads
// it). A plugin from there is a folder in <data>/plugins like any other (methods-plugins.ts); `PluginInfo.store` says where
// it came from. Days are written 2027-01-05.
// Owns: these shapes. Never: behaviour, or the sentences about access (shared/model/plugin-access.ts).

import type { PluginAsk } from '../model/plugin-access.ts';
import type { PluginTargets } from './methods-plugin-devices.ts';
import type { PluginDevices } from './methods-plugins.ts';

/** One plugin of the store. What it is called and says of itself are its author's words; the rest are facts. */
export interface StorePlugin {
  /** '<owner>.<name>', lower case. */
  id: string;
  title: string;
  about?: string;
  /** The name of one of the app's icons; an unknown name shows the common one. */
  icon?: string;
  /** The account on GitHub it comes from. */
  owner: string;
  /** Its folder on GitHub, at exactly this version. */
  url: string;
  dashboard: boolean;
  /** It has a program of its own (plugin.ts or plugin.js). */
  program: boolean;
  internet: boolean;
  /** The day it came into the store. */
  listed: string;
  /** The day this version was first seen. */
  since: string;
  /** The day a newer version that is waiting comes out. */
  next?: string;
  /** How often it was installed, its stars and from how many people: nobody checks them. Only a person gets them. */
  installs?: number;
  stars?: number;
  votes?: number;
  /** PluginInfo.id of the copy installed here. */
  installed?: string;
}

/** The first step of an install or an update: everything there is to know before a yes. Nothing is installed yet. */
export interface StoreLook {
  step: 'look';
  id: string;
  /** The hash of exactly the files this answer describes. The person's second step sends it back. */
  shown: string;
  title: string;
  owner: string;
  url: string;
  /** What it is made of, read from its files; the window says it with accessOf (shared/model/plugin-access.ts). */
  dashboard: boolean;
  program: boolean;
  internet: boolean;
  /** Its dashboard shows on PCs only, or on phones only (plugin.json "devices"); absent: on both. */
  devices?: PluginDevices;
  /** The same as sentences, for whoever has no window. */
  access: string[];
  /** What the person has to fill in for it, and every key it would take; in an update only what the installed version does not ask. */
  asks?: PluginAsk[];
  /** A local update may be a first install elsewhere. All its questions, for the choice of other PCs. */
  asksThere?: PluginAsk[];
  /** It has a program or uses the internet, so the person ticks that once more (`agreed`). */
  ask: boolean;
  files: number;
  bytes: number;
  since: string;
  /** It is installed already, and this would replace it. */
  update?: {
    /** What it has now and had not before; empty: nothing new. */
    grew: ('dashboard' | 'program' | 'internet')[];
    /** What changed in its files, on GitHub. */
    changes: string;
    /** How many files the store brought were changed here since; they go to the Recycle Bin with the old folder. */
    changedHere: number;
    /** It gets a program now, and that is handed the keys the person gave it before. */
    keys?: true;
  };
}

/** The second step: it is installed. `plugin` is its PluginInfo.id. */
export interface StoreDone {
  step: 'done';
  plugin: string;
}

/** Where an installed plugin came from. */
export interface PluginStoreInfo {
  /** Its id in the store. */
  id: string;
  owner: string;
  /** Its folder on GitHub, at the version that is installed. */
  url: string;
  /** The day the installed version was first seen in the store. */
  since: string;
  /** The stars the person of this PC gave it, 1 to 5. */
  stars?: number;
  /** A newer version is out; `since` is the day it was first seen. */
  update?: { since: string };
  /** It is no longer in the store. It keeps working here and gets no updates. */
  ended?: true;
  /** It was taken out of the store and is switched off here until the person switches it on again (plugins.again). */
  out?: 'harmful' | 'broken' | 'name' | 'other';
}

/** The second step when other devices were meant too: it is ordered there, and plugins.devices says how far each of them is. */
export interface StoreOrdered {
  step: 'ordered';
  /** Its PluginInfo.id on this PC, when it is here as well. */
  plugin?: string;
}

declare module '../api/methods-plugins.ts' {
  interface PluginInfo {
    /** It came from the store; absent: somebody made it here or brought its folder. */
    store?: PluginStoreInfo;
  }
}

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * The store: the best matches for `query`, or without one the newest listed first, at most 50. `total`: how many match.
     * `at`: the day the list was written. `notYet`: the store is not open yet, so there is nothing to show and nothing wrong.
     */
    'plugins.find': { params: { query?: string }; result: { at: string; total: number; plugins: StorePlugin[]; notYet?: true } };
    /**
     * Installs a plugin from the store, or updates the installed one, in two steps. The first fetches its files to a side
     * folder and only says what it can access. The second installs exactly those files: an agent sends the same call again,
     * the person's window sends what it showed (`shown`) and the tick (`agreed`) when `ask` was true. A version that moved
     * in between answers with the first step again. In Secure mode an agent is refused.
     * Without `on` it is for the device the person installs it on, and an agent's for every device that looks through this PC. With `on` it is for the
     * devices named there: each PC fetches exactly this version itself, also one that is off now, once it is back.
     */
    'plugins.install': { params: { id: string; shown?: string; agreed?: boolean; on?: PluginTargets }; result: StoreLook | StoreDone | StoreOrdered };
    /** The person's stars for a plugin that is installed from the store, 1 to 5. */
    'plugins.rate': { params: { id: string; stars: number }; result: { ok: true } };
    /** The person switches on again what was taken out of the store. */
    'plugins.again': { params: { id: string }; result: { ok: true } };
  }
}
