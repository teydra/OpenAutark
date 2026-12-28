// One Moonwalk job on one open tab, whoever ordered it: an agent (moon-tool.ts) or the person (moon-person.ts).
// Owns: what a job may start with, the preview's inputs, the tab as the job's page.
// Never: runs the job (moonwalk/work.ts), chooses the tab or who may start a job, asks for an approval, or words the report.

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { isSendName, type MoonPermit } from '../../shared/model/moon-permit.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonLineOptions } from '../moonwalk/ask.ts';
import { moonActive, moonSafe, workJob, type MoonWork as MoonJobWork, type MoonWorked } from '../moonwalk/work.ts';
import { gotchaAction } from '../tools/builtin/gotcha.ts';
import type { MoonGate } from './moon-gate.ts';
import { MoonTabPage } from './moon-page.ts';
import { normaliseUrl } from './page.ts';

/** The job's words and the one press an agent allows are checked; the address it starts at, when it names one. */
export function moonStart(services: RuntimeServices, args: { job: string; url?: string; send?: MoonPermit }): string | undefined {
  if (!args.job.trim()) throw new WorkforceError('bad_request', 'Give Moonwalk a job in words.');
  const { send } = args;
  const sent = send ? [send.button, send.to, send.toField ?? '', ...send.fields.flatMap((f) => [f.name ?? '', f.text]), ...(send.also ?? [])] : [];
  for (const input of [args.job, args.url ?? '', ...sent]) {
    if (/secret:\/\//i.test(input) || moonSafe(services, input) !== input) {
      throw new WorkforceError('bad_request', `Give the job${send ? ', the web address and what to send' : ' and web address'} without secrets or private links.`);
    }
  }
  if (send && !isSendName(send.button)) {
    throw new WorkforceError('bad_request', `Moonwalk presses only a button that does nothing but send, such as Send, Send message or Absenden. "${send.button}" stays with you: leave send out, and it prepares everything up to that press.`);
  }
  if (args.url === undefined) return undefined;
  let url: URL;
  try { url = new URL(normaliseUrl(args.url)); } catch { throw new WorkforceError('bad_request', 'Give a web address (http or https).'); }
  if (url.protocol === 'about:' || url.username || url.password) throw new WorkforceError('bad_request', 'Give a web address without credentials.');
  const closed = refuse(url.href);
  if (closed) throw new WorkforceError('bad_request', closed);
  return url.href;
}

/** On GOTCHA opening an address can publish. The small models of a job never do that in someone's name. */
function refuse(address: string): string | undefined {
  return gotchaAction(address) && 'This address writes on GOTCHA, a public place. Moonwalk leaves it closed; the agent opens it with web.fetch.';
}

/** Check cancellation again after an approval wait. Ending the job must work even after cancellation. */
function preview(signal: AbortSignal, run: MoonRun): MoonRun {
  return async (call) => {
    if (call.op !== 'end') moonActive(signal);
    if (call.op === 'do') {
      // A single approval cannot cover what replaces the first target between clicks.
      if (call.step.do === 'double') return { why: 'No double-clicks in this preview. Choose a single action.' };
      const { last, held } = readKey(call.step.keys ?? '');
      // Even in an agent's own tab, copy and cut could overwrite the person's clipboard.
      const clipboard = call.step.do === 'key' && (((held & 6) && /^(?:c|x|v|insert)$/.test(last))
        || ((held & 8) && (last === 'insert' || last === 'delete')));
      if (call.step.do === 'upload' || call.step.do === 'secret' || clipboard) {
        return { why: 'No files, logins or clipboard shortcuts in this preview.' };
      }
    }
    const answer = await run(call);
    if (answer.view && !/^https?:\/\//i.test(answer.view.raw) && answer.view.raw !== 'about:blank') {
      throw new WorkforceError('forbidden', 'Moonwalk needs an open web page.');
    }
    return answer;
  };
}

/** `url`: as moonStart gave it back. */
export interface MoonWork extends Omit<MoonJobWork, 'page' | 'rules' | 'cut'> {
  human?: boolean;
  run: MoonRun;
  gate: MoonGate;
}

const CUT = { answer: 'An interrupted step may have reached the page. Check the tab before retrying.', plain: 'The last step may still have reached the page.' };

export function workMoon(services: RuntimeServices, work: MoonWork, options: MoonLineOptions = {}): Promise<MoonWorked> {
  const { run, human, gate, ...job } = work;
  const page = new MoonTabPage(preview(work.signal, run), { human, gate, passed: work.url, refuse, signal: work.signal });
  return workJob(services, { ...job, page, cut: CUT }, options);
}
