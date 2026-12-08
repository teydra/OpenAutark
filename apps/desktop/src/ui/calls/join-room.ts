// A room with no active call starts its first leg; an active one gets a separate joining leg.
// Owns: choosing the start or join path. Never: opens an audio leg itself.
export function joinRoomPath(conversationId: string, callId: string | undefined, paths: {
  join: (conversationId: string, callId: string) => Promise<void>;
  start: (conversationId: string) => Promise<void>;
}): Promise<void> {
  return callId ? paths.join(conversationId, callId) : paths.start(conversationId);
}
