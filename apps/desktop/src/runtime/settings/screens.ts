// Asking one screen for its own settings (shared/model/screen-settings.ts): the PC emits screen.ask with a number, that
// screen's page takes the request (screen.take), applies it and answers (screen.answer). Only the screen meant gets the
// request and only its answer counts; of several windows of one screen the first takes it. The waiting is the one
// request/answer block (shared/flow/pending.ts).
// Owns: the requests that wait, per runtime. Never: who may ask (rpc/handlers/screen.ts) or a value after the answer.

import { WorkforceError } from '../../shared/errors.ts';
import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts';
import type { ScreenAnswer, ScreenValues } from '../../shared/model/screen-settings.ts';
import type { RuntimeServices } from '../contracts.ts';

/** How long a screen has to answer. */
export const SCREEN_WAIT_MS = 7_000;

interface Ask { device: string; name: string; set: ScreenValues | null; taken?: true }

const asks = new WeakMap<object, PendingCalls<Ask>>();

function waiting(services: object): PendingCalls<Ask> {
  let found = asks.get(services);
  if (!found) {
    found = pendingCalls<Ask>({
      timers: { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as NodeJS.Timeout) },
      timeout: (ask) => new WorkforceError('unavailable', ask.taken
        ? `${ask.name} took the request but did not say its values in time, so whether they changed is not known. Read them again.`
        : `${ask.name} did not answer, so nothing was read or changed there: Autark is not open on it, it is not connected to this PC, or its version is older than 2.1.35. If it is connected to another PC, pass that PC's number as device. Otherwise it works once Autark is open there.`),
    });
    asks.set(services, found);
  }
  return found;
}

/** Asks a screen (`device`: its id, 'pc' for this PC's window) for its values, after setting `set`. Rejects when it does not answer. */
export function askScreen(services: RuntimeServices, ask: { device: string; name: string; set: ScreenValues | null }, signal?: AbortSignal, waitMs = SCREEN_WAIT_MS): Promise<ScreenAnswer> {
  return waiting(services).call<ScreenAnswer>(
    (requestId) => services.bus.emit('screen.ask', { requestId: Number(requestId) }),
    { meta: { ...ask }, deadline: waitMs, ...(signal ? { signal } : {}) },
  );
}

/** What the request wants of this screen; mine false when it asks another one, was taken already or ended. */
export function takeAsk(services: object, requestId: number, device: string): { mine: boolean; set: ScreenValues | null } {
  const ask = waiting(services).metaOf(requestId);
  if (!ask || ask.device !== device || ask.taken) return { mine: false, set: null };
  ask.taken = true;
  return { mine: true, set: ask.set };
}

/** A screen's answer; false (dropped) when no request of its waits for it. */
export function answerAsk(services: object, requestId: number, device: string, answer: ScreenAnswer): boolean {
  const open = waiting(services);
  const ask = open.metaOf(requestId);
  return ask?.device === device && ask.taken === true && open.answer(requestId, answer);
}
