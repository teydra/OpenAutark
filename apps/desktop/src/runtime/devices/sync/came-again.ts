// A chat line held here that a linked device sends once more: the sync writes nothing and no event goes out, but what it says
// can count only now, by the word of the device it is from (home.ts syncedFrom) – a call hears it (calls/heard-notes.ts).
// Owns: who is told. Never: writes, or decides whose word counts.

import type { RuntimeServices } from '../../contracts.ts';
import type { Message } from '../../../shared/model/chat.ts';

type Bus = RuntimeServices['bus'];
type Listener = (message: Message) => void;
const listeners = new WeakMap<Bus, Set<Listener>>();

/** `listener` hears every such line of this runtime; returns the off switch. */
export function onAgain(bus: Bus, listener: Listener): () => void {
  const all = listeners.get(bus) ?? new Set();
  listeners.set(bus, all.add(listener));
  return () => { all.delete(listener); };
}

export function tellAgain(bus: Bus, message: Message): void {
  for (const listener of listeners.get(bus) ?? []) listener(message);
}
