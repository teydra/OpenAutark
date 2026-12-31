// Moonwalk at the app's own gate: when the person's switch says Ask, a command that could send, post or pay is held before it
// reaches the page, exactly as a step of browser.act is. This file only says which step of browser.act a command equals; what
// it would press is read by the tab's side (moon-call.ts aim), and commit-gate.ts judges and asks.
// The person's own job (moon-person.ts) asks nobody: they sit in front of it, so such a step is left for them to press.
// Owns: that translation, and that a command nobody could look at does not run. Never: judges a step itself, asks the person,
// or knows what the job orders: that the worker judges as it chooses its step (runtime/moonwalk/rules.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { ExpectedTarget, TargetRead } from '../../shared/model/commit-target.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import type { MoonCommand } from '../moonwalk/types.ts';
import type { ToolContext } from '../tools/types.ts';
import { commitAsks, commitHolds, commitVerdict, mayCommit, type CommitStep } from './commit-gate.ts';

/** A target can disappear between looks. Only the app's refusal (blocked) ends the whole job. */
export interface MoonVerdict { blocked?: string; retry?: string; expect?: ExpectedTarget }
/** `read` tells what the command would press; null when that thing is gone. */
export type MoonGate = (command: MoonCommand, read: () => Promise<TargetRead | null>) => Promise<MoonVerdict>;

const HELD: readonly [bit: number, name: string][] = [[2, 'Control'], [1, 'Alt'], [4, 'Meta'], [8, 'Shift']];

/** Keep even modified Enter and Space until we know whether the key activates a button or goes to a field. */
function keySteps(command: MoonCommand): CommitStep[] {
  const { last, held } = readKey(command.keys ?? '');
  if (last !== 'enter' && last !== 'space') return [];
  const submit = command.submit ? { submit: true } : {};
  if (last === 'space' && !held) return [{ action: 'click', ...submit }];
  const key = last === 'enter' ? 'Enter' : last;
  return [{ action: 'press', key: [...HELD.filter(([bit]) => held & bit).map(([, name]) => name), key].join('+'), ...submit }];
}

/** The steps of browser.act that one command equals, only those that could send, post or pay. */
export function commitSteps(command: MoonCommand): CommitStep[] {
  const steps: CommitStep[] = [];
  switch (command.do) {
    case 'upload': case 'drag': case 'press': case 'touch': steps.push({ action: 'click' }); break;
    case 'double': steps.push({ action: 'double_click' }); break;
    case 'key': return keySteps(command);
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
export const moonGate = (ctx: ToolContext): MoonGate =>
  gateOf(() => commitAsks(ctx), (step, target) => commitVerdict(ctx, step, async () => target));

/** The gate of the person's own job: what a switch of theirs holds for agents, Moonwalk leaves for them to press. */
export function personGate(services: ToolContext['services']): MoonGate {
  const who = { agent: { id: HUMAN_ID }, services };
  return gateOf(() => commitAsks(who), async (step, target) => {
    const would = commitHolds(who, step, target);
    return would ? { blocked: `The next press would ${would}${target.name ? ` ("${target.name.slice(0, 60)}")` : ''}. Your security settings ask before that, so I left it for you to press.` } : {};
  });
}

function gateOf(asks: () => boolean, judge: (step: CommitStep, target: TargetRead) => Promise<{ blocked?: string; expect?: ExpectedTarget }>): MoonGate {
  return async (command, read) => {
    const steps = commitSteps(command);
    if (!steps.length || !asks()) return {};
    let target: TargetRead | null;
    try {
      target = await read();
    } catch (error) {
      if (error instanceof WorkforceError && error.code === 'conflict') throw error; // the person has the tab: that is no refusal
      return { retry: unread(error instanceof Error ? error.message : String(error)) };
    }
    if (!target) {
      if (command.do === 'touch') return { retry: unread('nothing could be read at that place') };
      return { retry: command.n === undefined ? unread('what has the focus could not be read') : `${command.n} is not on the page any more` };
    }
    // On a button the key activates that button, not the default submit of its form. Fields keep the normal key rules.
    const button = command.do === 'key' && (target.role?.toLowerCase() === 'button' || /^(button|submit|image|reset)$/.test(target.inputType ?? ''));
    let expect: ExpectedTarget | undefined;
    for (const step of steps) {
      let action = step;
      if (button) action = { action: 'click', submit: step.submit === true };
      else if (step.key?.endsWith('Shift+Enter') && (!target.focusEditable || step.submit || step.key !== 'Shift+Enter')) {
        // Only a plain Shift+Enter in a multiline editor is a newline. Classify other chords
        // as a possible submit. The actual key delivered to the page never changes.
        action = { ...step, key: step.key.replace('Shift+', '') };
      }
      const verdict = await judge(action, target);
      if (verdict.blocked !== undefined) return { blocked: verdict.blocked };
      expect = verdict.expect ?? expect;
    }
    return expect ? { expect } : {};
  };
}
