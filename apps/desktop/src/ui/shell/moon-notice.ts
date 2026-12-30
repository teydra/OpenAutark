// The status line's Moonwalk line: while the person's own job runs. It says the step with [Show] (the live panel) and
// [Stop]. Its answer needs no line: the panel comes back with it (main/moon-window.ts). Only for the person's own job:
// what agents do in a browser is said where they work, never here (17.11.2026: a line about every agent at the PC was
// only in the way – computer-notice.ts).
// Owns: this notice (moonNotice is pure) and its registration (shell/StatusLine.tsx registerShellNotices, once per app
// start). Never: starts a job or words a step.

import { orderOf, type MoonwalkJob } from '../../shared/model/moonwalk.ts';
import { canOpenMoonwalk, myMoonJob, openMoonwalk, stopMoonwalk, watchMoonwalk } from '../workspace/moonwalk.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from './notices.ts';

export const MOON_NOTICE_ID = 'moonwalk';

export interface MoonNoticeSteps { show?: (() => unknown) | undefined; stop(id: string): unknown }

/** The line for the person's own running job, or null. No [Show] where there is no panel to show. */
export function moonNotice(job: MoonwalkJob | undefined, steps: MoonNoticeSteps): Notice | null {
  if (!job || job.end) return null;
  const { show } = steps;
  return {
    id: MOON_NOTICE_ID, priority: NOTICE_PRIORITY.computer, tone: 'info', text: `Moonwalk · ${job.step}`, detail: orderOf(job),
    actions: [...(show ? [{ label: 'Show', run: () => show() }] : []), { label: 'Stop', run: () => steps.stop(job.id) }],
  };
}

/** Registers the provider (once per app start); returns the function that removes it. */
export function registerMoonNotice(): () => void {
  watchMoonwalk();
  return registerNotice(() => moonNotice(myMoonJob(), { show: canOpenMoonwalk() ? openMoonwalk : undefined, stop: stopMoonwalk }));
}
