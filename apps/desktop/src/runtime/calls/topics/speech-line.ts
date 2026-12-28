// Owns: one authorized final on the holder. Never: a client payload.

export interface RoomSpeech {
  conversationId: string;
  callId: string;
  personId: string;
  text: string;
  signal?: AbortSignal;
  /** Whether the permission stands now. Asked again at every step, the last time as the words leave this PC. */
  still?: () => boolean;
  /** The words wait here for up to a minute, and a page can be gone without a goodbye: true once it says anew that it shares, false when it does not. */
  again?: () => Promise<boolean>;
}
