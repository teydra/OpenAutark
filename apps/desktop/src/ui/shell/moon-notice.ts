// The status line's Moonwalk line: while the person's own job runs, or has ended and was not read yet, and the surface
// that holds its strip (workspace/MoonBar.tsx) and the phone's sheet (workspace/MoonSheet.tsx) are closed. It says the step with [Show] and [Stop], then the answer with
// [Show] and Dismiss. Only for the person's own job: what agents do in a browser is said where they work, never here
// (17.11.2026: a line about every agent at the PC was only in the way – computer-notice.ts).
// Owns: this notice (moonNotice is pure) and its registration (shell/StatusLine.tsx registerShellNotices, once per app
// start). Never: starts a job or words a step.

import { GLOBAL_SPACE, chatSpace } from '../../shared/api/workspace-browser.ts';
import { orderOf, type MoonwalkJob } from '../../shared/model/moonwalk.ts';
import { isChatAreaOpen } from '../lib/shell-state.ts';
import { isMobile, preferences, shownConversationId } from '../lib/store.ts';
import { clearMoonwalk, moonHome, moonSheetOpen, myMoonJob, showMoonTab, stopMoonwalk, watchMoonwalk } from '../workspace/moonwalk.ts';
import { phonePaneOpen } from '../workspace/phone-pane.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from './notices.ts';

export const MOON_NOTICE_ID = 'moonwalk';

export interface MoonNoticeSteps { show(job: MoonwalkJob): unknown; stop(id: string): unknown; clear(): unknown }

/** The line for the person's own job, or null: there is none, or they see it or saw its answer (`seen`). */
export function moonNotice(job: MoonwalkJob | undefined, seen: boolean, steps: MoonNoticeSteps): Notice | null {
  if (!job || seen) return null;
  const show = { label: 'Show', run: () => steps.show(job) };
  const base = { id: MOON_NOTICE_ID, priority: NOTICE_PRIORITY.computer, detail: orderOf(job) };
  if (!job.end) return { ...base, tone: 'info', text: `Moonwalk · ${job.step}`, actions: [show, { label: 'Stop', run: () => steps.stop(job.id) }] };
  const waits = job.end.kind === 'ready' || job.end.kind === 'failed'; // the person's press is missing, or nothing came of it
  return { ...base, tone: waits ? 'warn' : 'info', text: `Moonwalk · ${job.end.text}`, actions: [show], onDismiss: () => { steps.clear(); } };
}

/** The surface with this space's strip is on screen. */
function surfaceOpen(space: string): boolean {
  if (space === GLOBAL_SPACE) return isMobile.value ? phonePaneOpen.value : preferences.value.workspaceOpen;
  const chat = shownConversationId.value;
  return Boolean(chat) && space === chatSpace(chat!) && isChatAreaOpen(chat!);
}

/** Whether the person sees the job, or has seen its answer: closing the pane after that brings no line about it. */
export function seenJobs(): (job: MoonwalkJob | undefined, onScreen: boolean) => boolean {
  let read = '';
  return (job, onScreen) => {
    const one = job ? `${job.id} ${job.startedAt}` : ''; // the ids begin anew with Autark, the app on the phone goes on
    if (job?.end && onScreen) read = one;
    return onScreen || (one !== '' && one === read);
  };
}

/** Registers the provider (once per app start); returns the function that removes it. */
export function registerMoonNotice(): () => void {
  watchMoonwalk();
  const seen = seenJobs();
  return registerNotice(() => {
    const job = myMoonJob();
    return moonNotice(job, seen(job, job !== undefined && (moonSheetOpen.value || surfaceOpen(moonHome(job)))), { show: showMoonTab, stop: stopMoonwalk, clear: clearMoonwalk });
  });
}
