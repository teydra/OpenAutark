// A room with no active call starts its first leg; an active one gets a separate joining leg.
// Owns: choosing the answer, join or start path. Never: opens an audio leg itself.

/**
 * A tap on a chat's call: its header button, and since 22.12.2026 the phone bubble's Call too – that one always started a
 * call, so a room was not entered as a meeting and a call already running there got a second one beside it. A ring is
 * answered; a room opens its meeting's screen; a running call is joined, else one starts.
 */
export function callTap(chat: { id: string; settings: { room?: boolean } }, live: { callId: string; state: string } | undefined, paths: {
  answer: (conversationId: string, callId: string) => Promise<void>;
  meeting: (conversationId: string) => void;
  enter: (conversationId: string, callId?: string) => Promise<void>;
}): Promise<void> {
  if (live?.state === 'ringing') return paths.answer(chat.id, live.callId);
  if (chat.settings.room) paths.meeting(chat.id);
  return paths.enter(chat.id, live?.callId);
}

const starting = new Set<string>();

/**
 * A chat's call starts once at a time. With a slow link the start waits for the PC, and until it is there this device is not
 * "talking" yet; the phone bubble asks again through the app after 5 s, and that second request would run beside the first:
 * two voices on one microphone (review of PR 938, 22.12.2026). The second does nothing; a failed start lets the next one in.
 */
export async function startOnce(chatId: string, start: () => Promise<void>): Promise<void> {
  if (starting.has(chatId)) return;
  starting.add(chatId);
  try { await start(); } finally { starting.delete(chatId); }
}

export function joinRoomPath(conversationId: string, callId: string | undefined, paths: {
  join: (conversationId: string, callId: string) => Promise<void>;
  start: (conversationId: string) => Promise<void>;
}): Promise<void> {
  return callId ? paths.join(conversationId, callId) : paths.start(conversationId);
}
