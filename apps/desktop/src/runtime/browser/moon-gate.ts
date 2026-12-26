// Moonwalk at the app's own gate: when the person's switch says Ask, a command that could send, post or pay is held before it
// reaches the page, exactly as a step of browser.act is. This file only says which step of browser.act a command equals; what
// it would press is read by the tab's side (moon-call.ts aim), and commit-gate.ts judges and asks.
// Owns: that translation, and that a command nobody could look at does not run. Never: judges a step itself, asks the person,
// or replaces the guard of the job loop (runtime/moonwalk/guard.ts), which comes before it.

import { WorkforceError } from '../../shared/errors.ts';
import type { ExpectedTarget, TargetRead } from '../../shared/model/commit-target.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import type { MoonCommand } from '../moonwalk/types.ts';
import type { ToolContext } from '../tools/types.ts';
import { commitAsks, commitVerdict, mayCommit, type CommitStep } from './commit-gate.ts';

/** A target can disappear between looks. Only the app's refusal (blocked) ends the whole job. */
export interface MoonVerdict { blocked?: string; retry?: string; expect?: ExpectedTarget }
/** `read` tells what the command would press; null when that thing is gone. */
export type MoonGate = (command: MoonCommand, read: () => Promise<TargetRead | null>) => Promise<MoonVerdict>;

const HELD: readonly [bit: number, name: string][] = [[2, 'Control'], [1, 'Alt'], [4, 'Meta'], [8, 'Shift']];

/** A key as browser.act names it. Space presses what has the focus, so it counts as a click. */
function keyStep(keys: string): CommitStep {
  const { last, held } = readKey(keys);
  if (last === 'space' && !held) return { action: 'click' };
  const key = last === 'enter' ? 'Enter' : last;
  return { action: 'press', key: [...HELD.filter(([bit]) => held & bit).map(([, name]) => name), key].join('+') };
}

/** The steps of browser.act that one command equals, only those that could send, post or pay. */
export function commitSteps(command: MoonCommand): CommitStep[] {
  const steps: CommitStep[] = [];
  switch (command.do) {
    case 'upload': case 'drag': case 'path': case 'press': steps.push({ action: 'click' }); break;
    case 'double': steps.push({ action: 'double_click' }); break;
    case 'key': steps.push({ ...keyStep(command.keys ?? ''), ...(command.submit ? { submit: true } : {}) }); break;
    case 'type': case 'add': case 'change': case 'secret': case 'write':
      steps.push({ action: 'type', value: command.text ?? '' });
      if (command.enter) steps.push({ action: 'press', key: 'Enter', submit: true });
      break;
    default: break;
  }
  return steps.filter(mayCommit);
}

const unread = (reason: string): string =>
  `BLOCKED – not executed. The step could not be checked before it ran (${reason.replace(/\.$/, '').slice(0, 200)}). Nothing of this step happened.`;

/** The gate of one agent's job. With all switches open it reads nothing and costs nothing. */
export function moonGate(ctx: ToolContext): MoonGate {
  return async (command, read) => {
    const steps = commitSteps(command);
    if (!steps.length || !commitAsks(ctx)) return {};
    let target: TargetRead | null;
    try {
      target = await read();
    } catch (error) {
      if (error instanceof WorkforceError && error.code === 'conflict') throw error; // the person has the tab: that is no refusal
      return { retry: unread(error instanceof Error ? error.message : String(error)) };
    }
    if (!target) {
      return { retry: command.n === undefined ? unread('what has the focus could not be read') : `${command.n} is not on the page any more` };
    }
    let expect: ExpectedTarget | undefined;
    for (const step of steps) {
      const verdict = await commitVerdict(ctx, step, async () => target);
      if (verdict.blocked !== undefined) return { blocked: verdict.blocked };
      expect = verdict.expect ?? expect;
    }
    return expect ? { expect } : {};
  };
}
