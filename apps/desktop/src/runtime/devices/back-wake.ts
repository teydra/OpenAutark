// B-080 (live 05.–08.11.2026: agents built their own watchers for "peer connected", timed re-checks and to-dos asking
// the owner to wake the notebook): when a call of mine failed because a linked PC could not be reached
// (tools/registry.ts), I am woken once in that chat or task as soon as that PC is online again – the wake's note is
// "<PC> is reachable again.". One entry per agent, chat (or task) and PC; the wake clears them. In memory: a restart
// forgets them, and I look again myself.
// A flapping link (live 27.11.2026: a wake every minute, each a whole turn, while every call still failed): the PC must
// stay online for STABLE_MS before the wake goes out – any other status in between, or another failed call to it, starts
// the wait again. A PC woken for again within SERIES_MS doubles that wait (up to STABLE_MAX_MS), so one flap series
// costs at most a few turns, not one per flap.
// Owns: these entries, their one timer per PC and their one wake. Never: dials, waits on a call, polls or repeats the
// failed call.

import type { RuntimeServices } from '../contracts.ts';

/** Who missed a PC: the agent and the chat or task its call came from. */
export interface Missed { agentId: string; conversationId?: string; taskId?: string }

type BackServices = Pick<RuntimeServices, 'bus' | 'wakes' | 'log'>;

/** How long a PC stays online before its wake goes out; doubled per earlier wake of the same series. */
export const STABLE_MS = 60_000;
export const STABLE_MAX_MS = 16 * 60_000;
/** Wakes for one PC closer together than this belong to one flap series. */
export const SERIES_MS = 30 * 60_000;

interface Pending { list: Map<string, Missed>; timer?: ReturnType<typeof setTimeout> }
interface Series { wakes: number; last: number }
interface State { pending: Map<string, Pending>; series: Map<string, Series> }

/** Per runtime (its services object): device id → its entries and timer, and its recent wakes. */
const states = new WeakMap<object, State>();

const where = (who: Missed): string => who.conversationId ?? `task:${who.taskId}`;

function stateOf(services: object): State {
  let state = states.get(services);
  if (!state) states.set(services, state = { pending: new Map(), series: new Map() });
  return state;
}

function stopTimer(entry: Pending | undefined): void {
  if (entry?.timer) { clearTimeout(entry.timer); entry.timer = undefined; }
}

/** The wait before a wake for this PC: STABLE_MS, doubled for each wake of its series so far. */
export function stableFor(services: object, deviceId: string, now = Date.now()): number {
  const series = stateOf(services).series.get(deviceId);
  const earlier = series && now - series.last < SERIES_MS ? series.wakes : 0;
  return Math.min(STABLE_MS * 2 ** earlier, STABLE_MAX_MS);
}

/**
 * Notes that `who` could not reach `deviceId`; false (nothing noted) without a chat or task to wake it in. A failed call
 * proves the link is not good yet: a wait already running for that PC starts again with its next online event.
 */
export function missed(services: object, deviceId: string, who: Missed): boolean {
  if (!deviceId || !who.agentId || (!who.conversationId && !who.taskId)) return false;
  const { pending } = stateOf(services);
  let entry = pending.get(deviceId);
  if (!entry) pending.set(deviceId, entry = { list: new Map() });
  stopTimer(entry);
  entry.list.set(`${who.agentId}\u0000${where(who)}`, { agentId: who.agentId, conversationId: who.conversationId, taskId: who.taskId });
  return true;
}

/** An agent waits here for a PC to come back: in memory only, so a company that ends now would forget it (compose/rest-readiness.ts). */
export const waitsForDevice = (services: object): boolean => (states.get(services)?.pending.size ?? 0) > 0;

/**
 * The device.upserted listener (wired beside startSync, main.ts): a PC that turned online and stayed online for its
 * wait wakes each of its entries once. Online again while waiting changes nothing; any other status stops the wait.
 */
export function wakeWhenBack(services: BackServices): () => void {
  const state = stateOf(services);
  const fire = (deviceId: string, name: string): void => {
    const entry = state.pending.get(deviceId);
    if (!entry) return;
    entry.timer = undefined;
    state.pending.delete(deviceId);
    const now = Date.now();
    const series = state.series.get(deviceId);
    state.series.set(deviceId, { wakes: series && now - series.last < SERIES_MS ? series.wakes + 1 : 1, last: now });
    for (const who of entry.list.values()) {
      try {
        services.wakes.wake({
          agentId: who.agentId, reason: 'event', conversationId: who.conversationId, taskId: who.taskId,
          note: `${name} is reachable again.`, coalesceKey: `device-back:${deviceId}:${where(who)}`,
        });
      } catch (error) {
        services.log.warn('back wake not queued', { agentId: who.agentId, deviceId, error: String(error) });
      }
    }
  };
  const off = services.bus.on('device.upserted', (device) => {
    if (device.kind !== 'pc' || device.self) return;
    const entry = state.pending.get(device.id);
    if (!entry) return;
    if (device.status !== 'online') { stopTimer(entry); return; }
    if (entry.timer) return;
    const timer = setTimeout(() => fire(device.id, device.name), stableFor(services, device.id));
    timer.unref?.();
    entry.timer = timer;
  });
  return () => {
    off();
    for (const entry of state.pending.values()) stopTimer(entry);
  };
}
