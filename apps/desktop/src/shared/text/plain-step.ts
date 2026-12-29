// What a run does now in words the person would use themselves (28.12.2026: "Konrad, Create Compact, Konrad, One, blablabla"):
// the line of the chat's work view while no helper wrote one (runtime/chat/glance.ts), on the PC and on the phone. The step
// lists behind ▾, the Work page and the line's title keep the exact step ("Reading form.tsx", step-label.ts).
// A call says what it is for in its own `why`, a sentence its agent wrote for the person; without a clean one the kind of
// work says it. An agent's own sentence and a wait's words stay as long as no file, path, code or tool name stands in them.
// Owns: these words (test/unit/ui/plain-step.test.ts). Never: a name, path, command, link or tool from a call.

import type { StepKind, StepLabel } from './step-label.ts';

const WORDS: Readonly<Record<StepKind, string>> = {
  command: 'Working on the PC', read: 'Looking through files', search: 'Looking through files', list: 'Looking through files',
  edit: 'Changing files', web: 'Looking something up online', browser: 'Working in the browser', computer: 'Working on the screen',
  chat: 'Writing a message', task: 'Updating the tasks', agent: 'Handing out work', memory: 'Looking up what it knows',
  image: 'Making a picture', mcp: 'Working in a connected app', plan: 'Planning the next steps', tool: 'Working',
  wait: 'Waiting for something to finish',
};
/** While a thought runs. */
export const PLAIN_THINKING = 'Thinking';
const PLAIN_MAX = 90;

/** Paths, links, code marks, "form.tsx", "agents.split", "fooBar", "run_items", "--flag", a commit's id, a raw command. */
const TECHNICAL = /[\\/{}<>[\]|`$=_#~]|\w\.\w|\b[a-z]+[A-Z]|(?:^|\s)--?\w|\b(?=[a-f]*\d)[0-9a-f]{7,}\b|\ba (?:command|script):/;

/** A sentence somebody wrote about the work, when it reads without knowing any tool; else undefined. */
export function plainSentence(said: unknown): string | undefined {
  const words = typeof said === 'string' ? said.replace(/\s+/g, ' ').trim().replace(/[.:]$/, '') : '';
  if (!words || words.length > PLAIN_MAX || TECHNICAL.test(words)) return undefined;
  return words[0].toUpperCase() + words.slice(1);
}

/** The plain words for a call at work. `why`: the call's own sentence for the person. */
export function plainStep(step: Pick<StepLabel, 'kind' | 'active' | 'target'>, why?: unknown): string {
  const said = step.kind === 'wait' ? [step.active, step.target].filter(Boolean).join(' ') : why;
  return plainSentence(said) ?? WORDS[step.kind] ?? WORDS.tool;
}
