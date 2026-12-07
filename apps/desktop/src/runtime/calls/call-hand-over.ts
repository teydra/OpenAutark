// What the call voice's hand-over says (split out of talker.ts, 07.12.2026, to keep talker.ts under the file limit; talker.ts
// names the three exports too, where the tests and the wake read them):
//   handOver – the hand-over as the agent's own history reads it: my call voice passed this on, with the words on both sides;
//   callWake – the note of the wake the end of a call gives (CALL_WAKE with what the agent acts on, flat and cut).
// Owns: these texts. Never: sends, wakes or steers anything.

import type { Message } from '../../shared/model/chat.ts';
import { flat } from './talker-prompt.ts';

/** The note of the wake an agent gets when the ended call holds something it acts on (callWake adds what, when the voice named it). */
export const CALL_WAKE = 'The call in this chat has ended, and it holds something I act on.';
const WORDS_MAX = 1200;
const WHAT_MAX = 300;

/** The hand-over as the agent's own history reads it: my call voice passed this on, with the words on both sides. */
export function handOver(mode: 'now' | 'next', chat: string, lines: Message[], said: string, pass: string): string {
  const words = flat(lines.map((line) => line.body).join(' / '), WORDS_MAX).replace(/"/g, "'");
  const heard = `What I post to the call's chat ${chat} while the call runs is read aloud to the person; a quiet line there goes to my voice, which says it in its own words.`;
  return [
    mode === 'now'
      ? `[Live call: my live voice passes this on now] I take it into account in this work now. ${heard}`
      : `[Live call: my live voice passes this on for my next step] It reaches this work at its next step; nothing of it has to stop. ${heard}`,
    words ? `The person said: "${words}"` : '',
    said ? `My voice told them: "${said.replace(/"/g, "'")}"` : 'My voice said nothing to them.',
    `What my voice passes on: "${pass.replace(/"/g, "'")}"`,
  ].filter(Boolean).join('\n');
}

/** The note of the wake the end of a call gives: CALL_WAKE with what I act on (flat, cut), so the turn starts from its reason. */
export function callWake(what?: string): string {
  const reason = flat(what ?? '', WHAT_MAX).replace(/[\s.]+$/, '');
  return reason ? `${CALL_WAKE.slice(0, -1)}: ${reason}.` : CALL_WAKE;
}
