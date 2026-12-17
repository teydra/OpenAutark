// The shapes BrowserService answers with: a tab's state as the agent reads it, the state after steps with its change
// list (shared/text/change-list.ts), batch outcomes, the mark taken before steps and tab infos.
// Owns: these shapes. Never: behaviour.

import type { PageLike } from './page.ts';
import type { ChangeList } from '../../shared/text/change-list.ts';
import type { StepRun } from './batch.ts';

export interface PageState {
  tab: string;
  url: string;
  title: string;
  snapshot: string;
  truncated: boolean;
  /** The page shows a human check (captcha) – reported as a fact (human-check.ts). */
  humanCheck?: true;
}

/** A page state after steps: whether and how it changed against the agent's last snapshot of the tab. */
export interface Reviewed extends PageState {
  changed: boolean;
  urlChanged: boolean;
  changes: ChangeList;
  /** The steps opened this tab (or closed theirs): the state is of another tab than the one acted on. */
  newTab?: true;
}

export interface BatchOutcome extends Reviewed, StepRun { total: number }

/** The agent's last snapshot of a tab, with its address and title (refs are per page). */
export interface PageLook { lines: string[]; text: string; url: string; title: string }

/** What the agent last saw of a tab before steps (mark → review). */
export interface Mark { url: string; look?: PageLook; pages: Set<PageLike> }

export interface TabInfo { tab: string; url: string; title: string; active: boolean }
