// Agents in the person's browser tabs (the global pane, a chat's area beside its messages) – the call the runtime sends to
// main (host op `sideBrowser`, main/side-driver/**) and its answer. Agents reach its tabs through the DevTools protocol,
// with their named cursor drawn in the page and the person's input going first; a tab an agent opens carries the agent
// and the chat. Its tabs live in spaces: 'global' (where the person works), 'chat:<id>' (shared by everyone in that chat)
// and 'agent:<id>' (an agent's own area on its agent page).
// Owns: the call/answer shapes and their limits. Never: behaviour.

import type { MotionStyle } from './pointer-motion.ts';
import type { ExpectedTarget, TargetRead } from './commit-target.ts';
import type { MoonAnswer, MoonCall } from './moon-call.ts';

export const SIDE_TEXT_MAX = 24_000;
export const SIDE_STEPS_MAX = 20;
export const SIDE_WAIT_MAX_MS = 30_000;
/**
 * 01.12.2026 (review of PR #69, B1): an act starts no new step once this long has passed since it began and answers with
 * the steps done (`timeUp`) – a hand-like click takes ~1.6 s at pace 1 and ~2.3 s at Slow (1.5), so 20 steps outlast any
 * fixed wait, and a call the runtime gave up on while main went on clicking would be sent again and click twice.
 */
export const SIDE_ACT_BUDGET_MS = 35_000;
/**
 * How long the runtime waits for one side-browser call (host-electron.ts): an act's budget plus its last step – a hand
 * move ≤ 8 s, a drag's way there and held path ≤ 8 s each, a navigation it starts ≤ 10 s – and the look afterwards,
 * with room for a slow page; a wait for the page (SIDE_WAIT_MAX_MS) fits too.
 */
export const SIDE_CALL_MAX_MS = 120_000;

/**
 * `describe` (Browser-Ask, 05.12.2026): reads what the one step in `steps` would act on (`target`), runs nothing.
 * `moon` (26.12.2026): one call of a Moonwalk job (side-driver/moon-jobs.ts).
 */
export type SideAction = 'tabs' | 'open' | 'close' | 'snapshot' | 'find' | 'act' | 'describe' | 'screenshot' | 'text' | 'console' | 'network' | 'eval' | 'wait' | 'moon';

export type SideStepAction =
  | 'click' | 'double_click' | 'right_click' | 'hover' | 'fill' | 'type' | 'press' | 'select' | 'check' | 'uncheck'
  | 'scroll' | 'scroll_into_view' | 'back' | 'forward' | 'reload' | 'drag' | 'draw';

export interface SideActStep {
  action: SideStepAction;
  /** A ref from the tab's last snapshot or find ('s123'). */
  ref?: string;
  /** Viewport CSS px, when there is no ref (click/hover/scroll at a point). */
  x?: number;
  y?: number;
  value?: string;
  /** `value` is a stored secret's (`secret://`): wherever the page shows it, also one digit per field, it is hidden. */
  secret?: boolean;
  values?: string[];
  key?: string;
  dx?: number;
  dy?: number;
  /** drag: where it lets go – an element's ref, or a point in the visible page (CSS px). The start is `ref` or `x`/`y`. */
  toRef?: string;
  toX?: number;
  toY?: number;
  /** draw: one mouse, stroke after stroke, each at `t` ms from the step's start, `d` ms long; points count from `ref`'s
   *  top-left, else the visible page's. `x`/`y` are the first point. */
  strokes?: Array<{ t: number; d: number; points: Array<{ x: number; y: number }> }>;
  /** A step the person was asked about: the driver acts only while its element still has this role and name (else nothing happens). */
  expect?: ExpectedTarget;
}

export interface SideBrowserCall {
  action: SideAction;
  /** A side tab id ('web-…'); default the space's shown tab. */
  tab?: string;
  /** The space a call without a tab means, and where a new tab opens: 'global' (default) or 'chat:<id>'. */
  space?: string;
  /** The agent acting (its named cursor in the page; the opener of a tab it opens). */
  agent: { id: string; name: string };
  /** The chat the agent works for (the opener of a tab it opens). */
  chat?: string;
  /** close: also a tab that is not this agent's own, or that the person has in front of them – the agent works in Trust AI mode, or the person asked for it. */
  asked?: boolean;
  url?: string;
  /**
   * open: true – a tab of its own; false – the tab named, else the space's tab; left out – the agent's preview tab in
   * that space (new when it has none), which its next page takes over until the person uses it. `show`: the person's
   * browser shows it at once (browser.show).
   */
  newTab?: boolean;
  show?: boolean;
  query?: string;
  /** act: one step, or several (stops at the first failing one). */
  steps?: SideActStep[];
  /** snapshot: the whole tree instead of the changes since this agent's last look. */
  full?: boolean;
  expression?: string;
  pattern?: string;
  errorsOnly?: boolean;
  limit?: number;
  /** network: the response body of this request. */
  requestId?: string;
  /** `cancel`: ends this agent's waits on the tab now (its call was stopped or ran out of time). */
  wait?: { text?: string; gone?: string; url?: string; change?: boolean; idle?: boolean; timeoutMs?: number; cancel?: boolean };
  region?: { x: number; y: number; width: number; height: number };
  maxEdge?: number;
  motion?: MotionStyle;
  /** moon: which job of this agent, and what it asks. `tab` counts at its beginning; from there it goes where the page leads. */
  moon?: { job: string; call: MoonCall };
  /** The person's `pointer.pace` setting for a human move (pointer-pace.ts; undefined: the side browser's default). */
  pace?: number;
  /**
   * 25.11.2026 (Secure mode with the web not open everywhere): the sites open without asking. With it, the tab this call
   * drives (open, act, eval) holds back every top-level move – a click, a form, the page's script, a redirect hop, a
   * new tab it opens – to any other site than these, the one this open goes to (for this call only) and the one the
   * tab shows, until the person uses that tab. Without it the tab's guard goes off (Trust AI mode, web open).
   */
  web?: SideWeb;
}

/** What Secure mode lets an agent's side tab reach without asking (side-driver/guard.ts). */
export interface SideWeb { sites: string[] }
export const SIDE_WEB_SITES_MAX = 500;

/** `mine`: this agent opened it and nobody else took it over, so it is its to close. */
export interface SideTabInfo { id: string; url: string; title: string; active: boolean; by?: string; mine?: boolean }

export interface SideBrowserResult {
  ok: boolean;
  /** Why it failed, as one sentence for the agent. */
  error?: string;
  tab?: string;
  url?: string;
  title?: string;
  /** snapshot / find / text / console / network / eval output (capped at SIDE_TEXT_MAX). */
  text?: string;
  /** act: what changed in the page (added/removed lines, dialogs, address). */
  changes?: string;
  /** How many steps of an act ran (all on success). */
  done?: number;
  /** act: stopped before step `done + 1` because its time was up (SIDE_ACT_BUDGET_MS); the steps after `done` never started. */
  timeUp?: boolean;
  image?: { data: string; mime: string; width: number; height: number };
  tabs?: SideTabInfo[];
  /** open: the agent's other tabs still open in that space, to close when no longer needed. */
  leftovers?: string[];
  /** The page asks for a human check (captcha). */
  humanCheck?: boolean;
  /** open: whether the person sees the tab now (its pane shows it and the window is on screen); missing: unknown. 6A2/8-1.13 */
  shown?: boolean;
  /** Refused because the person used this tab within the last 2 s. */
  personActive?: boolean;
  /** describe: what the step's element is (null: nothing there to read, e.g. no focused element). */
  target?: TargetRead | null;
  moon?: MoonAnswer;
}
