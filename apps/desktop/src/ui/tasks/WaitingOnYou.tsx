// The cards of what waits on the person, at the top of "Needs you" on the Tasks page (P7, Mika's task system; rebuild
// tasks P5: under Needs you, TaskLists.tsx): one card per question (shared/model/waiting-cards.ts bundles them). Each
// card says the question in one sentence – a click on it opens the task it is about –, who asks, since when and how many
// tasks hang on it, with 44-px answers: Yes, ready · Accept / Decline · a short choice's options · Reply (a line of the
// person's own) · Later (back tomorrow 09:00) – or Open for an ask that needs its own tool. One answer reaches every task
// on the card. At most three cards show; "See all" opens the rest (Konrad E4), put-off ones last.
// 04.12.2026 (A3 rule 4): the card is drawn by blocks/AskCard.tsx – who asks, about which task, the whole question (never
// cut) and its context – with these answers as its controls; Open opens the ask at its line (jump.ts openTask), a card
// without an ask the task that waits. Every click shows:
// an answered card turns into its receipt ("You answered: …") in the same place until the page is left (the person's line
// stands in the ask's room); a card whose question changed meanwhile comes back as the current one with "This question
// changed. Here is the current one." in it, or says "Nothing waits on this answer any more." (runtime/tasks/cards.ts).
// Owns: the cards' markup and what a click left in them. Never: the bundling (waiting-cards.ts) or the answer itself (runtime/tasks/cards.ts).

import { t } from '../lib/i18n.ts';
import { useState } from 'preact/hooks';
import { oneLine } from '../../shared/blocks/answer-text.ts';
import { askView, type AskView } from '../../shared/model/ask-view.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { CARD_CHANGED, CARD_GONE, CARDS_SHOWN, changedCard, type WaitingCard } from '../../shared/model/waiting-cards.ts';
import { AskCard } from '../blocks/AskCard.tsx';
import { keepInPlace } from '../blocks/ask.ts';
import { dayZone } from '../lib/day-store.ts';
import { rpc } from '../lib/rpc.ts';
import { agentName } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { openTask } from './jump.ts';
import { applyTask, laterCard } from './page-actions.ts';
import { taskIndex } from './page-data.ts';
import { noteWhenText } from './when-text.ts';

