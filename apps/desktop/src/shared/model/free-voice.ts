// The free voice's words, in one place: the runtime's engine offer (runtime/calls/voice/engine-choice.ts), the sheet's
// fallback for an older PC (ui/calls/call-sheet-model.ts todayEngines) and the demo (ui/calls/fake-live.ts) read it. It
// says only what is always true – free and slower; not where it runs (#273: its model may run on another PC). Short
// places – the in-call pill, the call's caption "voice:", Settings › Models with its own hint – say FREE_VOICE_NAME.
// Owns: these words. Never: when the free voice runs (engine-choice.ts).

/** The free voice as the call sheet offers it. */
export const FREE_VOICE_LABEL = 'Free voice (slower)';
/** Its short name, where a line has no room for the rest. */
export const FREE_VOICE_NAME = 'Free voice';
