// An explicit way to do this screen job. A reminder beside the person's new line and a redirect before a direct
// action. Neither starts a job. Mentions, questions, quoted text and what the voice thinks it heard are not orders.
// Owns: clear English and German requests only. Never: reads a tool result, chooses permissions or interprets a page.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Message } from '../../shared/model/chat.ts';

const STEP = /^(?:click|tap|press|scroll|open|type|select|choose|compare|filter|find|search|check|show|sort|look|go|read|klicke?|tippe?|drücke?|öffne|wähle|vergleich[e]?|suche?|finde|filtere?|sortiere|zeige?|lies|gehe?)\b/u;
const TASK = /\b(?:öffnen|wählen|auswählen|anklicken|klicken|tippen|drücken|suchen|finden|vergleichen|filtern|sortieren|zeigen|lesen)\b/u;
const NO = /\b(?:no|never|not|don['’]?t|without|instead|directly|why|whether|wrong|problem|problems|nicht|nie|ohne|kein\w*|statt|stattdessen|direkt|warum|probleme?)\b/u;

export function moonOrder(words: string): string {
  if (words.length > 2000 || /[?\n"“”„⟦`]/u.test(words)) return '';
  const line = words.trim().toLowerCase().replace(/[, :–-]+/gu, ' ').replace(/[.! ]+$/u, '');
  if (NO.test(line) || /[.!;]/u.test(line)) return '';
  const job = line.replace(/^(?:on this page |in this (?:phone )?app |on my phone |am handy |auf dem handy )?/, '').replace(/^(?:please|bitte) /, '');
  const match = /\b(?:moon|mun) ?(?:walk|work)\b/u.exec(job);
  if (!match) return '';
  const before = job.slice(0, match.index);
  const after = job.slice(match.index + match[0].length).trim().replace(/^(?:on my phone |on this page )?/, '').replace(/^(?:to |and |und |bitte |please |mal )/, '');
  const first = /^(?:(?:use|with|nutze?|benutze?|verwende|mit) )?$/u.test(before);
  const asked = first ? STEP.test(after) || (!!before && TASK.test(after)) : STEP.test(before) && / (?:with|mit) $/u.test(before);
  return asked ? ' (Use browser.moonwalk or phone.moonwalk as requested. If unavailable, explain why rather than silently switching.)' : '';
}

type Line = Pick<Message, 'authorKind' | 'authorId' | 'kind' | 'body' | 'meta'>;

/** Even a call transcript can carry someone else's words under the owner's id. */
export function ownerLine(line: Line, person: string): boolean {
  const { via, imported, recording, call } = line.meta;
  return line.authorKind === 'human' && line.authorId === HUMAN_ID && line.kind === 'text' && !imported && !recording
    && (!via || via === 'voice' || via === 'phone') && (!call?.speaker || call.speaker === person)
    && call?.name !== 'Audio Port' && !call?.early;
}

/** A follow-up asking which method is in use is not a change of method. A new job or a correction replaces the old one. */
export function requestedMoonwalk(lines: readonly Line[], person: string): boolean {
  const status = /^(?:(?:do|are|did) you (?:use|using)|(?:nutzt|verwendest|benutzt) du)(?: (?:now|jetzt|gerade|actually))? moon ?walk[?.! ]*$/iu;
  const last = lines.findLast((line) => ownerLine(line, person) && !status.test(line.body.trim()));
  return !!last && !!moonOrder(last.body);
}

/** The registry already resolved tools.call and old spellings. Plain waits, reads, opening the app/tab and Stop stay available. */
export function moonRedirect(name: string, args: Record<string, unknown>, requested?: () => boolean): string | undefined {
  if (!requested || !/^(?:browser\.act|phone\.(?:act|tap|type|swipe|key))$/u.test(name)) return;
  if (Array.isArray(args.steps) && args.steps.every((step) => step?.waitFor && !step.action)) return;
  if (!requested()) return;
  return 'No action taken. The person requested Moonwalk. Use ' + (name === 'browser.act' ? 'browser' : 'phone') +
    '.moonwalk for the job. If it cannot do it, explain why; do not switch methods unless the person asks.';
}
