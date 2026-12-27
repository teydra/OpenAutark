// A person shares new spoken turns in this call only. The client can clear or
// confirm one utterance after echo rejection, never supply words or an identity.
// Owns: the opt-in protocol. Never: transcription or the room's invitation policy.

export interface SpeechOptIn {
  conversationId: string;
  callId: string;
  ticket: string;
  chatRef?: string;
  action: 'allow' | 'stop' | 'final';
  fileId?: string;
}

declare module '../api/methods.ts' {
  interface Methods {
    'calls.roomSpeech': { params: SpeechOptIn; result: { active: boolean } };
  }
}
