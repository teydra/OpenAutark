// The page conversation (pwa-conversation.ts) with this browser's own parts: microphone, speech, wake lock, page hide and the app's rpc.
// Owns: which of them it gets, also in the iPhone Store build, and when a hidden page ends the talk. Never: the talk itself.

import type { Topic } from '../../../shared/api/protocol.ts';
import { newId } from '../../../shared/ids.ts';
import { chatTarget } from '../../lib/chat-target.ts';
import { recordingProblem } from '../../lib/dictation.ts';
import { microphoneProblem } from '../../lib/dictation-notes.ts';
import { platform } from '../../lib/platform.ts';
import { rpc } from '../../lib/rpc.ts';
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { agentMap } from '../../lib/store.ts';
import { hasNativePort } from '../../pwa/native-port.ts';
import { shownWith } from '../call/call-view.ts';
import { beginGuestReading } from '../call/guest-reading.ts';
import { stayIn } from '../call/quiet-here.ts';
import { peerVoiced } from '../call/voice-out.ts';
import { browserCapture, peopleCapture } from './conversation-audio.ts';
import { browserSpeech } from './device-speech.ts';
import { PageConversation, type PageConversationDeps } from './pwa-conversation.ts';

/** Holds `chat:<id>` while talking (rpc counts the holders: the chat list's hold and this one never drop each other). */
function holdChatTopic(topic: Topic): () => void {
  let held = true;
  rpc.subscribe([topic]);
  return () => {
    if (!held) return;
    held = false;
    rpc.unsubscribe([topic]);
  };
}

interface WakeLockApi { request(type: 'screen'): Promise<{ release(): Promise<void> }> }

function screenWakeLock(): Promise<{ release(): unknown } | null> {
  const api = (typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock);
  return api ? api.request('screen') : Promise.resolve(null);
}

/** Hiding the page ends the talk: a browser page on the phone without the Android app's port; the desktop window and
 *  the Android app keep talking hidden (checked at the moment it hides – the app's port may come after the start). */
export function hideEndsTalk(kind: string, nativePort: boolean): boolean {
  return kind === 'pwa' && !nativePort;
}

/** The phone page hidden (app switched, screen locked) where that ends the talk (hideEndsTalk). */
function onPageHidden(listener: () => void): () => void {
  if (platform !== 'pwa' || typeof document === 'undefined') return () => {};
  const ends = () => hideEndsTalk(platform, hasNativePort());
  const changed = () => { if (document.visibilityState === 'hidden' && ends()) listener(); };
  const left = () => { if (ends()) listener(); };
  document.addEventListener('visibilitychange', changed);
  window.addEventListener('pagehide', left);
  return () => {
    document.removeEventListener('visibilitychange', changed);
    window.removeEventListener('pagehide', left);
  };
}

/** The page conversation with the browser's microphone, speech, wake lock and the app's rpc. */
export function createBrowserConversation(publish: PageConversationDeps['publish']): PageConversation {
  return new PageConversation({
    rpc,
    target: chatTarget,
    holdTopic: holdChatTopic,
    capture: iosStoreTextOnly() ? peopleCapture : browserCapture,
    speech: browserSpeech(),
    guestReading: beginGuestReading,
    wakeLock: screenWakeLock,
    onHide: onPageHidden,
    microphoneProblem: () => iosStoreTextOnly() ? microphoneProblem() : recordingProblem(), // one recording path (lib/microphone.ts PCM), no MediaRecorder needed
    language: () => navigator.language,
    nameOf: (agentId) => agentMap.peek().get(agentId)?.name,
    shown: shownWith,
    voicedElsewhere: (conversationId) => peerVoiced.peek().has(conversationId),
    takenOver: stayIn,
    publish,
    after: (ms, fn) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
    newId: () => newId('msg'),
  });
}
