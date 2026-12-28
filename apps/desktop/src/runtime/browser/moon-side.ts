// Moonwalk on a tab of the person's side panel. Main works the tab (main/side-driver/moon-jobs.ts); from here each call of the
// job loop is one host call, the same way browser.act goes there, with the same sites and the same "the person goes first".
// Owns: the name of the job, by which main tells two loops of one agent apart. Never: drives a tab, or decides who may.

import { randomUUID } from 'node:crypto';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { MoonRefused } from '../moonwalk/job-refused.ts';
import { sideCall, type SideCaller, type SideOn } from './side.ts';

export interface SideMoonOptions {
  job?: string;
  /** The tab the job is in, told at its first call and again when a click opened another one. */
  onTab?: (tab: string) => void;
}

/** The calls of one job on the tab `on` names (else the caller's current one in that space). */
export function sideMoon(ctx: SideCaller, on: SideOn, { job = randomUUID(), onTab }: SideMoonOptions = {}): MoonRun {
  let last: string | undefined;
  return async (call) => {
    const { moon, tab } = await sideCall(ctx, { action: 'moon', ...on, moon: { job, call } });
    if (!moon) throw new WorkforceError('internal', "The person's browser gave no answer.");
    if (tab && tab !== last && call.op !== 'end') { last = tab; onTab?.(tab); }
    // A person may have an unsaved draft in either side area. Leave the browser's question open, even on the first visit.
    if (moon.view?.dialog?.type === 'beforeunload') {
      throw new MoonRefused('The browser asks whether to leave this shared tab. I left the question open. Check for unsaved work before leaving.');
    }
    return moon;
  };
}
