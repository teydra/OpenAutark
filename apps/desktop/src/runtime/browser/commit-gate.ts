// Browser-Ask, steps 2–3 (Konrad 05.12.2026): the app itself holds a browser step that sends, posts or pays when the person's
// switch for it says Ask – whatever the agent marked. For a step that could commit (a click, Enter, typing a line break) the
// driver reads its target element (describe), classify-commit tells what it is, and the existing security gate asks with its
// normal card. The fingerprint is narrow – site, kind, role, name and a hash of the form's text – so a "once" fits exactly this
// content: changed text is a new question. The driver checks role and name once more right before it acts (target.ts,
// side-driver/describe.ts). Nothing here when all three switches are open – Trust AI mode always (effective()): no
// describe, no gate.
// 20.12.2026 (audit: an agent ticked "Ich zahle die Gebühr", 500 € + 1.000 €/Jahr): a pay or order button and a box that
// agrees to a fee or an amount count as money (commit-classify.ts), and 'check' can commit; Secure mode refuses them. The
// ask that day added even with money open is gone again (CEO 21.12.2026: in Trust AI "gibt's kein Allow Once, da gibt's
// immer erlauben"): in Trust AI the money agreement and the agent's own judgement decide, as everywhere else there.
// Owns: which steps are affected, which switches ask, the gate call and its fingerprint and card text.
// Never: reads a page, clicks, or decides what a step is (commit-classify.ts) or whether the person agrees (security/service.ts).

import { fingerprintOf } from '../security/policy.ts';
import type { ToolContext } from '../tools/types.ts';
import type { ExpectedTarget, TargetRead } from '../../shared/model/commit-target.ts';
import { classifyBrowserCommit, commitSwitchOf, type BrowserTargetDescription, type CommitClass } from './commit-classify.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { StepOptions } from './batch.ts';
import type { BrowserAction } from './page.ts';
import { readPoint, readTarget } from './target.ts';

/** The step as the gate sees it. */
export interface CommitStep { action: BrowserAction | string; key?: string; value?: string; submit?: boolean }

const ENTER = /^(?:(?:control|ctrl|meta|cmd|command|alt)\+)*(?:enter|numpadenter|return)$/i;

/** A step that could send, post or pay: a click, Enter (with Control/Meta too), or typing a line break. Shift+Enter is a new line. */
export function mayCommit(step: CommitStep): boolean {
  if (step.action === 'click' || step.action === 'double_click' || step.action === 'check') return true;
  if (step.action === 'press') return ENTER.test((step.key ?? '').replace(/\s/g, ''));
  return step.action === 'type' && /[\r\n]/.test(step.value ?? '');
}

const SWITCHES = ['message', 'publish', 'money'] as const;

/** Whether any of the three switches is not open for this agent – only then are steps described at all (Secure mode: money always). */
export function commitAsks(ctx: Who): boolean {
  const security = ctx.services.security;
  if (!security) return false;
  try { return SWITCHES.some((capability) => security.check({ agentId: ctx.agent.id, capability, fingerprint: '' }) !== 'open'); } catch { return true; } // unreadable settings: the step is described and the gate decides (it fails closed)
}

/** The hook for an agent's own browser (batch.ts StepOptions.before): `steps` are the call's steps, in order (they carry the agent's `submit`). */
export function ownBefore(ctx: ToolContext, steps: ReadonlyArray<{ submit?: boolean }>): NonNullable<StepOptions['before']> {
  return async (index, step, page, timeoutMs, at) => {
    // a draw's stroke presses like a click
    const asked: CommitStep = { action: at ? 'click' : step.action, ...(step.key ? { key: step.key } : {}), ...(step.value !== undefined ? { value: step.value } : {}), submit: steps[index]?.submit === true };
    if (!mayCommit(asked)) return undefined;
    const verdict = await commitVerdict(ctx, asked, () => (at ? readPoint(page, at) : readTarget(page, step.target, timeoutMs)));
    if (verdict.blocked) throw new WorkforceError('forbidden', verdict.blocked);
    return verdict.expect;
  };
}

const hostOf = (url?: string): string => { try { return url ? new URL(url).hostname : ''; } catch { return ''; } };
const WHAT = { message: 'send a message', publish: 'publish a post', money: 'pay or order' } as const;

type Who = Pick<ToolContext, 'agent' | 'services'> | { agent: { id: string }; services: ToolContext['services'] };

/** What the step would do whose switch is not open for `ctx`; undefined when nothing holds it. */
function heldBy(ctx: Who, step: CommitStep, target: TargetRead | null): { capability: typeof SWITCHES[number]; found: CommitClass; url?: string } | undefined {
  const desc: BrowserTargetDescription = {
    action: step.action as BrowserAction, ...(step.key ? { key: step.key } : {}), ...(step.action === 'type' ? { typesNewline: true } : {}), ...(target ?? {}),
  };
  const found = classifyBrowserCommit(desc, step.submit === true);
  const capability = commitSwitchOf(found, desc.url);
  const open = (): boolean => { try { return ctx.services.security!.check({ agentId: ctx.agent.id, capability: capability!, fingerprint: '' }) === 'open'; } catch { return false; } };
  return !capability || open() ? undefined : { capability, found, ...(desc.url ? { url: desc.url } : {}) };
}

/** The same look without a question: what the step would do ("pay or order") when its switch is not open. */
export function commitHolds(ctx: Who, step: CommitStep, target: TargetRead | null): string | undefined {
  if (!ctx.services.security || !mayCommit(step)) return undefined;
  const held = heldBy(ctx, step, target);
  return held && WHAT[held.capability];
}

/**
 * Before one affected step: describes it (`read`), classifies it and – when its switch is not open – asks the gate.
 * `blocked` is the refusal for the agent (nothing ran); `expect` the role and name the driver must still find at the click.
 */
export async function commitVerdict(ctx: ToolContext, step: CommitStep, read: () => Promise<TargetRead | null>): Promise<{ blocked?: string; expect?: ExpectedTarget }> {
  const security = ctx.services.security;
  if (!security || !mayCommit(step)) return {};
  const target = await read();
  const held = heldBy(ctx, step, target);
  if (!held) return {};
  const { capability, found } = held;
  const host = hostOf(held.url);
  const role = target?.role ?? '', name = target?.name ?? '';
  const shown = security.redact?.(target?.preview ?? '') ?? target?.preview ?? '';
  const summary = `Browser on ${host || 'a page'}: ${step.action.replace(/_/g, ' ')}${step.key ? ` ${step.key}` : ''}${name ? ` "${name.slice(0, 60)}"` : ''} would ${WHAT[capability]} (${found.reason})${shown ? ` – text: "${shown}"` : ''}`;
  const result = await security.gate({
    agentId: ctx.agent.id, agentName: ctx.agent.name, capability, summary, fingerprint: `${fingerprintOf('browser.commit', { host, kind: found.kind, role, name, text: target?.textHash ?? '' })}:${capability}`,
    ...(ctx.conversationId ? { chatId: ctx.conversationId } : {}), ...(ctx.taskId ? { taskId: ctx.taskId } : {}), runId: ctx.runId, signal: ctx.signal,
  });
  return result.ok ? { expect: { role, name } } : { blocked: result.text };
}
