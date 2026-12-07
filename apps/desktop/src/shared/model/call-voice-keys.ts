// The keys and control words of a call's voice sessions (split from call-live.ts for its size; call-live.ts re-exports
// them): which session is which (M-1, REVIEW H1/H3), the media leg's control events and the hang-up's last-words wait.
// Owns: constants and shapes only. Never: logic.

/** calls.voiceControl event for a device's media leg: the live voice ended, the call goes on in the free voice. */
export const VOICE_ENDED = 'autark.voice_ended';
/**
 * calls.voiceControl event for a media leg: its voice session stayed mute (it took a tell and started no answer) – the leg
 * offers again with a fresh peer connection (calls.voiceOffer {renew: true}); the call, its hub and its lines go on.
 * `agentId`: the mouth to renew; none: the call's shared voice.
 */
export const VOICE_RENEW = 'autark.voice_renew';
/** The key of a call's shared voice – the one session that speaks for every agent in (a one-voice call's only one). */
export const SHARED_VOICE = '';
/** How a session joins its call's hub: an agent's own mouth (else the shared voice), and whether it is the call's one ear. */
export interface VoiceMouth { agentId: string; ear?: boolean }

/** How long a hung-up call's voice waits for the transcript of the last words (hand check 07.12.2026 F2: 1.0–1.3 s). */
export const LAST_WORDS_MS = 2_500;