/** "Lena asks", "Lena and Ben ask", "Lena, Ben and 2 more ask". */
export function askers(from: readonly string[], nameOf: (id: string) => string = agentName): string {
  const names = from.map(nameOf);
  if (!names.length) return t('tasks.someoneAsks');
  if (names.length === 1) return `${names[0]} asks`;
  if (names.length === 2) return `${names[0]} and ${names[1]} ask`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more ask`;
}

/** What a click left in a card: the card it shows now (the current one after a change), its receipt or why it changed. */
interface Held { item: WaitingCard; at: number; receipt?: string; notice?: string }

/** The card as an ask: its ask's own view when the page holds it, else the card's words; about the work that waits on it. */
function viewOf(card: WaitingCard, index: ReadonlyMap<string, Task>): AskView {
  const ask = card.askId ? index.get(card.askId) : undefined;
  const waiting = card.waiting[0] ? index.get(card.waiting[0]) : undefined;
  const base: AskView = ask
    ? askView(ask, { nameOf: agentName, titleOf: (id) => index.get(id)?.title })
    : { taskId: card.askId ?? card.waiting[0] ?? card.key, question: card.question, context: card.context, from: agentName(card.from[0] ?? ''), fromId: card.from[0] ?? '', since: card.since };
  const about = base.about ?? (waiting && waiting.id !== base.taskId ? { id: waiting.id, title: waiting.title } : undefined);
  return { ...base, question: card.question, context: card.context, since: card.since, ...(about ? { about } : {}) };
}

function Card(props: { card: WaitingCard; held?: Held; at: number; now: number; onHeld: (entry: Held) => void }) {
  const { card, now, held } = props;
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const zone = dayZone.value;
  const view = viewOf(card, taskIndex.value);
  const run = async (call: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    try { if (await call()) { setReplying(false); setText(''); } } finally { setBusy(false); }
  };
  // One answer for every task on the card; a conflict brings the card that stands now (or none) – shown in this place.
  const answer = (input: { reply?: string; choice?: string; decline?: boolean }, said: string) => run(async () => {
    try {
      for (const task of await rpc.call('tasks.answerCard', { ids: [...card.taskIds], ...input })) applyTask(task);
      props.onHeld({ item: card, at: props.at, receipt: said });
      return true;
    } catch (error) {
      const current = changedCard(error);
      if (current === undefined) { toastError(error, t('tasks.answerError')); return false; }
      props.onHeld(current ? { item: current, at: props.at, notice: CARD_CHANGED } : { item: card, at: props.at, notice: CARD_GONE });
      return true;
    }
  });
  const openLine = () => { const id = card.askId ?? card.waiting[0]; if (id) openTask(id); };
  const count = card.waiting.length;
  const answers = card.kind === 'ready' ? [<button key="y" type="button" class="wcard-btn primary" onClick={() => answer({}, t('tasks.yesReady'))}>{t('tasks.yesReady')}</button>]
    : card.kind === 'accept' ? [
        <button key="a" type="button" class="wcard-btn primary" onClick={() => answer({}, t('tasks.accept'))}>{t('tasks.accept')}</button>,
        <button key="d" type="button" class="wcard-btn" onClick={() => answer({ decline: true }, t('tasks.decline'))}>{t('tasks.decline')}</button>,
      ]
    : card.kind === 'choice' ? (card.options ?? []).map((option, index) => (
        <button key={option.value} type="button" class={`wcard-btn${index === 0 ? ' primary' : ''}`} onClick={() => answer({ choice: option.value }, option.label)}>{option.label}</button>
      ))
    : [<button key="o" type="button" class="wcard-btn primary" onClick={openLine} disabled={!card.askId}>{t('tasks.open')}</button>];
  const controls = held?.notice === CARD_GONE ? null : replying ? (
    <form class="wcard-reply" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void answer({ reply: text.trim() }, oneLine(text.trim(), 160)); }}>
      <textarea rows={2} value={text} placeholder={t('tasks.yourAnswer')} aria-label={t('tasks.yourAnswer')} onInput={(event) => setText((event.currentTarget as HTMLTextAreaElement).value)} autoFocus />
      <div class="wcard-actions">
        <button type="submit" class="wcard-btn primary" disabled={busy || !text.trim()}>{t('tasks.send')}</button>
        <button type="button" class="wcard-btn" onClick={() => { setReplying(false); setText(''); }}>{t('tasks.cancel')}</button>
      </div>
    </form>
  ) : (
    <div class="wcard-actions" aria-disabled={busy}>
      {answers}
      {card.kind !== 'open' && card.kind !== 'accept' && <button type="button" class="wcard-btn" onClick={() => setReplying(true)}>{t('tasks.reply')}</button>}
      {!card.later && <button type="button" class="wcard-btn quiet" onClick={() => run(() => laterCard(card.taskIds))}>{t('tasks.later')}</button>}
    </div>
  );
  return (
    <li class={`wcard${card.later && !held ? ' resting' : ''}`} data-card={card.key} aria-busy={busy}>
      <AskCard view={view} now={now} who={askers(card.from)} onOpen={openLine}
        meta={<span>· <span class="tabular">{count}</span> {count === 1 ? 'task' : 'tasks'}{card.later && card.until !== undefined && <> · Follow up on {noteWhenText(card.until, now, zone)}</>}</span>}
        notice={held?.notice} answered={held?.receipt} controls={controls} />
    </li>
  );
}

export function WaitingCards(props: { cards: readonly WaitingCard[]; now: number }) {
  const [all, setAll] = useState(false);
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
  const list = keepInPlace(props.cards, held, (card) => card.key);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, CARDS_SHOWN);
  const rest = list.length - shown.length;
  return (
    <section class="wcards" aria-label={t('tasks.waitingOnYou')}>
      <ul class="wcard-list">
        {shown.map((entry, index) => (
          <Card key={entry.key} card={entry.item} held={held.get(entry.key)} at={index} now={props.now}
            onHeld={(next) => setHeld((before) => new Map(before).set(entry.key, next))} />
        ))}
      </ul>
      {(rest > 0 || all) && list.length > CARDS_SHOWN && (
        <button type="button" class="wcards-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('tasks.less') : `See all ${list.length}`}</button>
      )}
    </section>
  );
}
