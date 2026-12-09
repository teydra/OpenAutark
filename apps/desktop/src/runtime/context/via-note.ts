// Owns: where a person's line came from, when the agent should know it – their messenger or the phone's use bubble – for
// the delta and the read tools (render.ts) and for a steered line (agents/dispatch-steer.ts).
// Never: marks an agent's or a contact's line.

import { fromBridgeOwner } from '../../shared/model/bridges.ts';

/** C9: marks the person's message from a linked Telegram account – asks, approvals and waiting tasks are answered in the app. */
export const BRIDGE_OWNER_NOTE = '(via Telegram)';
export const PHONE_BUBBLE_NOTE = '(from the phone bubble)';

export function viaNote(message: { authorKind: string; meta?: { via?: unknown } }): string {
  if (fromBridgeOwner(message)) return BRIDGE_OWNER_NOTE;
  return message.authorKind === 'human' && message.meta?.via === 'phone' ? PHONE_BUBBLE_NOTE : '';
}
