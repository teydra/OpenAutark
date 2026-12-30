// The calm shell around every ask widget (chat, "For you", PWA): optional title and a
// collapsed "why", the widget, and – once answered – a one-line receipt instead of the widget: in the
// chat what the block asked (the person's own line below carries what they picked, B-076).
// 04.12.2026 (A3 rule 4): no `bare` variant – an ask away from its message is drawn by AskCard.tsx (who asks, the whole
// question, its context), which hands this shell the block without what the card already says and words its own receipt.
// Owns: submit flow (busy, error toast, receipt), the answered state per block, Snooze only
// where a to-do stands behind the widget (blocks/snooze.ts), and beside a permission ask's answers "Switch to Trust
// AI" (settings/trust-switch.tsx draws it, only where Secure mode alone holds the step) – behind the choice's "More"
// when it has one (11.12.2026).
// Never: more than one subtle surface.

import { useState } from 'preact/hooks';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import { bringsWork } from '../../shared/blocks/answer-text.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { Icon } from '../lib/ui.tsx';
import { TrustSwitch } from '../settings/trust-switch.tsx';
import { pushToast, toastError } from '../lib/toasts.ts';
import { time } from '../lib/format.ts';
import { askedText, noteAnswered, receiptFor, submitAnswer, submitSnooze, targetKey, useAnswered } from './ask.ts';
import type { AskTarget } from './ask.ts';
import { ASK_WIDGETS } from './registry.tsx';
import { clearDrafts } from './host.ts';
import { canSnooze } from './snooze.ts';

/** A choice with options behind its "More" (ui/Choice.tsx). */
const hasMore = (block: UiBlock): boolean => Array.isArray(block.options) && block.options.some((option) => (option as { more?: unknown } | null)?.more === true);

export interface AskBlockProps {
  block: UiBlock;
  target: AskTarget;
  onAnswered?: (summary: string) => void;
  /** Who asked (a to-do's creator, a line's author), handed to the widget (AskWidgetProps.authorId). */
  authorId?: string;
}

export function AskBlock(props: AskBlockProps) {
  const { block, target } = props;
  const receipt = useAnswered(target);
  const [busy, setBusy] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const key = targetKey(target);
  const Widget = ASK_WIDGETS[block.type];
  const trust = block.type === 'choice' && target.kind === 'task' ? <TrustSwitch taskId={target.taskId} /> : null;
  const behindMore = trust !== null && hasMore(block); // 11.12.2026: a permission ask shows Allow once, No, More

  if (receipt) {
    // In the chat the person's own line below says what they picked: the block keeps what it asked (B-076).
    const shown = askedText(block) ?? receipt;
    return (
      <div class="ask-receipt" role="status" title={shown === receipt ? undefined : receipt}>
        <Icon name="check-circle" size={16} />
        <span>{shown}</span>
      </div>
    );
  }
  if (!Widget) return null;

  const submit = async (answer: unknown) => {
    setBusy(true);
    try {
      const stands = await submitAnswer(target, answer, block.id);
      if (stands === null) {
        pushToast({ title: 'The question has changed', body: 'Your answer to the old one was sent. The new one is still open.' });
        clearDrafts(key);
        return true;
      }
      // A plugin is sent nothing (it reads the answer on its task), so the toast does not say it was.
      if (stands !== undefined) pushToast({ title: `This was already over: ${stands}`, ...(bringsWork(block, answer) && !isPluginAuthor(props.authorId) ? { body: 'Your answer was sent all the same.' } : {}) });
      const summary = stands ?? receiptFor(block, answer);
      clearDrafts(key); // the shell key and every widget sub-key (values, files, note …)
      // A repeating timer comes back at its next ring: no lasting receipt in its place.
      if (!(block.type === 'timer' && block.repeat)) noteAnswered(target, summary);
      props.onAnswered?.(summary);
      return true;
    } catch (error) {
      toastError(error, "Couldn't send the answer");
      return false;
    } finally {
      setBusy(false);
    }
  };

  // F03: the to-do waits and rings again – no receipt, the agent is not woken.
  const snooze = async (until: number) => {
    setBusy(true);
    try {
      const got = await submitSnooze(target, until); // X01: a linked PC's to-do snoozes there
      pushToast({ title: `Snoozed until ${time(got)}` }, 3000);
      return true;
    } catch (error) {
      toastError(error, "Couldn't snooze");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class={`ask-block type-${block.type}`} aria-label={block.title ?? block.type}>
      {(block.title || block.why) && (
        <header class="ask-head">
          {block.title && <span class="ask-title">{block.title}</span>}
          {block.why && (
            <button type="button" class="ask-why-toggle" aria-expanded={whyOpen} onClick={() => setWhyOpen(!whyOpen)} title="Why">
              <Icon name="info" size={14} />
            </button>
          )}
        </header>
      )}
      {whyOpen && block.why && <p class="ask-why">{block.why}</p>}
      <div class="ask-answers">
        <Widget block={block} draftKey={key} submit={submit} busy={busy} snooze={canSnooze(block, target) ? snooze : undefined} authorId={props.authorId} more={behindMore ? trust : undefined} />
        {!behindMore && trust}
      </div>
    </section>
  );
}
