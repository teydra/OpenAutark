// The chosen videos on the live voice's own line (22.12.2026): the window that holds its connection sends them
// (ui/chat/call/voice-sight.ts) and says so (calls.voiceVideo). OpenAI documents live video for gpt-live-1.2 on its paid API;
// ChatGPT's route accepts the video line and takes the frames under that name and its own (…-codex), but on 22.12.2026 its
// voice named nothing they showed. So a voice counts as seeing only once it says the two words that stand in the picture and are
// told to it nowhere else. A new source needs its own proof.
// Owns: whether the voice gets and sees the videos, on the call's live state, and those log lines. Never: a picture, or whose
// video is chosen (seen.ts).

import type { CallVoiceState } from '../../../shared/model/call-live.ts';
import type { VoiceVideo } from '../../../shared/model/call-share.ts';
import type { CallLive, LiveEntry } from './hub.ts';

/** `open`: the person said something, and neither the voice nor the agent has taken it yet. */
interface Sight { check: string[]; since: number; open: boolean }
const sights = new WeakMap<LiveEntry, Sight>();

const wordsOf = (text: string): string[] => text.toLowerCase().match(/\p{L}+/gu) ?? [];

/** Clear the proof synchronously; the old sender's final stats can come after the next video. */
export function resetSight(entry: LiveEntry): void {
  if (sights.delete(entry)) entry.session?.inform('The previous video ended. No current view until new video arrives.');
  const { voiceVideo: _, ...state } = entry.state;
  entry.state = state;
}

/** The voice goes on with another model, or on another engine (`route`): that one has seen nothing yet. How it listens and what it said and cost so far stay. */
export function otherVoice(entry: LiveEntry, model: string, route?: CallVoiceState): void {
  if (route) resetSight(entry);
  const voice = entry.state.voice!;
  entry.state = { ...entry.state, voice: { ...voice, ...(route && { apiVideo: undefined, account: undefined, planStatus: undefined, ...route, mode: voice.mode, wordsSpoken: voice.wordsSpoken }), model } };
}

/** The window sends the voice the chosen videos, another choice of them, or none any more. */
export function voiceVideo(hub: CallLive, entry: LiveEntry, video: VoiceVideo): void {
  const { log } = hub.services();
  const { callId, voice, voiceVideo: before } = entry.state;
  if (video.revision !== entry.state.voiceFocus?.revision) {
    // Sender counters may return after a switch. Keep the evidence, not the old state.
    if (!video.videos && video.sent) log.info('call video: previous sender totals', { callId, ...video.sent });
    return;
  }
  const check = wordsOf(video.check ?? '');
  const on = video.videos > 0 && check.length > 0;
  const sight = sights.get(entry);
  if (video.changed) {
    if (on && sight?.check.join(' ') === check.join(' ')) entry.session?.otherPicture?.();
    return;
  }
  if (!on && (!sight || (check.length && check.join(' ') !== sight.check.join(' ')))) return;
  if (on) sights.set(entry, { check, since: hub.nowMs(), open: sight?.open ?? false });
  else sights.delete(entry);
  const { voiceVideo: _, ...state } = entry.state;
  entry.state = on ? { ...state, voiceVideo: 'sent' } : state;
  entry.session?.inform(on ? 'Video source changed. Use only new live frames, not earlier images. No view unless you see them.' : 'The video ended. Earlier frames are history. No current view.');
  if (on) log.info('call video: sent to the live voice', { callId, videos: video.videos, size: `${video.width ?? '?'}x${video.height ?? '?'}`, engine: voice?.engine, model: voice?.model });
  else log.info('call video: no longer sent to the live voice', { callId, seconds: Math.round((hub.nowMs() - sight!.since) / 1000), voiceSawIt: before === 'seen', ...video.sent });
  hub.touch(entry, true);
}

/** The person said something: whoever takes it now answers it. */
export function sightHeard(entry: LiveEntry): void {
  const sight = sights.get(entry);
  if (sight) sight.open = true;
}

/** The voice handed the person's words on to the agent. */
export function sightPassed(hub: CallLive, entry: LiveEntry): void {
  const sight = sights.get(entry);
  if (!sight) return;
  sight.open = false;
  hub.services().log.info('call video: the live voice passed the question to the agent', { callId: entry.state.callId, voiceSawIt: entry.state.voiceVideo === 'seen' });
}

/** What the voice said: the picture's words prove that it sees; `filler`: nobody asked for it. */
export function sightSaid(hub: CallLive, entry: LiveEntry, text: string, filler: boolean): void {
  const sight = sights.get(entry);
  if (!sight || filler) return;
  const { log } = hub.services();
  const { callId } = entry.state;
  const said = wordsOf(text).join(' ');
  if (entry.state.voiceVideo !== 'seen' && ` ${said} `.includes(` ${sight.check.join(' ')} `)) {
    entry.state = { ...entry.state, voiceVideo: 'seen' };
    log.info('call video: the live voice saw it itself', { callId, seconds: Math.round((hub.nowMs() - sight.since) / 1000) });
    hub.touch(entry, true);
  } else if (sight.open) {
    log.info('call video: the live voice answered by itself', { callId, voiceSawIt: entry.state.voiceVideo === 'seen' });
  }
  sight.open = false;
}
