// This window's view of the local speech models: voice.localModels (read again when a download ends) and every
// 'voice.pull' progress event, shared by Settings › Models' speech models, the status line (registerSpeechPullNotice:
// the runtime's automatic download as one line), the call screens and the mic (lib/dictation.ts). Events only.
// Owns: these signals. Never: the texts (speech-models-text.ts) or rendering.

import { signal } from '@preact/signals';
import type { LocalSpeechModels, LocalSpeechPull } from '../../shared/model/local-speech-models.ts';
import { localSpeechModel } from '../../shared/model/local-speech-models.ts';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { NOTICE_PRIORITY, registerNotice } from '../shell/notices.ts';
import { speechPullNotice } from './speech-models-text.ts';

/** voice.localModels: undefined while not read, null where this connection cannot read it or the runtime offers none. */
export const localModels = signal<LocalSpeechModels | null | undefined>(undefined);
/** The last 'voice.pull' event per model id. */
export const speechPulls = signal<Readonly<Record<string, LocalSpeechPull>>>({});

let listening: (() => void) | undefined;
let reading: Promise<void> | undefined;
/** A read was asked for while one ran: its answer may predate the change (review fix) – read once more after it. */
let stale = false;

/** Reads voice.localModels again (one read at a time; a request during a read reads again after it). */
export function readLocalModels(): Promise<void> {
  if (!can('voice.localModels')) { localModels.value = null; return Promise.resolve(); }
  if (reading) { stale = true; return reading; }
  const once = (): Promise<void> => rpc.call('voice.localModels').then(
    (result) => { localModels.value = result; },
    () => { localModels.value = localModels.peek() ?? null; },
  ).then(() => {
    if (!stale) return;
    stale = false;
    return once();
  });
  reading = once().finally(() => { reading = undefined; });
  return reading;
}

/** Starts the one 'voice.pull' listener of this window (idempotent). */
export function watchSpeechPulls(): void {
  if (listening) return;
  listening = rpc.on('voice.pull', (event) => {
    if (!event?.id) return;
    speechPulls.value = { ...speechPulls.peek(), [event.id]: event };
    if (event.state === 'done' || event.state === 'failed') {
      void readLocalModels();
    }
  });
}

/** The runtime's own download as one status line; registered once per app start (shell/StatusLine.tsx). */
export function registerSpeechPullNotice(): () => void {
  watchSpeechPulls(); // a connection that gets no 'voice.pull' events shows nothing
  return registerNotice(() => speechPullNotice(Object.values(speechPulls.value), NOTICE_PRIORITY.setup, {
    open: () => navigate({ view: 'settings', section: 'models' }),
    dismiss: forgetPull,
  }));
}

/** Forgets the last event of `id` (a failed download's band line was dismissed). */
function forgetPull(id: string): void {
  const { [id]: _gone, ...rest } = speechPulls.peek();
  speechPulls.value = rest;
}
