// One ask wherever it stands away from its message (A3 rule 4, round 04.12.2026 – owner: "the user sees it but doesn't
// really see it"): the waiting card (tasks/WaitingOnYou.tsx) and a list row (tasks/TodoRow.tsx). It says who asks, about
// which task (a click opens it – tasks/jump.ts openTask), the whole question (never cut), the context (Markdown, three
// lines, then "Show all") and the controls: the ask's own block through AskBlock – never bare – or the caller's quick
// answers (a waiting card). After the answer it is its receipt in the same place ("You answered: …" – the person's line
// stands in the room); a waiting card that changed meanwhile shows why in the card. In the room the asker's message itself
// is the drawing (chat/MessageBody.tsx); in a task's chat the ask strip above the composer leads there (chat/AskStrip.tsx).
// Owns: the card's markup and the context fold.
// Never: answers by itself (AskBlock, the caller's controls), reads the task store, or cuts the question.

import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { AskView } from '../../shared/model/ask-view.ts';
import { AgentAvatar } from '../lib/avatar.tsx';
import { dayZone } from '../lib/day-store.ts';
import { Icon } from '../lib/ui.tsx';
import { openTask } from '../tasks/jump.ts';
import { momentText } from '../tasks/when-text.ts';
import { AskBlock } from './AskBlock.tsx';
import { shownBlock, useAnswered, youAnswered, type AskTarget } from './ask.ts';
import { Markdown } from './markdown.tsx';

/** The context, three lines high until "Show all" (the button only when there is more). */
function Context(props: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 2);
  }, [props.text, open]);
  return (
    <>
      <div ref={box} class={`ask-card-context${open ? '' : ' folded'}`}><Markdown text={props.text} /></div>
      {long && <button type="button" class="text-button ask-card-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</button>}
    </>
  );
}

export interface AskCardProps {
  view: AskView;
  now: number;
  /** "Lena and Ben ask" in place of "<who> asks" (a card several asks hang on). */
  who?: string;
  /** More of the byline after the time ("3 tasks"). */
  meta?: ComponentChildren;
  /** A line in the card above its controls (the waiting card's "This question changed …"). */
  notice?: string;
  /** The caller's receipt (a waiting card's answer); else the block's own once it is answered. */
  answered?: string;
  /** The caller's answers in place of the block (a waiting card's quick answers); null: none. */
  controls?: ComponentChildren;
  /** A click on the question (opens the task at its line). */
  onOpen?: () => void;
  onAnswered?: (summary: string) => void;
}

export function AskCard(props: AskCardProps) {
  const { view } = props;
  const target: AskTarget = { kind: 'task', taskId: view.taskId };
  const own = useAnswered(target);
  const receipt = props.answered ?? own;
  const about = view.about;
  const body = receipt !== undefined
    ? <div class="ask-receipt" role="status"><Icon name="check-circle" size={16} /><span>{youAnswered(receipt)}</span></div>
    : props.controls !== undefined
      ? props.controls
      : view.block && <AskBlock block={shownBlock(view.block, view)} target={target} authorId={view.fromId} onAnswered={props.onAnswered} />;
  return (
    <div class="ask-card" data-ask={view.taskId}>
      <div class="ask-card-by">
        <AgentAvatar agentId={view.fromId} size={20} />
        <span class="ask-card-who">{props.who ?? `${view.from} asks`}</span>
        {about && <button type="button" class="ask-card-about" title="Open the task" onClick={() => openTask(about.id)}>{about.title || 'Its task'}</button>}
        <span>{momentText(view.since, props.now, dayZone.value)}</span>
        {props.meta}
      </div>
      {props.onOpen
        ? <button type="button" class="ask-card-q" title="Open the task" onClick={props.onOpen}>{view.question}</button>
        : <p class="ask-card-q">{view.question}</p>}
      {view.context && <Context text={view.context} />}
      {props.notice && <p class="ask-card-notice" role="status">{props.notice}</p>}
      {body}
    </div>
  );
}
