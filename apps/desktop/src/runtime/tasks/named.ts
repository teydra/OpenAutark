// What a person's line says about its own routing, for the owner pick (tasks/give.ts pickOwner, placeTask):
//  - namedIn: the agents a line names (build list 4B1 + 4A7) – the first named owns it, the others are told (tellNamed);
//  - stepsOf, STEPS_ARE_WORK, NO_REQUEST: a dictated list of steps is a request (build list 7-11.2).
// Owns: those readings and the named agents' wake. Never: picks or gives an owner itself.

import type { Target } from '../router/context.ts';
import type { TaskServiceImpl } from './service.ts';
import { goOn } from '../agents/team-rest.ts';
import { nameOf } from './names.ts';

/** Build list 7-11.2 (a dictated "Antrag schicken, unten Zusatz dazuschreiben, in den Kalender eintragen" came back "Unsure – no clear request"). */
export const STEPS_ARE_WORK = 'Steps without a verb of asking – often dictated, like "Antrag schicken, Zusatz dazuschreiben, in den Kalender eintragen" – are a request: each step is work for the target.';
/** The router's "none" because it saw no request (router.md: "no clear request"). */
export const NO_REQUEST = /\bno (?:clear |real |explicit )?(?:request|ask|task)\b/i;


/**
 * Where the name ADDRESSES the agent (review 858: "Ich habe mit Paula gesprochen" is a mention, not a hand-over): at a line start
 * (also after "Hey"/"Hi"/"Hallo"), as "@Name", with a comma or colon after it ("Name, …"), or as the sign-off after a sentence ("… halten? Paula").
 * The index of the first such place, or undefined.
 */
function addressedAt(text: string, name: string): number | undefined {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = `(?![\\p{L}\\p{N}_])`;
  const forms = [
    `(?:^|\\n)[ \\t]*(?:(?:[Hh]ey|[Hh]i|[Hh]allo|[Hh]ello|[Mm]oin)[ ,]+)?(${esc})${word}`,
    `(?<![\\p{L}\\p{N}_])@(${esc})${word}`,
    `(?<![\\p{L}\\p{N}_])(${esc})(?=[ \\t]*[,:])`,
    `[.?!][ \\t]+(${esc})[ \\t]*[.!?]?[ \\t]*$`,
  ];
  const hits = forms.map((form) => {
    const match = new RegExp(form, 'mu').exec(text);
    return match ? match.index + match[0].lastIndexOf(match[1]!) : undefined;
  }).filter((index): index is number => index !== undefined);
  return hits.length ? Math.min(...hits) : undefined;
}

/**
 * Build list 4B1 + 4A7 ("…Könntest du das irgendwie halten? Paula" went through the router to Lukas; "only Leo got it"):
 * the agents among `targets` a line names – by their full name or first name (capitalised, three letters or more) – in the
 * order the line names them.
 */
export function namedIn(text: string, targets: readonly Target[], nameOf: (id: string) => string | undefined): string[] {
  const hits: Array<{ id: string; at: number }> = [];
  for (const target of targets) {
    if (target.kind !== 'agent') continue;
    const name = nameOf(target.id)?.trim();
    if (!name) continue;
    const first = name.split(/\s+/)[0];
    const at = [name, first].filter((word) => word.length >= 3 && /^\p{Lu}/u.test(word))
      .map((word) => addressedAt(text, word)).filter((index): index is number => index !== undefined);
    if (at.length) hits.push({ id: target.id, at: Math.min(...at) });
  }
  return hits.sort((a, b) => a.at - b.at).map((hit) => hit.id);
}

/** The steps a line lists – parts between commas, semicolons, line breaks or bullets of at least two words each (7-11.2). */
export function stepsOf(text: string): string[] {
  return text.split(/[,;\n]/).map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((part) => part.split(/\s+/).length >= 2);
}

/** 4A7 ("only Leo got it"): every other agent the person's line named hears of the task its owner now has – one wake each, with the task. */
export function tellNamed(t: TaskServiceImpl, taskId: string, ownerId: string, also: readonly string[] | undefined): void {
  goOn(t.s, also ?? []);
  for (const agentId of also ?? []) {
    if (agentId === ownerId) continue;
    try {
      t.s.wakes.wake({
        agentId, reason: 'task', taskId, coalesceKey: `named:${taskId}`,
        note: `The person named me in this task too; ${nameOf(t.s, ownerId)} owns it. I read it and add or take what is mine there.`,
      });
    } catch (error) {
      t.s.log?.warn('a named agent was not told of its task', { taskId, agentId, error: String(error) });
    }
  }
}
