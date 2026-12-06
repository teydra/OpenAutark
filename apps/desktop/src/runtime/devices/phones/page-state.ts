// The PC learns readiness on the authenticated phone link; this hook stays inside the runtime, off the public RPC bus.
import type { Bus } from '../../bus.ts';

export interface PhonePortState { gen: number; front: boolean }

export interface PhonePageState extends PhonePortState { ready: boolean }

type Source = Pick<Bus, 'on' | 'emit'>;

type Listener = (phone: string, page: PhonePageState) => void;

const listeners = new WeakMap<Source, Set<Listener>>();

export function onPhonePage(bus: Source, listener: Listener): () => void {
  let set = listeners.get(bus);
  if (!set) listeners.set(bus, set = new Set());
  set.add(listener);
  return () => { set.delete(listener); };
}

export function phonePage(bus: Source, phone: string, page: PhonePageState): void {
  for (const listener of listeners.get(bus) ?? []) listener(phone, page);
}

export type ListsHop = 'posted' | 'page';
type HopListener = (phase: ListsHop, state: PhonePortState) => void;
const hops = new WeakMap<AbortSignal, HopListener>();

// A hop is attributed to the currently pending lists call via its abort signal; the wire request id is never logged.
export function watchListsHops(signal: AbortSignal, listener: HopListener): () => void {
  hops.set(signal, listener);
  return () => { hops.delete(signal); };
}

export function listsHop(signal: AbortSignal, phase: ListsHop, state: PhonePortState): void {
  hops.get(signal)?.(phase, state);
}
