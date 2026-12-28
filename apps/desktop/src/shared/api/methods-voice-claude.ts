// RPC contract part (28.12.2026): Claude Code on this PC hears a dictation spoken at it, once the person said yes. Handler:
// runtime/rpc/handlers/voice-claude.ts. Merged into Methods by module augmentation. Owns: these method shapes. Never: behaviour.

declare module '../api/methods.ts' {
  interface Methods {
    /** The person's own yes: Claude Code becomes what hears on this PC (routing.stt "claude"). Only the app's window gives it. */
    'voice.claudeAccept': { params: Record<string, never>; result: { ok: true } };
    /** Claude Code listens to this PC's standard microphone for `take` (the page's own id); answers once it does, or says why not. */
    'voice.claudeStart': { params: { take: string; language?: string }; result: { ok: true } };
    /** The take's end: all its words, '' when it heard none. */
    'voice.claudeStop': { params: { take: string }; result: { text: string } };
    /** The take is thrown away. */
    'voice.claudeCancel': { params: { take: string }; result: { ok: true } };
  }
}

export {};
