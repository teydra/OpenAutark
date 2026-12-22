// A synced folder as the person, the AI and the tools see it (runtime/devices/folders/service.ts makes it).
// Owns: these shapes. Never: a rule of the sync.

/** One device's copy of a synced folder. */
export interface FolderMember {
  id: string;
  /** The device's id and its name, with its number where two here have one name ("Laptop (2)"). */
  device: string;
  name: string;
  path: string;
  /** Whether its device can be reached now (a phone: whether it is connected to its PC). */
  online: boolean;
  /** Why it rests, in words; absent: it works. */
  hold?: string;
  /** Files it still has to read, while that takes a while; 0: it has not looked at its folder yet. */
  reading?: number;
  files: number;
  /** Files that still have to come here (conflicts do not count). */
  waiting: number;
  /** How many of them cannot come now, and why (of the first one). */
  stuck?: { files: number; why: string };
  /** Files there that cannot travel. */
  problems: number;
}

/** One version of a file two devices changed while they were apart. */
export interface FolderVersion {
  /** What to hand in to keep this one (a member's id). */
  keep: string;
  /** The names of the devices that hold it, as in FolderMember. */
  devices: string[];
  size: number;
  at: number;
  /** This version is a deletion. */
  deleted?: true;
}

export interface FolderConflict {
  path: string;
  /** Stands for exactly these versions: a decision with it does not apply once one of them changed. */
  shown: string;
  versions: FolderVersion[];
}

export interface FolderView {
  id: string;
  name: string;
  members: FolderMember[];
  /** The first ones; `conflictCount` says how many there are. */
  conflicts: FolderConflict[];
  conflictCount: number;
  /** What cannot travel from this device, with the reason (the first ones). */
  problems: Array<{ path: string; why: string }>;
}
