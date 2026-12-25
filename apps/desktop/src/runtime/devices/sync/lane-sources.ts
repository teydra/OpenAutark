// A file may be offered by several PCs, some of which do not have it. One missing copy must not hide another.
// Owns: which possible source to try, and which to visit when it rests. Never: connects to another PC.

/** A file a kind's write needs, as another device is asked for it. */
export interface Want {
  readonly kind: string;
  /** The key of its thing (Wire.id). */
  readonly id: string;
  readonly sha: string;
  readonly size?: number;
  /** What 'sync.file' is asked with, besides the offset. */
  readonly ask: Readonly<Record<string, unknown>>;
  /** The devices that may have it, the first asked first. */
  readonly peers: readonly string[];
  /** The older version on this disk, and its size: the new one may go on from it. */
  readonly base?: string;
  readonly old?: number;
  /** Its bytes never touch the disk. */
  readonly sealed?: true;
}

export interface Sources {
  want: Want;
  failed?: true;
  /** In order of the last failed attempts, oldest first. A single piece cannot clear a miss: check the whole version. */
  missed?: string[];
  /** A bad mix does not say whose bytes were wrong. Give the last PC a turn from zero if its way allows. */
  prefer?: string;
}

/** Before misses were recorded, a failure says which PC failed only if there was just one. */
export function candidates({ want, missed, failed }: Sources): readonly string[] {
  return missed ? want.peers.filter((id) => !missed.includes(id)) : failed && want.peers.length === 1 ? [] : want.peers;
}

/** Prefer a direct way. But an untried tunnel beats a known miss once it can carry the file.
 * If every available source has failed, retry the least recently tried one after the file's backoff. */
export function source(item: Sources, way: (id: string) => 'near' | 'far' | undefined, tunnel: () => boolean, retry: boolean) {
  const fresh = candidates(item);
  if (item.prefer && fresh.includes(item.prefer)) {
    const route = way(item.prefer);
    if (route === 'near' || (route === 'far' && tunnel())) return { peer: item.prefer, far: route === 'far' };
  }
  const near = fresh.find((id) => way(id) === 'near');
  if (near) return { peer: near, far: false };
  const allowed = tunnel();
  const far = allowed && fresh.find((id) => way(id) === 'far');
  if (far) return { peer: far, far: true };
  if (!retry || (!item.missed && fresh.length)) return undefined;
  for (const peer of item.missed ?? item.want.peers) {
    const route = way(peer);
    if (route === 'near' || (route === 'far' && allowed)) return { peer, far: route === 'far' };
  }
  return undefined;
}

/** Only a PC we tried is known to have failed. A local delivery failure has no other source to try. */
export function miss(item: Sources, peer: string | undefined): void {
  item.missed = peer ? [...(item.missed ?? []).filter((id) => id !== peer), peer] : [...item.want.peers];
  item.failed = candidates(item).length ? undefined : true;
}
