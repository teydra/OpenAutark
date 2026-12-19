// What the folder sync needs of the place that holds one member's copy (CEO 19.12.2026: one small core, a narrow interface for
// a folder's source). A folder on this PC's disk is one (disk.ts), a folder of a linked phone the other (phone-source.ts).
// A path is `rel`: forward slashes below the root, in Unicode's composed form (NFC), the same on every system.
// Whatever cannot be read is said to be unread, never left out: a path that is merely not named is taken for deleted.
// Owns: this interface and the words of its refusals. Never: rows, versions, members or the network.

import { skipped, type Piece } from '../files/index.ts';

/** The source's own folder in the root: its mark, parts and what was set aside. It never travels, with a home project's mirror neither (files/roots.ts). */
export const OWN = '.autark-sync';
/** What the systems write into every folder they show; it would be in conflict all the time. */
const CLUTTER: ReadonlySet<string> = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
/** Files and folders of these names stay on their device, unsaid (.git, node_modules and others: files/roots.ts). */
export const staysHere = (name: string): boolean => skipped(name) || CLUTTER.has(name.toLowerCase());

/** A file as it lies there. `stamp` changes whenever the file does; '' = too fresh to tell, look again. */
export interface Entry { size: number; at: number; stamp: string }

export interface Listing {
  files: Map<string, Entry>;
  /** Files and folders ('' = all) that could not be read: nothing is known about them or anything below. */
  unread: string[];
  /** Paths that cannot travel, each with the reason in plain words. */
  problems: Map<string, string>;
}

/** Puts `sha` ('' = nothing) where exactly `expect` ('' = nothing) is now; what was there goes to `aside`, below OWN. */
export interface Change { expect: string; sha: string; at: number; aside: string }

/** done: it is there (`entry`; none after a removal). changed: something else is there. later: it is in use. Nothing moved but with done. */
export type Put = { done: true; entry?: Entry } | 'changed' | 'later' | { problem: string };

export interface Source {
  /** The text this root was marked with (none yet: undefined), or why the root cannot be used now. */
  mark(): Promise<{ text?: string } | { missing: string }>;
  setMark(text: string): Promise<void>;
  list(): Promise<Listing>;
  /** The content at `rel`; undefined: nothing readable is there, or it changed meanwhile. */
  hash(rel: string): Promise<{ sha: string; entry: Entry } | undefined>;
  read(rel: string, offset: number): Promise<Piece | undefined>;
  /** Where `rel` goes when it makes room: replaced = the one last copy; deleted, lost = the trash. */
  aside(rel: string, why: 'replaced' | 'deleted' | 'lost', sha: string): Promise<string>;
  put(rel: string, change: Change): Promise<Put>;
  /** After a put that broke off: moves `aside` back to `rel` when nothing is there and it is the content `sha`. */
  back(rel: string, aside: string, sha: string): Promise<void>;
  /** How many bytes of an arriving content are here already; 'full' when the rest of `size` does not fit. */
  held(sha: string, size: number): Promise<number | 'full'>;
  append(sha: string, offset: number, bytes: Buffer): Promise<void>;
  /** Whether the arrived content is whole; a wrong one is thrown away. */
  whole(sha: string): Promise<boolean>;
  /** Makes the content from a file that is here already. */
  copy(rel: string, sha: string): Promise<boolean>;
  /** Throws away arrived contents nobody waits for and the oldest trash. */
  tidy(wanted: ReadonlySet<string>): Promise<void>;
  /** Tells of changes as they happen, where it can; the returned function ends it. */
  watch(changed: () => void): () => void;
}

export const WHY = {
  name: 'Its name cannot exist on every system (Windows forbids : * ? " < > | \\, a dot or space at the end, and names like CON).',
  long: 'Its path is too long.',
  clash: 'Another file or folder here has the same name in other letters (upper and lower case, or accents).',
  link: 'It is a link; links are not followed.',
  volume: 'It lies on another drive.',
  blocked: 'A file, folder or link is where it belongs.',
  full: 'The disk is full.',
} as const;
