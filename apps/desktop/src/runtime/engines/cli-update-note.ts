// The last version change of each plan CLI (cli-update.ts), named in a failed turn's error for a day after it.
// Owns: that one note. Never: runs or schedules updates.

const lastUpdate = new Map<string, { text: string; at: number }>();
const NOTE_MS = 24 * 60 * 60_000;

export function noteCliUpdate(cli: string, name: string, from: string | undefined, to: string, at = Date.now()): void {
  lastUpdate.set(cli, { text: `${name} updated itself from ${from ?? 'an unknown version'} to ${to}`, at });
}

/** A turn that fails within a day of its CLI's update says so: the new version may be the cause. */
export function cliUpdateNote(provider: string, now = Date.now()): string | undefined {
  const update = lastUpdate.get(provider);
  if (!update || now - update.at > NOTE_MS || now < update.at) return undefined;
  return `(${update.text} at ${new Date(update.at).toISOString().slice(0, 16).replace('T', ' ')} UTC – the new version may cause this.)`;
}
