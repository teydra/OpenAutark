// How the audio stands that sends a call's live voice on to the other people: the device that plays the voice says it at the
// start and at each change (ui/chat/call/voice-out.ts), and the PC writes it into its log – the only trace of a call in
// which the others heard no agent.
// Owns: those states and the method that carries them. Never: the audio itself, or a line in the call.

/** An audio context's own states; no-context, no-mix: the voice does not go on to the others at all. */
export const VOICE_SOUNDS = ['running', 'suspended', 'interrupted', 'closed', 'no-context', 'no-mix'] as const;
export type VoiceSound = (typeof VOICE_SOUNDS)[number];

declare module '../api/methods.ts' {
  interface Methods {
    'calls.voiceSound': { params: { conversationId: string; state: VoiceSound; callId?: string }; result: { ok: true } };
  }
}
