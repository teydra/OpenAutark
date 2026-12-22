// One ask wherever it stands away from its message: a list row (tasks/TodoRow.tsx) and a held step in a chat
// (chat/HeldStep.tsx). It says who asks, about which task (a click opens it – tasks/jump.ts openTask), the whole
// question (never cut), the context (Markdown, three lines, then "Show all") and the ask's own block. A list row shows the asker's
// overview in place of that context (22.12.2026, tasks/overview.ts): the rest stands in the task's chat, one tap away. After the answer it
// is its receipt in the same place. In the room the asker's message itself is the drawing (chat/MessageBody.tsx).
// Owns: the card's markup and the context fold. Never: answers by itself (AskBlock) or cuts the question.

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
  /** A list row: these words stand under the question instead of the whole context ('': none). */
  overview?: string;
  /** More of the byline after the time (a row's menu button). */
  meta?: ComponentChildren;
  /** The row's answer in place of the block (an "Open" button when the block needs its room). */
  controls?: ComponentChildren;
  /** A click on the question (opens the task at its line). */
  onOpen?: () => void;
  onAnswered?: (summary: string) => void;
}

export function AskCard(props: AskCardProps) {
  const { view } = props;
  const target: AskTarget = { kind: 'task', taskId: view.taskId };
  const receipt = useAnswered(target);
  const about = view.about;
  const context = props.overview ?? view.context;
  const body = receipt !== undefined
    ? <div class="ask-receipt" role="status"><Icon name="check-circle" size={16} /><span>{youAnswered(receipt)}</span></div>
    : props.controls !== undefined
      ? props.controls
      : view.block && <AskBlock block={shownBlock(view.block, { question: view.question, context })} target={target} authorId={view.fromId} onAnswered={props.onAnswered} />;
  return (
    <div class="ask-card" data-ask={view.taskId}>
      <div class="ask-card-by">
        <AgentAvatar agentId={view.fromId} size={20} />
        <span class="ask-card-who">{view.from} asks</span>
        {about && <button type="button" class="ask-card-about" title="Open the task" onClick={() => openTask(about.id)}>{about.title || 'Its task'}</button>}
        <span>{momentText(view.since, props.now, dayZone.value)}</span>
        {props.meta}
      </div>
      {props.onOpen
        ? <button type="button" class="ask-card-q" title="Open the task" onClick={props.onOpen}>{view.question}<Icon name="caret-right" size={14} /></button>
        : <p class="ask-card-q">{view.question}</p>}
      {context && (props.overview === undefined ? <Context text={context} /> : <p class="ask-card-context">{context}</p>)}
      {body}
    </div>
  );
}
