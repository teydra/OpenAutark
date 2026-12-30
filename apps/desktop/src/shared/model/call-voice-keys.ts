// The keys and control words of a call's voice sessions (split from call-live.ts for its size; call-live.ts re-exports
// them): which session is which (M-1, REVIEW H1/H3), the media leg's control events and the hang-up's last-words wait.
// Owns: constants and shapes only. Never: logic.

/** calls.voiceControl event for a device's media leg: the live voice ended. */
export const VOICE_ENDED = 'autark.voice_ended';
/** Its reason when the voice said goodbye and left a call that goes on (runtime/calls/voice/voice-leaves.ts): no failure, nothing is shown. */
export const VOICE_LEFT = 'The voice left the call.';
/**
 * calls.voiceControl event for a media leg: its voice session stayed mute (it took a tell and started no answer) – the leg
 * offers again with a fresh peer connection (calls.voiceOffer {renew: true}); the call, its hub and its lines go on.
 * The shared voice only: a sick mouth is closed, never renewed (F3, 08.12.2026) – its next grant opens a fresh one.
 */
export const VOICE_RENEW = 'autark.voice_renew';
/**
 * calls.voiceControl event for a media leg: stop (`on`) or let through the shared voice's sound right at the leg – a cut
 * never reaches the provider. A mouth is never cut: one that must stop is closed (MOUTH open: false).
 */
export const OUTPUT_CUT = 'autark.output_cut';
/** A cut ends when the person talks or the voice's next answer begins; at the latest after this. */
export const CUT_MAX_MS = 15_000;
/**
 * calls.voiceEvents from the media leg of the shared voice: its sound no longer comes out on the device (`still: true`), or
 * it plays again (`still: false`). The voice's transcripts go on either way, so only the device can say so.
 */
export const PLAYBACK = 'autark.playback';
/**
 * The shape of the PLAYBACK event, inside calls.voiceEvents: `ms` it stood still; for the log also `why` (the player's error,
 * 'paused', or 'still': it took no more sound) and `by`, what brought it back.
 */
export interface PlaybackEvent { type: typeof PLAYBACK; still: boolean; ms?: number; why?: string; by?: string }
/**
 * Did an answer have any sound on the device? calls.voiceEvents from the media leg without `ms`: it counts the sound and can be
 * asked. calls.voiceControl to it: an answer ended, say it. calls.voiceEvents with `ms`: the last sound was that long ago.
 */
export const ARRIVAL = 'autark.voice_arrival';
/**
 * calls.voiceEvents from the media leg of the shared voice: somebody speaks into its microphone right now, and again about every
 * second while they go on (ui/chat/call/mic-voice.ts). No word of it is known yet; a line about to close waits for one.
 */
export const MIC_LOUD = 'autark.mic_loud';
/** calls.voiceEvents event: how the phone's own sound stands during the call (its app's 'call.sound'), for the PC's log alone. */
export const PHONE_SOUND = 'autark.phone_sound';
/** What a PHONE_SOUND event may say, all short words: what else is in it is dropped. */
export const PHONE_SOUND_KEYS = ['why', 'focus', 'mode', 'route', 'call', 'media', 'playing', 'owner', 'routes', 'echo', 'view', 'mends'] as const;
/** calls.voiceEvents event: what on this device started the call (`by`: ui/chat/call/call-origin.ts StartedBy), for the PC's log alone. */
export const CALL_FROM = 'autark.call_from';
/**
 * calls.voiceControl event for a device's WebRTC media leg (F3): open (`open: true`) an own voice session – a "mouth" –
 * for `agentId`, deaf (a disabled mic track), offered through calls.voiceOffer {agentId}; `open: false` closes its peer.
 * A leg that cannot (no WebRTC leg for this call) ignores it, and the shared voice keeps speaking for the agent.
 */
export const MOUTH = 'autark.mouth';
/** The shape of the MOUTH event, inside calls.voiceControl {callId, event}. */
export interface MouthControl { type: typeof MOUTH; agentId: string; open: boolean }
/**
 * Own mouths a call holds at once beside its shared voice (F3): the floor grants only when nobody speaks, and shared
 * voice + 1 mouth = PLAN_LIVE_PER_LOGIN, so it fits one ChatGPT login. Read by the hub's mouths and VoiceCalls.connect.
 */
export const MAX_MOUTHS = 1;
/** The key of a call's shared voice – the one session that speaks for every agent in (a one-voice call's only one). */
export const SHARED_VOICE = '';
/** How a session joins its call's hub: an agent's own mouth (else the shared voice), and whether it is the call's one ear. */
export interface VoiceMouth { agentId: string; ear?: boolean }
/** A voice that can be told that an agent looks at what the person asked about: until its answer comes, nothing it makes up is played or kept. */
export interface VoiceHush { hush?(): void }

/** How long a hung-up call's voice waits for the transcript of the last words (hand check 07.12.2026 F2: 1.0–1.3 s). */
export const LAST_WORDS_MS = 2_500;
/**
 * calls.voiceControl event for a media leg: the call is over for the people, but its voice gets a silent last turn
 * (runtime/calls/voice/last-turn.ts). The leg keeps the connection for up to `ms` with no microphone and no playback; `ms: 0`:
 * that turn is over, it closes. A leg that does not know it closes after LAST_WORDS_MS, and the voice ends with it.
 */
export const LAST_TURN = 'autark.last_turn';
/** The shape of the LAST_TURN event, inside calls.voiceControl {callId, event}. */
export interface LastTurnControl { type: typeof LAST_TURN; ms: number }
