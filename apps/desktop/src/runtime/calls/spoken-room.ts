// Owns: spoken room matching. A direct request to enter a room must not ring a person. Match the entire title,
// not the first name that would be enough in a call ("Join Company" may go on).
import type { CallTarget } from './auto-target.ts';
import { asDigits } from './spoken-names.ts';
import { calling, COMMAND_WORDS, MEETING, plain, soundOf, tellsAt } from './spoken-words.ts';

const ENTER = /^(?:(?:hey )?autark )?(?:(?:please|bitte) )?(?:join|enter|gehe?(?: bitte)? ins?)(?: |$)/u;
const MENTION = /(?:^| )(?:join|gehe?(?: bitte)?(?: nicht)? ins?)(?: |$)/u;
const ARTICLE = /^(?:the|den|die|das|dem) /u;
const sound = (words: string) => soundOf(asDigits(plain(words)).join(''));

/** undefined: another wish. "keep": a quote, a refusal, or more than an order.
 * Empty list: ask for the name. Several: ask which, also for sound-alike names. */
export function roomOrder(words: string, all: readonly CallTarget[], running: ReadonlySet<string>, reply = false): CallTarget[] | 'keep' | undefined {
  const said = plain(words), line = said.join(' ');
  const start = ENTER.exec(line);
  if (!start) {
    // “Tell Anna to join …” has its own addressee; “No, call Thomas instead” replaces a join.
    if (tellsAt(said) >= 0 || said.some(calling)) return undefined;
    if (MENTION.test(line)) return 'keep';
    if (!reply) return undefined;
  }
  const name = line.slice(start?.[0].length ?? 0).replace(/ (?:please|bitte)$/u, '');
  const title = name.replace(ARTICLE, '');
  const matches = new Set([name, title, title.replace(/^meeting /u, '')].filter(Boolean).map(sound));
  const rooms = all.filter((one) => one.room && matches.has(sound(one.name)));
  const live = all.filter((one) => running.has(one.id));
  const found = rooms.length ? rooms : live.filter((one) => matches.has(sound(one.name)) || title === plain(one.name).join(' ') + ' s call');
  // “Geh in den Supermarkt” is not a meeting. But don't let a partial title
  // or the name of a person in an answer fall through to ordinary call matching.
  if (!found.length && !start?.[0].includes('join') && !said.some((word) => MEETING.has(word))
    && !all.some((one) => title && (' ' + plain(one.name).join(' ') + ' ').includes(' ' + title + ' '))) return undefined;
  if (said.length > COMMAND_WORDS || /["“”„«»]|(?:^|\s)'/u.test(words) || MENTION.test(name)
    || /(?:^| )(?:nicht|niemals|never|not|no|nein|tomorrow|morgen|later|spater)(?: |$)/u.test(name)) return 'keep';
  if (!found.length && start && name === 'the meeting') return live;
  return found;
}

/** Auto has no draft: refuse unresolved joins rather than consult the call router. */
export function spokenRoom(words: string, all: readonly CallTarget[], running: ReadonlySet<string>): CallTarget[] | undefined {
  const rooms = roomOrder(words, all, running);
  return rooms === 'keep' ? [] : rooms;
}
