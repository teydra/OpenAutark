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
export const ask = (action: SpokenAsk['action'], targets: readonly Pick<CallTarget, 'id' | 'name' | 'chatRef'>[], about = ''): Extract<SpokenCommand, { kind: 'ask' }> =>
  ({ kind: 'ask', action, among: targets.slice(0, ASK_NAMES).map(({ id, name, chatRef }) => ({ conversationId: id, name, ...(chatRef ? { chatRef } : {}) })), ...(about ? { text: about } : {}) });
export const toOf = ({ kind, id, name, people, chatRef, taskCreatedAt }: SpokenTo): SpokenTo => ({
  kind, id, name, ...(people ? { people } : {}), ...(chatRef ? { chatRef } : {}), ...(taskCreatedAt !== undefined ? { taskCreatedAt } : {}),
});

/** Only old, opaque ids are never renumbered. A numbered chat needs proof even with an older client. */
export function originalChoice(all: readonly CallTarget[], id: string, ref?: string, name?: string): CallTarget | undefined {
  const matches = all.filter((target) => ref ? target.chatRef === ref : !isStamp(id) && !target.chatRef && target.id === id);
  if (matches.length !== 1) return;
  // A name can move to another chat, too. Compare the exact label, not how it sounds.
  if ((ref || name !== undefined) && name !== matches[0].name) return;
  return matches[0];
}

/** Never shorten the list: the second name must not become the first, nor the last one left a yes. */
export function originalChoices({ among, chatRefs, names }: SpokenAsk, all: readonly CallTarget[]): CallTarget[] | undefined {
  if (chatRefs && chatRefs.length !== among.length) return;
  if (names && names.length !== among.length) return;
  const choices: CallTarget[] = [];
  for (const [index, id] of among.entries()) {
    const target = originalChoice(all, id, chatRefs?.[index], names?.[index]);
    if (!target || choices.includes(target)) return;
    choices.push(target);
  }
  return choices;
}
