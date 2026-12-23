// One turn at a call's microphone on its way to the PC: the window that holds the microphone sends it (ui/chat/call/turn-feed.ts),
// the PC finds whose it is (runtime/calls/live/turn-speakers.ts).
// Owns: the method that carries it. Never: the sound's cutting, or whose turn it is.

/** 16 kHz PCM16 mono of one turn, a long one's first and last seconds; as base64 a little under this. */
export const MIC_TURN_MAX = 240_000;

declare module '../api/methods.ts' {
  interface Methods {
    /** `beganMs`/`endedMs`: so long ago. more: false – this call needs no more turns; holdMs: none for so long. */
    'calls.micTurn': { params: { callId: string; beganMs: number; endedMs: number; whole: boolean; dataBase64: string }; result: { more: boolean; holdMs?: number } };
  }
}
