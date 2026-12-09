// The small model tag under a message or a task (B-050 K6, the owner's 28.10. "wenn man ein Modell angibt, wird das
// einfach unter der Nachricht hingeschrieben … So würde ich das auch bei Task machen"): a person's message that asked
// for a model (meta.modelHint, stamped by the runtime) shows its short name; Auto shows nothing. B-083 (owner 08.11.:
// a picked model is "nur … ein kleiner Tipp"): every stamp reads "Suggested: …", also an older one stamped `pinned`.
// An external author's tag is never shown (its meta is untrusted). Kept apart from the model a message was written
// on (meta.model – only in the time's tooltip): this one is a recommendation for whoever takes the work.
// Owns: which messages carry a tag, and its words. Never: renders, or loads the model catalog (`nameOf`).

import type { Message, ModelTag } from '../../shared/model/chat.ts';
import { EFFORT_LABEL } from './live-text.ts';
import type { Row } from './message-rows.ts';

export interface ModelTagView {
  /** The model's short name (the catalog's, else the id's last segment). */
  name: string;
  /** What the row shows: "Suggested: <name>" – a pick is a tip for the agent, not the model that answers. */
  label: string;
  /** Always false since B-083 (every stamp is a suggestion); kept while ModelTagMark.tsx still reads it. */
  pinned: boolean;
  /** The tooltip: "Suggested: …", with the effort when one was suggested. */
  title: string;
}

type NameOf = (id: string) => string | undefined;

function view(hint: ModelTag | undefined, nameOf: NameOf): ModelTagView | undefined {
  if (!hint || typeof hint.modelId !== 'string' || hint.modelId === 'auto') return undefined;
  const name = nameOf(hint.modelId);
  if (!name) return undefined;
  const effort = !hint.effort ? '' : ` · ${Object.prototype.hasOwnProperty.call(EFFORT_LABEL, hint.effort) ? EFFORT_LABEL[hint.effort as keyof typeof EFFORT_LABEL] : hint.effort}`;
  // 0.3.42 finding (task 24.4.34): the pick is a tip, not a switch – the agent may answer on its own model. The visible
  // text says so ("Suggested: Haiku 5.5"); a bare model name read as the model that answered.
  return { name, label: `Suggested: ${name}`, pinned: false, title: `Suggested: ${name}${effort} – a tip for the agent; the reply's time shows the model that wrote it` };
}

/** The tag of a person's or an agent's message; none for Auto, external authors and status lines. */
export function messageModelTag(message: Pick<Message, 'authorKind' | 'kind' | 'meta'>, nameOf: NameOf): ModelTagView | undefined {
  if ((message.authorKind !== 'human' && message.authorKind !== 'agent') || message.kind === 'status') return undefined;
  return view(message.meta.modelHint as ModelTag | undefined, nameOf);
}


/**
 * 0.3.42 finding (task 24.4.34): the first agent reply after a person's line that carried a pick. When the model that wrote it
 * (meta.model) is not the one suggested, the reply says which model answered – "Answered by Opus 5.5", the tooltip why: the pick
 * is a tip, the agent chooses its own model. Nothing when they match, the reply has no model, or the line carried no pick.
 */
export function answeredTag(reply: Pick<Message, 'authorKind' | 'kind' | 'meta'> & { silent?: boolean }, suggested: ModelTag | undefined, nameOf: NameOf): ModelTagView | undefined {
  if (!isReply(reply) || !suggested || typeof suggested.modelId !== 'string' || suggested.modelId === 'auto') return undefined;
  const model = reply.meta.model as string;
  const answered = nameOf(model);
  const wanted = nameOf(suggested.modelId);
  if (!answered || !wanted || answered === wanted) return undefined;
  return { name: answered, label: `Answered by ${answered}`, pinned: false, title: `Answered by ${answered}, not ${wanted} – a pick is a tip for the agent, which chooses its own model` };
}

/** The one rule for "an agent's reply the person sees": an agent's line, not a status line, not quiet, with the model that wrote it. */
function isReply(message: Pick<Message, 'authorKind' | 'kind' | 'meta'> & { silent?: boolean }): boolean {
  return message.authorKind === 'agent' && message.kind !== 'status' && !message.silent && typeof message.meta.model === 'string' && Boolean(message.meta.model);
}

/**
 * Which reply answers which pick (Vera's review of #468): walking the chat's rows, a person's text line sets the pick (none
 * when it carried none), and the first reply after it (isReply) takes it – once. Status and call rows and quiet lines pass by.
 * Returns the reply's id → the pick it answers; answeredTag then decides whether there is anything to say.
 */
export function answersFor(rows: readonly Row[]): Map<string, ModelTag> {
  const answers = new Map<string, ModelTag>();
  let suggested: ModelTag | undefined;
  for (const row of rows) {
    if (row.kind !== 'message') continue;
    const message = row.message;
    if (message.authorKind === 'human' && message.kind === 'text') suggested = message.meta.modelHint as ModelTag | undefined;
    else if (suggested && isReply(message)) { answers.set(message.id, suggested); suggested = undefined; }
  }
  return answers;
}
