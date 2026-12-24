// Whether somebody sees this PC's running work right now: in its own window, or on a phone or in a browser that follows it
// here. Another PC sends the steps of its work only then (devices/sync/live.ts). Who looks is asked at the moment it
// counts and never written down, so a client that went without a word stops counting by itself.
// Owns: who answers that (rpc/running-work.ts), and who hears that somebody began. Never: knows a client.

interface Looking { still: Set<() => boolean>; begun: Set<() => void> }
const runtimes = new WeakMap<object, Looking>();

function lookingOf(bus: object): Looking {
  let looking = runtimes.get(bus);
  if (!looking) runtimes.set(bus, looking = { still: new Set(), begun: new Set() });
  return looking;
}

/** Somebody may have begun to look; `still` says from now on whether anybody does (the same function every time). */
export function beginLook(bus: object, still: () => boolean): void {
  const looking = lookingOf(bus);
  looking.still.add(still);
  for (const listener of looking.begun) listener();
}

export function anybodyLooks(bus: object): boolean {
  return [...lookingOf(bus).still].some((still) => still());
}

/** `listener` hears each beginLook of this runtime; returns its off switch. */
export function onLook(bus: object, listener: () => void): () => void {
  const { begun } = lookingOf(bus);
  begun.add(listener);
  return () => { begun.delete(listener); };
}
