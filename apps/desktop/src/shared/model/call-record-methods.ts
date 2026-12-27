// C38: the calls.record* methods – a page records the call it is in; this PC keeps it (runtime/calls/recording.ts).
// Beside call.ts, which holds the other calls.* methods. Owns: these shapes. Never: what happens with them.

export {};

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * C38: this page shows when a meeting is recorded. It says so first on every connection; a page that does not (an app
     * from before recording) counts as one whose person cannot see it, and then nothing is recorded.
     */
    'calls.showsRecording': { params: void; result: { ok: true } };
    /** C38: this PC records the call it is in; answers once everyone in it can see that. `wish`: what the summary should hold. */
    'calls.recordStart': { params: { conversationId: string; callId: string; wish?: string }; result: { id: string; numbered?: true; /** This PC also takes a file per speaker. */ tracks?: true } };
    /**
     * Mixed sound (base64). If numbered: piece counts from 1 across both sound and speech, so a lost answer costs no sound.
     * With `track`: of one speaker's own file, which began `at` ms into the recording; each such file counts its own pieces.
     */
    'calls.recordAudio': { params: { id: string; piece?: number; data: string; track?: { n: number; name: string; at: number } }; result: { ok: true } };
    /** The next sound of one person's turn (base64, 16 kHz PCM16), `at` ms into the recording; `done` closes the turn. */
    'calls.recordSpeech': { params: { id: string; piece?: number; turn: number; name: string; at: number; data?: string; done?: boolean }; result: { ok: true } };
    /** The recording ends; its sound, transcript and summary come into the call's chat. */
    'calls.recordStop': { params: { id: string; durationMs?: number; short?: number[] }; result: { ok: true } };
  }
}
