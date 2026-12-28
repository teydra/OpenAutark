// The card of a step held for the person's answer, inside the chat that asked (11.12.2026, task 24.1.16 – a tester's
// older-person run in Secure mode: the step waited inside the chat turn, the chat showed only "Add to-do … · <1 min · Stop",
// and the way to the card led through a notice into Tasks and back). Right under the work view, where she already is: the
// same card the Tasks page draws (blocks/AskCard.tsx) on the same to-do (tasks/asks.ts heldIn – the ask's
// ledger.askedIn), so an answer here is the answer there, the notice's and Settings › Security's. "Allow once" lets the
// turn go on in front of her; no line of the agent's and no jump. One card at a time: the oldest; the next follows.
// Owns: where the card stands in a chat. Never: answers, words of its own, or a second copy of the ask.

import { askView } from '../../shared/model/ask-view.ts';
import { AskCard } from '../blocks/AskCard.tsx';
import { agentName } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { heldIn } from '../tasks/asks.ts';

export function HeldStep(props: { conversationId: string }) {
  const todo = heldIn(props.conversationId);
  if (!todo) return null;
  const view = askView(todo, { nameOf: agentName, titleOf: (id) => taskViews.peek().get(id)?.title });
  return (
    <div class="held-step" role="region" aria-label="Waits for you" data-task-id={todo.id}>
      <AskCard key={todo.id} view={view} now={Date.now()} />
    </div>
  );
}
