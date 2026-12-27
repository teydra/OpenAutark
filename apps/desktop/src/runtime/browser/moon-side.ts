// Moonwalk on a tab of the person's side panel. Main works the tab (main/side-driver/moon-jobs.ts); from here each call of the
// job loop is one host call, the same way browser.act goes there, with the same sites and the same "the person goes first".
// Owns: the name of the job, by which main tells two loops of one agent apart. Never: drives a tab, or decides who may.

import { randomUUID } from 'node:crypto';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { MoonRefused } from '../moonwalk/job-refused.ts';
import type { ToolContext } from '../tools/types.ts';
import { sideCall, type SideOn } from './side.ts';

/** The calls of one job on the tab `on` names (else the agent's current one in that space). */
export function sideMoon(ctx: ToolContext, on: SideOn, job: string = randomUUID()): MoonRun {
  return async (call) => {
    const { moon } = await sideCall(ctx, { action: 'moon', ...on, moon: { job, call } });
    if (!moon) throw new WorkforceError('internal', "The person's browser gave no answer.");
    // A person may have an unsaved draft in either side area. Leave the browser's question open, even on the first visit.
    if (moon.view?.dialog?.type === 'beforeunload') {
      throw new MoonRefused('The browser asks whether to leave this shared tab. I left the question open. Check for unsaved work before leaving.');
    }
    return moon;
  };
}
