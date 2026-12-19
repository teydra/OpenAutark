// This screen's own settings for an agent that asks (shared/model/screen-settings.ts): on screen.ask the page takes the
// request, sets what it names by the same functions Settings › General uses, and answers with every value it has now.
// Owns: that answer. Never: keeps a value itself (text-size.ts, the Android app) or decides who may ask.

import type { Signal } from '@preact/signals';
import { SCREEN_PROBLEM_CHARS, SCREEN_SETTINGS, type ScreenAnswer, type ScreenValues } from '../../shared/model/screen-settings.ts';
import { hotword, setHotword, useHotword } from './hotword.ts';
import { phoneAudio, setPhoneAudio, usePhoneAudio } from './phone-audio.ts';
import { rpc } from './rpc.ts';
import { LABELS, TEXT, labelPx, setSize, textPx } from './text-size.ts';

/** How long the Android app has to say a switch's state. */
const APP_MS = 1_500;

interface AppSwitch { on: boolean; available: boolean }

/** Waits until the app's switch is as `ready` wants it, at most APP_MS. */
function settled<T>(state: Signal<T | null>, ready: (value: T | null) => boolean): Promise<void> {
  return new Promise((resolve) => {
    let off = () => {};
    const timer = setTimeout(() => { off(); resolve(); }, APP_MS);
    off = state.subscribe((value) => { if (ready(value)) { clearTimeout(timer); queueMicrotask(() => off()); resolve(); } });
  });
}

/** One switch of the Android app: sets it when asked; undefined where this page has none. */
async function appSwitch<T extends AppSwitch>(key: 'phoneAudio' | 'hotword', state: Signal<T | null>, read: () => T | null, set: (on: boolean) => boolean, wanted: boolean | undefined, problems: string[]): Promise<boolean | undefined> {
  const title = SCREEN_SETTINGS[key].title;
  const hasApp = read() !== null || (await settled(state, (value) => value !== null), state.peek() !== null);
  if (!hasApp) {
    if (wanted !== undefined) problems.push(`${title} exists only in Autark's Android app; this screen does not have it.`);
    return undefined;
  }
  if (wanted !== undefined && state.peek()?.on !== wanted) {
    if (set(wanted)) await settled(state, (value) => value?.on === wanted);
    const now = state.peek();
    if (now?.on !== wanted) problems.push(`${title} stayed ${now?.on ? 'on' : 'off'}${now?.available === false ? ': this phone does not offer it' : ': the app did not take it – it may be asking on the phone for a permission'}.`.slice(0, SCREEN_PROBLEM_CHARS));
  }
  return state.peek()?.on;
}

/** Sets what `set` names and says every value this screen has now. */
export async function answerFor(set: ScreenValues | null, inApp: boolean): Promise<ScreenAnswer> {
  const problems: string[] = [];
  if (set?.textPx !== undefined) setSize(TEXT, set.textPx);
  if (set?.labelPx !== undefined) setSize(LABELS, set.labelPx);
  const values: ScreenValues = { textPx: textPx.peek(), labelPx: labelPx.peek() };
  if (inApp || set?.phoneAudio !== undefined || set?.hotword !== undefined) {
    const [audio, word] = await Promise.all([
      appSwitch('phoneAudio', phoneAudio, usePhoneAudio, setPhoneAudio, set?.phoneAudio, problems),
      appSwitch('hotword', hotword, useHotword, setHotword, set?.hotword, problems),
    ]);
    if (audio !== undefined) values.phoneAudio = audio;
    if (word !== undefined) values.hotword = word;
  }
  return { values, ...(problems.length ? { problems } : {}) };
}

/** Answers every screen.ask meant for this screen (ui main, once). */
export function startScreenSettings(inApp: boolean): void {
  rpc.on('screen.ask', ({ requestId }) => {
    void (async () => {
      const ask = await rpc.call('screen.take', { requestId });
      if (ask.mine) await rpc.call('screen.answer', { requestId, ...(await answerFor(ask.set, inApp)) });
    })().catch(() => undefined); // the asker hears of a screen that did not answer
  });
}
