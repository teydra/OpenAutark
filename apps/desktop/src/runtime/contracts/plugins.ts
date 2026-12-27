// The plugins of <data>/plugins as members of RuntimeServices (merged by module augmentation, like the other late
// additions in this folder). `plugins` is the folders and their pages: runtime/plugins/service.ts, created and started in
// compose/services.ts, closed by the compose/lifecycle.ts stop step 'plugins'. `pluginCode` is what their own code offers
// and the one way to ask it: runtime/plugins/code.ts. Whoever uses an offer (tools, a turn, a provider login) knows only this.
// Owns: the members' declaration only. Never: behaviour.

import type { AskOptions } from '../plugins/host/process.ts';
import type { AskKind, Offers } from '../plugins/host/protocol.ts';
import type { OrderDesk } from '../plugins/orders/desk.ts';
import type { Plugins } from '../plugins/service.ts';
import type { PluginSettingsStore } from '../plugins/settings.ts';
import type { PluginStore } from '../plugins/store/service.ts';

/** What the code of one plugin offers now. */
export interface PluginOffers extends Offers {
  id: string;
  title: string;
}

export interface PluginCode {
  /** The plugins whose code may run now, with what they offer; one that rests until its next call too. Never a paused, refused or failed one. */
  offers(): readonly PluginOffers[];
  /** Asks one of them; starts it when it rests. A plain WorkforceError when it is gone, late or its code failed. */
  ask(id: string, kind: AskKind, name: string, input: unknown, options?: AskOptions): Promise<unknown>;
  /** Called each time offers() answers something new; returns how to stop it. */
  onChange(listener: () => void): () => void;
}

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The plugins on this PC: the list, their pages, adding and removing. Missing = not wired (fakes). */
    plugins?: Plugins;
    /** The store of plugins other people made: finding, installing, updating. Missing = not wired (fakes). */
    pluginStore?: PluginStore;
    /** Plugins on other devices: ordering, the list, the yes here. Missing = not wired (fakes, no store). */
    pluginOrders?: OrderDesk;
    /** The plugins' own code. Missing = not wired (fakes, a build without the plugin host). */
    pluginCode?: PluginCode;
    /** What the person gave the plugins, and the keys their code keeps. Missing = not wired (fakes). */
    pluginSettings?: PluginSettingsStore;
  }
}

export type { Plugins };
