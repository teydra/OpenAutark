// Owns: where a person's line came from, when the agent should know it – the phone's use bubble – for
// the delta and the read tools (render.ts) and for a steered line (agents/dispatch-steer.ts).
// Never: marks an agent's or a contact's line.


export const PHONE_BUBBLE_NOTE = '(from the phone bubble)';

export function viaNote(message: { authorKind: string; meta?: { via?: unknown } }): string {
  return message.authorKind === 'human' && message.meta?.via === 'phone' ? PHONE_BUBBLE_NOTE : '';
}
