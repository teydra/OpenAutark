// RPC contract part: the plugins in <data>/plugins (runtime/plugins), one folder each, and the dashboard a plugin brings.
// Which dashboards stand in which device's bar and which plugins are paused is the settings section `plugins` (shared/model/system.ts);
// which ones that means for the plugins there are is shared/model/plugins.ts.
// Owns: these shapes. Never: behaviour.

/** The one kind of device a plugin's dashboard is made for. */
export type PluginDevices = 'pc' | 'phone';

export interface PluginInfo {
  /** The folder's name in <data>/plugins. */
  id: string;
  /** plugin.json "title", else the dashboard's <title>, else the folder's name. */
  title: string;
  about?: string;
  /** The name of one of the app's icons, or a picture as a data: address (icon.svg or icon.png in the folder). */
  icon?: string;
  /** The HTML file it shows, from its folder; absent: a plugin without a picture of its own. */
  dashboard?: string;
  /** plugin.json "devices": its dashboard shows on PCs only, or on phones only; absent: on both. Its program runs on a PC either way. */
  devices?: PluginDevices;
  /** plugin.json "internet": its dashboard asks to load from the web. */
  internet: boolean;
  /** The web is held back from it because this company runs in Secure mode. */
  internetHeld?: true;
  paused: boolean;
  /** Its own code (plugin.ts or plugin.js), which can do on this PC what any program of the person can; absent: it has none. */
  code?: PluginCodeInfo;
  /** Its plugin.json asks the person for something: the names of what is still missing, [] when all is there. Absent: it asks for nothing. */
  needs?: string[];
  /** What is wrong with it, for whoever builds it: what and where, in one line. The last good version stays in use. */
  problem?: string;
  /** Its folder on the PC. */
  path: string;
  createdAt: number;
  /** The newest time in its folder in ms: a new one reloads an open dashboard. */
  updatedAt: number;
}

/** A plugin's own code as Settings shows it. Nothing here limits the code: it is what Autark knows about it. */
export interface PluginCodeInfo {
  file: string;
  /**
   * waiting: Secure mode, and the person has not said yes to exactly these files. off: paused, or its code cannot run
   * here; `problem` says why (this Autark runs none, or Secure mode cannot check its files). resting: it ended by itself
   * and starts at its next call. failed: it stays off until a file changes or it is resumed; `problem` says why.
   */
  status: 'waiting' | 'off' | 'starting' | 'running' | 'resting' | 'failed';
  /** The hash of the files as they are now: plugins.allow says yes to this and to nothing else. */
  mark: string;
  /** The names of the tools it gives every agent. */
  tools?: string[];
  /** It adds lines before an agent's turn. */
  turns?: true;
  /** The names of the model providers it brings. */
  providers?: string[];
  /** The calls of Autark it has made since it started, by name. */
  calls?: string[];
}

/** A dashboard as it looks in the app, drawn out of sight (plugins.look). */
export interface PluginLook {
  /** PNG files on this PC, each of the whole page; the next look at the same plugin replaces them. `cut`: the page is longer than its picture. */
  pictures: Array<{ file: string; width: number; height: number; dark: boolean; cut?: true }>;
  /** The wf.rpc calls it made for the first picture: how long each took and the size of its answer. */
  calls: Array<{ method: string; ms: number; bytes: number; error?: string }>;
  /** What went wrong, one sentence each; empty: nothing did. */
  problems: string[];
}

declare module '../api/methods.ts' {
  interface Methods {
    'plugins.list': { params: void; result: PluginInfo[] };
    /** A dashboard as one document with everything it links from its folder, and the policy (Content-Security-Policy) it runs under. */
    'plugins.open': { params: { id: string }; result: { html: string; policy: string } };
    /** The same document at a short-lived address of this runtime, for a browser. */
    'plugins.link': { params: { id: string }; result: { url: string; expiresAt: number } };
    /** Pictures of a dashboard with its real data, for whoever builds it: 360 and 1200 px wide, light and dark, unless `width` or `dark` picks. `answers` holds a sample for each function it asks with wf.call, whose code a look does not run. */
    'plugins.look': { params: { id: string; width?: number; dark?: boolean; answers?: Record<string, unknown> }; result: PluginLook };
    /**
     * Copies a plugin's folder from anywhere on the PC into <data>/plugins; a taken name gets a number. One with a program
     * (plugin.ts or plugin.js) is copied only with `program`: the person has read what that means. Without it nothing is
     * copied and the answer names the file.
     */
    'plugins.add': { params: { path: string; program?: boolean }; result: { id: string; program?: undefined } | { id?: undefined; program: string } };
    /** Takes a plugin away: its folder goes to the Recycle Bin (plugins/.removed on a computer without one); what it saved in Autark is deleted, and what the person
     *  filled in for it. `kept`: the names of its keys that stay in the catalog, because another PC of the person may still use them. */
    'plugins.remove': { params: { id: string }; result: { ok: true; kept?: string[] } };
    /** The person's yes to a plugin's code in Secure mode, for the files with this mark (PluginInfo.code.mark). Files that changed meanwhile: `conflict`. */
    'plugins.allow': { params: { id: string; mark: string }; result: { ok: true } };
    /** Calls a method the plugin's own code offers (autark.method), for its dashboard: wf.call. */
    'plugins.call': { params: { id: string; name: string; input?: unknown }; result: { value: unknown } };
    /** What a dashboard keeps (wf.state): one value per plugin, the same on every device. */
    'plugins.state': { params: { id: string }; result: { state: unknown } };
    'plugins.keep': { params: { id: string; state: unknown }; result: { ok: true } };
    /** An error a dashboard ran into on a screen; it stands in `problem` until its folder changes or it runs without one. */
    'plugins.failed': { params: { id: string; error: string }; result: { ok: true } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** Something in <data>/plugins changed, or a plugin was paused, resumed or ran into an error (topic 'system'). */
    'plugins.updated': { plugins: PluginInfo[] };
    /** What this plugin keeps (plugins.state) was written; the value is asked for. At most four a second for each plugin (topic 'system'). */
    'plugins.kept': { id: string };
  }
}
