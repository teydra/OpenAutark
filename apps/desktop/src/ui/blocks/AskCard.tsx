// A step held for the person's answer, as a card in the chat it holds up (chat/HeldStep.tsx). It says who asks, about which
// task (a click opens it – tasks/jump.ts openTask), the whole question (never cut), the context (Markdown, three lines, then
// "Show all") and the ask's own block; after the answer, its receipt in the same place. In the Tasks list a question is a row
// like every other (tasks/TodoRow.tsx), in the room the asker's message itself (chat/MessageBody.tsx).
// Owns: the card's markup and the context fold. Never: answers by itself (AskBlock) or cuts the question.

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

export function AskCard(props: { view: AskView; now: number }) {
  const { view } = props;
  const target: AskTarget = { kind: 'task', taskId: view.taskId };
  const receipt = useAnswered(target);
  const { about, context } = view;
  return (
    <div class="ask-card" data-ask={view.taskId}>
      <div class="ask-card-by">
        <AgentAvatar agentId={view.fromId} size={20} />
        <span class="ask-card-who">{view.from} asks</span>
        {about && <button type="button" class="ask-card-about" title="Open the task" onClick={() => openTask(about.id)}>{about.title || 'Its task'}</button>}
        <span>{momentText(view.since, props.now, dayZone.value)}</span>
      </div>
      <p class="ask-card-q">{view.question}</p>
      {context && <Context text={context} />}
      {receipt !== undefined
        ? <div class="ask-receipt" role="status"><Icon name="check-circle" size={16} /><span>{youAnswered(receipt)}</span></div>
        : view.block && <AskBlock block={shownBlock(view.block, view)} target={target} authorId={view.fromId} />}
    </div>
  );
}
