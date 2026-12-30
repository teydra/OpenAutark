// Desktop-only glue between the window and Electron main (window.workforce, see
// shared/api/desktop.ts): update state, notification-click navigation, the pre-restart draft
// flush and the "safe to restart" signal (sent on change only; not while someone dictates or talks, or a stopped take has no words yet).
// Owner 19.11.2026: the page's "voice live" (voice-live.ts) goes to main (voiceLive: a hidden window keeps full speed) and,
// on the phone, to the Android app (native port {t:'voice.live', on, kind, connected}; the app's {t:'voice.stop'} – its "End" in the
// notification – ends every call, conversation and dictation here: stopAllVoice); the call the page holds goes to the
// floating bubble (bubbleCall) and the bubble's End ends it here (endCallHere).
// Owns: those bridge listeners and reports. Never: talks to main for anything that is runtime state (that
// is RPC), never adds bridge members beyond WorkforceDesktopApi.

import { computed, effect } from '@preact/signals';
import type { BubbleCall, NavigateRequest, RestartStep } from '../../shared/api/desktop.ts';
import { switchToTab } from '../workspace/pages.ts';
import { chatTitle } from '../lib/chat-naming.ts';
import { dictationLive } from '../lib/dictation.ts';
import { bridge, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { callLink, callRequest, navigate, route } from '../lib/router.ts';
import { callVoiceHere, focusMessage, voiceSession, voiceSessions } from '../lib/shell-state.ts';
import { shownConversationId, conversationMap, tasks, todos, updateState } from '../lib/store.ts';
import { draftFor, flushAllDrafts, hasRestartDraft, draftOutlivesRestart } from '../chat/composer/draft.ts';
import { attachingIn } from '../chat/composer/record-take.ts';
import { heldTakes } from '../blocks/ui/media-devices.ts';
import { fieldTake, keepOf } from '../chat/composer/field-words.ts';
import { cancelDictation, dictateIntoDraft, dictating, dictationStarting, stopVoice, transcribing } from '../chat/composer/voice.ts';
import { realtimeChat, realtimePhase, stopRealtime } from '../chat/call/realtime-call.ts';
import { goesOnIn, startingChat } from '../chat/call/start-turn.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';
import { watchBetaVersions } from '../lib/beta.ts';
import { recordingLive, stopRecordings } from '../blocks/ui/recorder.ts';
import { changeNotifier, isPhoneUpdateReady, isRestartReady } from './readiness.ts';
import { panelOpen } from '../lib/panel.tsx';
import { pushToast } from '../lib/toasts.ts';
import { openTask } from '../tasks/jump.ts';
import { saveLineNow } from '../tasks/line-sync.ts';
import { fetchTask } from '../tasks/task-cache.ts';
import { askForMoon } from '../settings/hear-choice.ts';
import { startSignInBack } from '../settings/sign-in-back.ts';
import { showMyIdRequest, startMyIdRequests } from '../shell/my-id/state.ts';
import { noticeOpens, openMeetingNotice } from '../shell/toast-open.ts';
import { stopFieldTake } from '../tasks/use-dictation.ts';
import { follow, reportToApp, voiceSignals } from './voice-live.ts';

/**
 * Opens what a notification click points at: a chat; a task (its notice tag) by the one door every surface uses – its chat,
 * an ask at its line (tasks/jump.ts openTask, which has to know the task first: a notice comes before the window read it); a chat with a task's message there (the floating bar's request);
 * a plain chat the person is not in (any more) stays shut (shell/toast-open.ts noticeOpens);
 * a new device that asks to join My ID: the profile menu with that request.
 */
export async function openTarget(request: NavigateRequest): Promise<void> {
  if (request.moonTab) { switchToTab(request.moonTab); return; }
  if (request.moonSettings) { navigate({ view: 'settings', section: 'moonwalk' }); return; }
  if (request.hear) { await askForMoon(); return; }
  if (request.view === 'tasks' || request.view === 'chats') { navigate({ view: request.view }); return; }
  if (request.view === 'my-id') { showMyIdRequest(); return; }
  if (request.meeting && request.conversationId) { await openMeetingNotice(request.conversationId); return; }
  if (request.taskId && !request.conversationId) {
    await fetchTask(request.taskId).catch(() => undefined);
    openTask(request.taskId);
    return;
  }
  let conversationId = request.conversationId;
  let messageId: string | undefined;
  if (request.taskId) {
    const known = tasks.value.find((task) => task.id === request.taskId) ?? todos.value.find((task) => task.id === request.taskId);
    const task = known ?? await rpc.call('tasks.get', { id: request.taskId }).catch(() => undefined);
    if (task) {
      conversationId ??= task.conversationId;
      messageId = task.messageId;
    }
  }
  if (!conversationId) return;
  if (!request.call && !await noticeOpens(conversationId)) { // a chat the person is not in (any more): its to-do, else their own list
    if (request.taskId) { openTask(request.taskId); return; }
    navigate({ view: 'chats' });
    pushToast({ title: 'This chat is no longer available to open here' });
    return;
  }
  navigate({ view: 'chat', id: conversationId });
  if (request.call) callRequest.value = { conversationId, ...(request.chatRef !== undefined ? { chatRef: request.chatRef } : {}) }; // the floating to-do button's Call (CallHeader.tsx starts it)
  if (messageId) focusMessage.value = { conversationId, messageId };
}

/**
 * Saves every pending draft and waits until the unsent task line is kept and the open chat's draft outlives the restart (on the PC,
 * or kept on this device). Rejects when its words are safe in neither place: the preload then
 * acks `ok: false` and main keeps the window instead of restarting over unsaved input.
 */
export async function saveDraftsNow(step: (name: RestartStep) => void = () => {}): Promise<void> {
  step('all drafts');
  flushAllDrafts();
  step('task line');
  await saveLineNow();
  const id = shownConversationId.value;
  if (!id) return;
  // Use the composer's captured chat, author and picked files, also while restarting.
  step('open chat');
  if (!await draftOutlivesRestart(id)) throw new Error('The draft is not saved.');
}

function watchRestartReadiness(setReady: (ready: boolean) => void): void {
  const notify = changeNotifier(setReady);
  effect(() => {
    const id = shownConversationId.value;
    const draft = id ? draftFor(id).value : undefined;
    notify(isRestartReady({
      view: route.value.view,
      overlayOpen: panelOpen.value,
      composerDirty: !!draft && (draft.text.trim().length > 0 || draft.attachments.length > 0),
      listening: dictating.value !== null || transcribing.value.size > 0 || voiceSession.value !== null || realtimeChat.value !== null,
    }));
  });
}

/** The floating bubble's End: this page's call in that chat ends (and a call still asked for does not start). */
export function endCallHere(conversationId: string): void {
  if (callRequest.peek()?.conversationId === conversationId) callRequest.value = null;
  stopRealtime(conversationId);
  void stopVoice(conversationId);
}

/** The Android app's voice.stop: every call and conversation of this page ends; a dictation ends into its draft (its
 *  words are kept) and a recording stops like its Stop (the take goes into the draft). The app hears voice.live off
 *  once all of it stopped. */
export function stopAllVoice(): void {
  callLink.value = null;
  callRequest.value = null;
  stopRealtime();
  for (const chat of voiceSessions.peek()) void stopVoice(chat.conversationId);
  void stopVoice(); // one whose microphone still opens is in no list yet
  const key = dictating.peek();
  const line = keepOf(key ?? undefined);
  if (key && line) void fieldTake(key, stopFieldTake(key, line.say), line.say); // the Tasks line's words go there
  else if (key) void dictateIntoDraft();
  else if (dictationStarting.peek()) void cancelDictation();
  stopRecordings();
}

/** Wires the desktop bridge listeners; in the PWA "voice live" for the Android app (and its voice.stop), the phone's plan sign-ins and its My ID notice. */
export function startDesktopBridge(): void {
  const voice = voiceSignals({
    dictation: computed(() => dictationLive.value || recordingLive.value), chats: voiceSessions, realtime: realtimeChat, phase: realtimePhase, starting: startingChat, goesOn: goesOnIn, // a take: dictated or recorded
    title: (id) => { const chat = conversationMap.value.get(id); return chat ? chatTitle(chat) : 'Call'; },
  });
  follow(voice.kind, (kind) => { callVoiceHere.value = kind === 'call'; });
  if (platform === 'pwa') {
    const onVisible = (fn: () => void) => {
      const shown = () => { if (document.visibilityState === 'visible') fn(); };
      document.addEventListener('visibilitychange', shown);
      return () => document.removeEventListener('visibilitychange', shown);
    };
    reportToApp(voice.kind, { send: sendNative, onPort: (fn) => onNative('port', fn), onVisible }, voice.connected, voice.held, voice.starting);
    onNative('voice.stop', stopAllVoice);
    startSignInBack(); // 2.1.110: a plan sign-in confirmed in the phone's browser, and one still open after a reload
    startMyIdRequests(); // a tap on the phone's notice that a new device wants to join My ID
    // 21.12.2026: nothing follows the Android app's "Count my use anonymously" any more – it covers only the phone's own
    // signal and the PC never tells it a value (Settings › General shows the phone's row, lib/phone-usage.ts).
    watchBetaVersions(); // the Android app's copy of "Beta versions"
    // Answer the current native install check with fresh state, not the last voice/draft event it happened to see.
    onNative('update.idle', ({ id }) => {
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return;
      const ready = isPhoneUpdateReady({
        hidden: document.visibilityState === 'hidden',
        view: route.peek().view,
        overlayOpen: panelOpen.peek(),
        composerDirty: hasRestartDraft(),
        listening: voice.live.peek() || !!dictationStarting.peek(),
        // a line on its way is no unfinished work: the chat outbox keeps it on the device across the update (pending-sends.ts)
        unfinishedWork: heldTakes.peek().size > 0 || attachingIn.peek().size > 0 || transcribing.peek().size > 0,
      });
      sendNative({ t: 'update.idle', id, ready });
    });
  }
  if (platform !== 'desktop' || !bridge) return;
  const desktop = bridge;
  // A stopped take counts until its words are there: a hidden window goes on at full speed, and a close waits for them.
  follow(computed(() => voice.live.value || transcribing.value.size > 0), (on) => desktop.voiceLive?.(on));
  follow(voice.call, (call) => desktop.bubbleCall?.(JSON.parse(call) as BubbleCall | null));
  desktop.onEndCall?.(endCallHere);
  const { updates } = bridge;
  void updates.state().then((state) => { updateState.value = state; }).catch(() => undefined);
  bridge.onUpdate((state) => { updateState.value = state; });
  bridge.onNavigate((request: NavigateRequest) => { void openTarget(request); });
  bridge.onPrepareRestart(saveDraftsNow);
  watchRestartReadiness((ready) => { try { updates.setReady(ready); } catch { /* main gone */ } });
}
