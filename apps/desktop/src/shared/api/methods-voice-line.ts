// RPC contract part (29.12.2026): the words of a sentence while it is spoken, for Moonwalk's panel on this PC. Handler:
// runtime/rpc/handlers/voice-line.ts. Merged into Methods by module augmentation. Owns: this method shape. Never: behaviour.

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * One step of a live line, about ten a second. `line`: the page's own id, its first step opens it. `sound`: base64 PCM16, 24 kHz,
     * mono, heard only while the state is `up`. `end`: what was sent since the last end is one piece. The answer: every piece (counted
     * from 0) whose words grew since the last step, all its words so far. `gone`: open a new one, and hear without it meanwhile.
     */
    'voice.line': { params: { line: string; sound?: string; end?: true; close?: true }; result: { state: 'opening' | 'up' | 'gone'; items: Array<{ n: number; words: string }> } };
  }
}

export {};
