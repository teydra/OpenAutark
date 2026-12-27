// Owns: one authorized final on the holder. Never: a client payload.

export interface RoomSpeech { conversationId: string; callId: string; personId: string; text: string; signal?: AbortSignal }
