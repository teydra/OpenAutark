// A task as a live chip in a chat (rebuild tasks P6, 30.11.2026 – a task never lives in a chat, it is named there): its
// glyph, title and the state the person sees (task-state.ts: Working, Needs you, Paused, Waiting, Open, Done, Dropped), read
// live from the task cache; a click opens the task (jump.ts openTask – its chat). Two places draw it: a task id written in a
// line (task-refs.ts marks the spot, useTaskChips draws into it – an id no task has stays the plain id) and an older task
// card (a 'task' message from before P2: the chip in the card's place, its words while the task loads, "Removed" once gone).
// Owns: the chip and drawing chips into a rendered text's spots. Never: finds ids in text (task-refs.ts) or changes a task.

import { render } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { TaskStatus } from '../../shared/model/tasks.ts';
import { dayClock, dayZone } from '../lib/day-store.ts';
import { plainPreview } from '../lib/format.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import { useTask } from './task-cache.ts';
import { openTask } from './jump.ts';
import { TASK_STATE_WORDS, taskState } from './task-state.ts';

const GLYPH_ICONS = { open: null, waiting: 'clock', done: 'check', dropped: 'x' } as const;

/** The round mark before the title: a spinner only for a real running turn, else the stored state by shape and icon. The word after the title says it. */
function Glyph(props: { status: TaskStatus; running: boolean }) {
  const icon = GLYPH_ICONS[props.status];
  return (
    <span class={`task-glyph${props.running ? ' running' : ''}`} data-status={props.running ? undefined : props.status} aria-hidden="true">
      {props.running ? <Spinner size={12} /> : icon && <Icon name={icon} size={9} />}
    </span>
  );
}

/**
 * The chip of task `id`. `text`: what stands while it loads or when no task has the id (the id itself in a line, a card's
 * words); `card`: an older task card – a missing task says "Removed" instead of turning back into text.
 */
export function TaskChip(props: { id: string; text: string; card?: boolean }) {
  const task = useTask(props.id);
  if (!task) {
    if (!props.card) return <>{props.text}</>;
    return <span class={`task-chip${task === null ? ' gone' : ' pending'}`}>{plainPreview(props.text, 120) || 'Task'}{task === null && <span class="task-chip-state">Removed</span>}</span>;
  }
  void dayClock.value; // the profile's midnight draws it again, as the cache's next change of the task does
  const state = taskState(task, Date.now(), dayZone.value);
  return (
    <button type="button" class="task-chip" data-state={state} title="Open the task" aria-busy={task.running || undefined} onClick={() => openTask(task.id)}>
      <Glyph status={task.status} running={task.running} />
      <span class="task-chip-title">{task.title}</span>
      <span class="task-chip-state">{TASK_STATE_WORDS[state]}</span>
    </button>
  );
}

/**
 * Draws a chip into every task spot of `root` (task-refs.ts) once `html` stands there, and takes them out when it changes
 * or leaves – the rendered text itself stays as the Markdown component set it.
 */
export function useTaskChips(root: RefObject<HTMLElement>, html: string): void {
  useLayoutEffect(() => {
    const spots = root.current ? [...root.current.querySelectorAll<HTMLElement>('[data-task]')] : [];
    for (const spot of spots) {
      const id = spot.dataset.task ?? '';
      spot.replaceChildren();
      render(<TaskChip id={id} text={id} />, spot);
    }
    return () => { for (const spot of spots) render(null, spot); };
  }, [html]);
}
