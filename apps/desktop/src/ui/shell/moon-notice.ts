// The status line's Moonwalk line: while the person's own job runs. It says the step with [Show] (the live panel) and
// [Stop]; when the job asks its person something, the whole question with [Answer]. Its result needs no line: the panel
// comes back with it (main/moon-window.ts). Only for the person's own job: what agents do in a browser is said where they work, never here (17.11.2026: a line about every agent at the PC was
// only in the way – computer-notice.ts).
// Owns: this notice (moonNotice is pure) and its registration (shell/StatusLine.tsx registerShellNotices, once per app
// start). Never: starts a job or words a step.

import { orderOf, type MoonwalkJob } from '../../shared/model/moonwalk.ts';
import { canShowJob, myMoonJob, openMoonwalk, stopMoonwalk, watchMoonwalk } from '../workspace/moonwalk.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from './notices.ts';

export const MOON_NOTICE_ID = 'moonwalk';

export interface MoonNoticeSteps { show?: (() => unknown) | undefined; stop(id: string): unknown }

/** The line for the person's own running job, or null. Where no panel shows this job there is no [Show] or [Answer]: a question then says where it is answered. */
export function moonNotice(job: MoonwalkJob | undefined, steps: MoonNoticeSteps): Notice | null {
  if (!job || job.end) return null;
  const { show } = steps;
  const stop = { label: 'Stop', run: () => steps.stop(job.id) };
  if (job.ask) {
    return {
      id: MOON_NOTICE_ID, priority: NOTICE_PRIORITY.computer, tone: 'warn', whole: true, detail: orderOf(job),
      text: `Moonwalk asks${show ? '' : ` on ${job.device ? job.phone ?? 'your phone' : 'your PC'}`}: ${job.ask.text}`,
      actions: [...(show ? [{ label: 'Answer', run: () => show(), primary: true }] : []), stop],
    };
  }
  return {
    id: MOON_NOTICE_ID, priority: NOTICE_PRIORITY.computer, tone: 'info', text: `Moonwalk · ${job.step}`, detail: orderOf(job),
    actions: [...(show ? [{ label: 'Show', run: () => show() }] : []), stop],
  };
}

/** Registers the provider (once per app start); returns the function that removes it. */
export function registerMoonNotice(): () => void {
  watchMoonwalk();
  return registerNotice(() => {
    const job = myMoonJob();
    return moonNotice(job, { show: job && canShowJob(job) ? openMoonwalk : undefined, stop: stopMoonwalk });
  });
}
