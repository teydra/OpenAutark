// A person shares new spoken turns in this call only. The client can clear or
// confirm one utterance after echo rejection, never supply words or an identity.
// 'here': the page still shares, said about every second. Each reply carries a `stamp`;
// the next 'here' names the newest one read, so that a late word proves nothing new.
// A reply's `mark` names a sentence that waits on the PC; it goes out when
// the next 'here' names it.
// Owns: the opt-in protocol. Never: transcription or the room's invitation policy.

export interface SpeechOptIn {
  conversationId: string;
  callId: string;
  ticket: string;
  chatRef?: string;
  action: 'allow' | 'stop' | 'final' | 'here' | 'turn';
  /** A transient turn of this microphone alone, base64 mono PCM16 WAV at 16 kHz. */
  wav?: string;
  /** The capture permission in force when this turn began. */
  epoch?: number;
  fileId?: string;
  mark?: number;
  /** The newest reply this page has read. */
  stamp?: number;
  /** This page's microphone was quiet for a while since the tap. */
  quiet?: boolean;
}

export interface SpeechReply {
  active: boolean;
  mark?: number;
  stamp?: number;
  /** On allow/here only: a change or absence discards any unfinished microphone turn. */
  turnEpoch?: number;
}

declare module '../api/methods.ts' {
  interface Methods {
    'calls.roomSpeech': { params: SpeechOptIn; result: SpeechReply };
  }
}
