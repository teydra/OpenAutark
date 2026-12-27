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

/** A rejected, lost or unacknowledged stop must not leave the PC listening.
 * The caller captures the one link on which the permission was granted. */
export async function endSharing(stop: () => Promise<{ active: boolean }>, drop: () => void, ms = 2000): Promise<void> {
  let cancel: (() => void) | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      const timer = setTimeout(resolve, ms);
      cancel = () => clearTimeout(timer);
    });
    const reply = await Promise.race([stop(), timeout]);
    if (reply?.active === false) return;
  } catch { /* even a busy server may have accepted the grant */ }
  finally { cancel?.(); }
  drop();
}
