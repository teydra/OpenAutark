// The names in a spoken question and the chat each name stood for.
// Owns: the choice list, its order and identities. Never: decides what an answer meant.

import type { SpokenAsk, SpokenCommand, SpokenTo } from '../../shared/model/call-spoken.ts';
import { isStamp } from '../../shared/stamp.ts';
import type { CallTarget } from './auto-target.ts';
import { plain } from './spoken-words.ts';

/** How many names a question back says aloud. */
const ASK_NAMES = 3;

/** Who a question back names: the one the model picked is always among them, however many names are like the other. "Call Thomas Berger. No, Maier.": Thomas Maier comes before the other Maiers. */
export const beside = (others: readonly CallTarget[], picked: CallTarget): CallTarget[] => {
  const first = plain(picked.name)[0], among = [...new Set([...others.filter((one) => one !== picked && plain(one.name)[0] === first), ...others, picked])];
  return among.indexOf(picked) < ASK_NAMES ? among : [...among.slice(0, ASK_NAMES - 1), picked];
};
export const ask = (action: SpokenAsk['action'], targets: readonly Pick<CallTarget, 'id' | 'name' | 'chatRef'>[], about = ''): SpokenCommand =>
  ({ kind: 'ask', action, among: targets.slice(0, ASK_NAMES).map(({ id, name, chatRef }) => ({ conversationId: id, name, ...(chatRef ? { chatRef } : {}) })), ...(about ? { text: about } : {}) });
export const toOf = ({ kind, id, name, people, chatRef, taskCreatedAt }: SpokenTo): SpokenTo => ({
  kind, id, name, ...(people ? { people } : {}), ...(chatRef ? { chatRef } : {}), ...(taskCreatedAt !== undefined ? { taskCreatedAt } : {}),
});

/** Never shorten the list: the second name must not become the first, nor the last one left a yes. */
export function originalChoices({ among, chatRefs }: SpokenAsk, all: readonly CallTarget[]): CallTarget[] | undefined {
  if (chatRefs && chatRefs.length !== among.length) return;
  const choices: CallTarget[] = [];
  for (const [index, id] of among.entries()) {
    const ref = chatRefs?.[index];
    // Only old, opaque ids are never renumbered. A numbered chat needs proof even with an older client.
    const matches = all.filter((target) => ref ? target.chatRef === ref : !isStamp(id) && !target.chatRef && target.id === id);
    if (matches.length !== 1 || choices.includes(matches[0])) return;
    choices.push(matches[0]);
  }
  return choices;
}
