// One live P7 card list for Tasks and Chats. "Later" needs just one timeout, at the next card's follow-up.
// Owns: deriving cards from the client task index and refreshing them when time alone makes a card actionable.
// Never: reads a second task snapshot, renders a card or answers it.

import { computed, effect, signal } from '@preact/signals';
import { waitingCards } from '../../shared/model/waiting-cards.ts';
import { taskIndex } from './page-data.ts';

const clock = signal(0);
export const personWaitingCards = computed(() => waitingCards(taskIndex.value.values(), clock.value));

export function wireWaitingCards(): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => { clock.value = Date.now(); };
  tick();
  effect(() => {
    clearTimeout(timer);
    const index = taskIndex.value;
    const cards = personWaitingCards.value;
    let next = Infinity;
    for (const card of cards) {
      if (!card.later) continue;
      const askAt = card.askId ? index.get(card.askId)?.at : undefined;
      next = Math.min(next, card.until ?? Infinity, askAt ?? Infinity);
    }
    if (next !== Infinity) timer = setTimeout(tick, Math.min(86_400_000, Math.max(0, next - Date.now() + 15)));
  });
}
