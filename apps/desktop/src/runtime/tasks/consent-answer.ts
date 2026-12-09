// A question only the person answers, read by code (old-data/consent.ts, github/star.ts): a choice to-do whose options carry
// a value ("yes" / "no") that does not change with the language, and the events that tell its reader an answer came. One
// helper so each consent reads answers the same way (Vera 09.12.2026: "copy no consent code").
// Owns: what counts as a yes, and following to-do changes after the change that emitted them. Never: decides what a yes
// leads to, or treats words, a decline or a removed to-do as a yes.

import type { RuntimeServices } from '../contracts.ts';
import type { TaskView } from '../../shared/model/tasks.ts';

/** True only for the person's single choice of the option value `yes`; a decline, words or several picks are no. */
export function saidYes(answer: unknown, yes = 'yes'): boolean {
  if (!answer || typeof answer !== 'object') return false;
  const a = answer as Record<string, unknown>;
  if (a.declined) return false;
  const said = Array.isArray(a.choices) ? a.choices : [a.choice ?? a.value];
  return said.length === 1 && said[0] === yes;
}

/**
 * Calls `on` for every to-do change – an upsert with its view, a removal with its id alone – after the event, never inside
 * the change that emitted it (an answer finishes its to-do in a transaction). Returns the stop.
 */
export function followTodos(s: Partial<Pick<RuntimeServices, 'bus'>> & Pick<RuntimeServices, 'log'>, on: (id: string, view?: TaskView) => void): () => void {
  const later = (id: string, view?: TaskView) => setImmediate(() => {
    try { on(id, view); } catch (error) { s.log.warn('a to-do answer was not read', { error: error instanceof Error ? error.message : String(error) }); }
  });
  const offs = [
    s.bus?.on('task.upserted', (view) => later(view.id, view)),
    s.bus?.on('task.removed', ({ id }) => later(id)),
  ];
  return () => { for (const off of offs) off?.(); };
}
