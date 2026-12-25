// A look at a plugin's dashboard (plugins.look): what the runtime asks main for over the host bridge ('plugin.look'), what
// main brings back, and what main and the page in its hidden window say to each other (main/plugin-look.ts,
// ui/plugins/look-page.tsx).
// Owns: these shapes and their limits. Never: behaviour; the words of the answer (runtime/plugins/look.ts).

import type { PluginValues } from './plugin-values.ts';

export interface LookShot {
  /** The window's width in CSS pixels, which is the picture's too. */
  width: number;
  dark: boolean;
}

export interface LookAsk {
  id: string;
  title: string;
  /** The dashboard's document as plugins.open gives it, and its policy. */
  html: string;
  policy: string;
  /** Its policy lets it load from the web: it gets more time to come to rest. */
  internet: boolean;
  /** The person's own look (<data>/theme.css). */
  css: string;
  /** What the dashboard kept (wf.state); what it keeps during the look stays in its window. */
  state: unknown;
  /** What wf.settings gives it. */
  settings: PluginValues;
  /** Samples for wf.call, by the function's name. */
  answers: Record<string, unknown>;
  shots: LookShot[];
}

/** One wf.rpc call the dashboard made. */
export interface LookCall {
  method: string;
  ms: number;
  /** The size of its answer as JSON; 0 when there was none. */
  bytes: number;
  error?: string;
  /** No answer yet when the picture was taken; `ms` is how long it had waited. */
  open?: true;
}

/** What the page in the window saw while one picture was made. */
export interface LookSeen {
  /** The first script error. */
  error?: string;
  /** Its content's width where that is more than the window's: it scrolls sideways. */
  wide?: number;
  /** It had not come to rest: a call was still open. */
  loading?: true;
  /** Its helper never answered, or stopped answering: a script does not end, or the document has none. */
  silent?: true;
  /** It is longer than its picture. */
  cut?: true;
  /** The functions of the plugin's own code it asked for (wf.call) without a sample in `answers`: a look does not run them. */
  code?: string[];
}

export interface LookPicture extends LookShot, LookSeen {
  png: Uint8Array;
  height: number;
  /** In the order they were made; at most LOOK_LIMITS.calls. */
  calls: LookCall[];
}

export interface LookTell { pictures: LookPicture[] }

/** What the page asks main for first. */
export interface LookSpec { src: string; title: string; state: unknown; settings: PluginValues; answers: Record<string, unknown>; css: string; internet: boolean }

export const LOOK_LIMITS = {
  minWidth: 240, maxWidth: 2560,
  /** The first screen: a phone's (below PHONE_BELOW) and a PC's; a longer page grows to at most maxHeight. */
  phoneHeight: 740, pcHeight: 800, maxHeight: 2400,
  /**
   * One picture's time, looks waiting behind the running one, calls told of per picture, calls answered in one look (all its
   * pictures together), the bytes of one page message.
   */
  shotMs: 20_000, waiting: 2, calls: 100, allCalls: 500, bodyBytes: 2_000_000,
} as const;

/** The app's phone layout begins below this width (ui/lib/platform.ts watchLayout). */
export const PHONE_BELOW = 720;

export const LOOK_SHOTS: readonly LookShot[] = [360, 1200].flatMap((width) => [{ width, dark: false }, { width, dark: true }]);
