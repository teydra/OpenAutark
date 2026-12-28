// A person shares new spoken turns in this call only. The client can clear or
// confirm one utterance after echo rejection, never supply words or an identity.
// 'here': the page still shares, said about every second. Each reply carries a `stamp`;
// the next 'here' names the newest one read, so that a late word proves nothing new.
// A reply's `mark` names a sentence from Live that waits on the PC; it goes out when
// the next 'here' names it.
// Owns: the opt-in protocol. Never: transcription or the room's invitation policy.

export interface SpeechOptIn {
  conversationId: string;
  callId: string;
  ticket: string;
  chatRef?: string;
  action: 'allow' | 'stop' | 'final' | 'here';
  fileId?: string;
  mark?: number;
  /** The newest reply this page has read. */
  stamp?: number;
  /** This page's microphone was quiet for a while since the tap. */
  quiet?: boolean;
}

export interface SpeechReply { active: boolean; mark?: number; stamp?: number }

declare module '../api/methods.ts' {
  interface Methods {
    'calls.roomSpeech': { params: SpeechOptIn; result: SpeechReply };
  }
}
