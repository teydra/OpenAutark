// A task's id in a chat line (rebuild tasks P6, plan tasks §2.7: "the UI draws a task id in a line as a live chip"): the
// marked parts that turn a task id written in rendered text – bare, or alone in a code span – into a spot
// `<span data-task="<id>">` holding the id as text. The Markdown component (blocks/markdown.tsx) then draws each spot as
// the task's live chip (TaskChip.tsx useTaskChips); a spot no task has stays the plain id. Which text is a task id is
// shared/ids.ts TASK_REF – one place. Inside a link's label the id stays text (the link keeps its click).
// Owns: those marked parts. Never: decides that an id is a task (the task cache does) or draws the chip.

import type { RendererObject, RendererExtension, TokenizerExtension } from 'marked';
import { TASK_REF } from '../../shared/ids.ts';
import { inLink } from '../workspace/path-links.ts';

const FIND = new RegExp(TASK_REF.source); // no global state: search only
const AT = new RegExp(TASK_REF.source, 'y'); // sticky: matches exactly at lastIndex
const WHOLE = new RegExp(`^(?:${TASK_REF.source})$`);

/** The spot a chip is drawn into: the id as text (the sanitizer keeps data-task, markdown.tsx). */
export const taskSpot = (id: string): string => `<span data-task="${id}">${id}</span>`;

interface TaskRefToken { type: 'taskRef'; raw: string; id: string }

/** marked extension: a task id written bare in the text is a spot. */
export const taskRefExtension: TokenizerExtension & RendererExtension = {
  name: 'taskRef',
  level: 'inline',
  start: (src) => { const at = src.search(FIND); return at < 0 ? undefined : at; },
  tokenizer(src, tokens) {
    if (this.lexer.state.inLink) return undefined;
    // marked hands over the text after the previous token: put the character before it back so TASK_REF's own left boundary applies ("v1.2.3")
    const before = (tokens?.at(-1)?.raw ?? '').slice(-1);
    AT.lastIndex = before.length;
    const id = AT.exec(before + src)?.[0];
    return id ? { type: 'taskRef', raw: id, id } satisfies TaskRefToken : undefined;
  },
  renderer(generic) {
    return taskSpot((generic as unknown as TaskRefToken).id);
  },
};

/** marked renderer: a code span holding only a task id is a spot (other code spans: the next renderer's). */
export const taskRefRenderer: RendererObject = {
  codespan(token) {
    return !inLink() && WHOLE.test(token.text.trim()) ? taskSpot(token.text.trim()) : false; // in a link's label the link keeps its click
  },
};
