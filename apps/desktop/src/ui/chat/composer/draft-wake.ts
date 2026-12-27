// A draft waiting for a chat's unique address needs no polling. A PC can also reject a stale address
// before its new summaries arrive: a new negotiation or a gap and a fresh match allow one more try.
// Owns: which drafts wait, and waking them. Never: reads storage or sends a draft.
import { effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { resolveChat } from '../../lib/chat-target.ts';
import type { Fields } from './draft-fields.ts';
import type { DraftSave } from './draft-store.ts';

type Wake = 'read' | 'send' | { save: DraftSave; address: string; transient: boolean };

export function draftWake(active: ReadonlySignal<Fields>, restore: (scope: Fields) => void, send: () => void) {
  const waitingFor = signal(0);
  const missing = new WeakMap<Fields, Map<string, Wake>>();
  function watch(scope: Fields, ref: string, reason: Wake) {
    const refs = missing.get(scope) ?? new Map<string, Wake>();
    if (!refs.has(ref) || reason === 'read' && refs.get(ref) === 'send' || typeof reason === 'object') {
      refs.set(ref, reason);
      missing.set(scope, refs);
      waitingFor.value = waitingFor.peek() + 1;
    }
  }

  effect(() => {
    if (!waitingFor.value) return;
    const scope = active.value, refs = missing.get(scope);
    if (!refs) return;
    let read = false, write = false;
    for (const [ref, reason] of refs) {
      const target = resolveChat(ref);
      if (!target) {
        if (typeof reason === 'object' && reason.transient) refs.set(ref, 'send');
        continue;
      }
      if (typeof reason === 'object' && reason.address === target.conversationId) continue;
      refs.delete(ref);
      if (reason === 'read') read = true; else write = true;
    }
    untracked(() => {
      if (read) restore(scope); // includes sending anything that can go now
      else if (write) send();
    });
  });

  return {
    resolved(scope: Fields, ref: string, read = false): boolean {
      if (active.peek() !== scope) return false;
      if (resolveChat(ref)) return true;
      watch(scope, ref, read ? 'read' : 'send');
      return false;
    },
    refuse(scope: Fields, save: DraftSave, address: string, transient: boolean): void {
      watch(scope, save.chatRef, { save, address, transient });
    },
    edited(scope: Fields, ref: string): void {
      const refs = missing.get(scope);
      if (refs && typeof refs.get(ref) === 'object') refs.delete(ref);
    },
    paused(scope: Fields, save: DraftSave): boolean {
      const reason = missing.get(scope)?.get(save.chatRef);
      return typeof reason === 'object' && reason.save === save;
    },
    /** A fresh session answer is a new opportunity even at the same address. Permanent refusals wait for an edit or move. */
    negotiated(scope: Fields): void {
      const refs = missing.get(scope);
      if (refs) for (const [ref, reason] of refs) if (typeof reason === 'object' && reason.transient) refs.delete(ref);
    },
  };
}
