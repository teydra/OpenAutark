// The PC learns readiness on the authenticated phone link; this hook stays inside the runtime, off the public RPC bus.
import type { Bus } from '../../bus.ts';

export interface PhonePageState {
  gen: number;
  front: boolean;
  ready: boolean;
}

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
