// The PC's own voice models (runtime/voice/local): how long one stays loaded after its last use. One number for the runtime,
// which unloads the model then (engine.ts), and the page, which counts the PC's voice as warm for as long (device-speech.ts).
// Owns: that number. Never: loading or speaking.

export const LOCAL_MODEL_IDLE_MS = 5 * 60_000;
