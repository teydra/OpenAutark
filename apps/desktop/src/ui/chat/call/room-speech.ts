// The page's currently opted-in microphone. No persisted preference: a new
// connection or a return to the meeting screen starts without permission.
// Owns: tagging a take. Never: granting the room access.

interface Target { conversationId: string; chatRef?: string }
interface Share extends Target { ticket: string }
let active: Share | undefined;

export function shareHere(share: Share): () => void {
  active = share;
  return () => { if (active === share) active = undefined; };
}

export function speechTicket(listening: () => Target | undefined): string | undefined {
  if (!active) return;
  const chat = listening();
  if (chat?.conversationId === active.conversationId && chat.chatRef === active.chatRef) return active.ticket;
}
