// What the folder sync needs of the place that holds one member's copy (CEO 19.12.2026: one small core, a narrow interface for
// a folder's source). A folder on this PC's disk is one (disk.ts), a folder of a linked phone the other (phone-source.ts).
// A path is `rel`: forward slashes below the root, in Unicode's composed form (NFC), the same on every system.
// Whatever cannot be read is said to be unread, never left out: a path that is merely not named is taken for deleted.
// Owns: this interface, the words of its refusals, and the rules all sources share: which names travel, where a file that makes
// room goes. Never: rows, versions, members or the network.

import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { portable, skipped, type Piece } from '../files/index.ts';

/** The source's own folder in the root: its mark, parts and what was set aside. It never travels, with a home project's mirror neither (files/roots.ts). */
export const OWN = '.autark-sync';
/** What the systems write into every folder they show; it would be in conflict all the time. */
const CLUTTER: ReadonlySet<string> = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
/** Files and folders of these names stay on their device, unsaid (.git, node_modules and others: files/roots.ts). */
export const staysHere = (name: string): boolean => skipped(name) || CLUTTER.has(name.toLowerCase());
/** Whether a path may travel: nothing in it leads elsewhere, is a name another system forbids, or stays on its device. */
export const travels = (rel: string): boolean => rel.split('/').every((name) => portable(name) && !staysHere(name));

/** A file as it lies there. `stamp` changes whenever the file does; '' = too fresh to tell, look again. */
export interface Entry { size: number; at: number; stamp: string }

/** What the watch noticed since the last look. True: the name itself may have changed, including everything below it. */
export interface Touched { paths: ReadonlyMap<string, boolean>; before: Listing }

export interface Listing {
  /** If present, this answer covers only these paths and everything below them. */
  at?: string[];
  files: Map<string, Entry>;
  /** Files and folders ('' = all) that could not be read: nothing is known about them or anything below. */
  unread: string[];
  /** Paths that cannot travel, each with the reason in plain words. */
  problems: Map<string, string>;
}

/** This path or any folder above it belongs to the set. */
export function under(has: { has(key: string): boolean }, rel: string): boolean {
  for (let at = rel; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) {
    if (has.has(at)) return true;
    if (!at) return false;
  }
}

/** Nothing is known about a path now: it, or a folder above it, could not be read or is something that does not travel. */
export function hidden({ unread, problems }: Pick<Listing, 'unread' | 'problems'>, rel: string): boolean {
  if (!unread.length && !problems.size) return false;
  return under({ has: (at) => unread.includes(at) || problems.has(at) }, rel);
}

/**
 * Puts `sha` ('' = nothing) where exactly `expect` ('' = nothing) is now; what was there goes to `aside`, below OWN. `from`:
 * the content lies there, below OWN too, set aside a moment ago under another name (a rename), and moves from there.
 */
export interface Change { expect: string; sha: string; at: number; aside: string; from?: string }

/** done: it is there (`entry`; none after a removal). changed: something else is there. later: it is in use. gone: `from` holds not that content. Nothing moved but with done. */
export type Put = { done: true; entry?: Entry } | 'changed' | 'later' | 'gone' | { problem: string };

/**
 * The text a root was marked with (none yet: undefined), or why the root cannot be used now; `away`: only because its device
 * is not connected. `bare`: no mark, and nothing that could travel either – the empty place where a drive belongs.
 */
export type Root = { text?: string; bare?: true } | { missing: string; away?: true };

export interface Source {
  mark(): Promise<Root>;
  setMark(text: string): Promise<void>;
  /** undefined: something changed, and the way there has no room for the list now; what is there is not known then. */
  list(only?: Touched): Promise<Listing | undefined>;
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
  /** Whether the local watch is dependable enough to space out two costly whole looks. */
  canPace?(): boolean;
  /** Tells of changes as they happen, where it can; the returned function ends it. */
  watch(changed: (rel?: string, named?: boolean) => void): () => void;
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

export type Kind = 'dir' | 'file' | 'link' | 'other';
export const MAX_REL = 1_000;

/** Which of one folder's entries (`above`: the folder's rel) may travel, each with its rel; what may not is said in `out`. */
export function sift<E extends { name: string; kind: Kind }>(above: string, entries: readonly E[], out: Listing): Array<E & { rel: string }> {
  const fold = (name: string): string => name.normalize('NFC').toLowerCase();
  const alike = new Map<string, number>();
  for (const { name } of entries) alike.set(fold(name), (alike.get(fold(name)) ?? 0) + 1);
  const go: Array<E & { rel: string }> = [];
  for (const entry of entries) {
    const name = entry.name.normalize('NFC');
    if (staysHere(name)) continue;
    const rel = above ? `${above}/${name}` : name;
    const why = entry.kind === 'link' ? WHY.link : entry.kind === 'other' ? undefined : !portable(name) ? WHY.name : rel.length > MAX_REL ? WHY.long
      : alike.get(fold(name))! > 1 ? WHY.clash : undefined;
    if (why) out.problems.set(rel, why);
    if (why || entry.kind === 'other') out.unread.push(rel); else go.push({ ...entry, rel });
  }
  return go;
}

const TRASH_DAYS = 30;
/** The trash's day folders, the oldest first: by their number, no clock decides. */
const days = (names: readonly string[]): string[] => names.filter((name) => /^\d{6}-/.test(name)).sort();
/** The day folders of the trash that go for good. */
export const overdue = (names: readonly string[]): string[] => days(names).slice(0, -TRASH_DAYS);

/**
 * Where `rel` goes when it makes room, below OWN: replaced = the one last copy, deleted and lost = today's folder of the trash.
 * Nothing there is ever overwritten by another content: a lost version and a file deleted once more today are named by their
 * content, and where a file lies in the way of a folder or the other way round, a new day folder begins. `trash`: the names in
 * the trash; `kinds`: what lies at paths below OWN.
 */
export async function asidePath(rel: string, why: 'replaced' | 'deleted' | 'lost', sha: string, trash: () => Promise<string[]>, kinds: (paths: string[]) => Promise<Array<Kind | undefined>>): Promise<string> {
  const { dir, name, ext, base } = posix.parse(rel);
  if (why === 'replaced') return `replaced/${createHash('sha256').update(rel).digest('hex').slice(0, 12)}/${base}`;
  const named = posix.join(dir, `${name} (${sha.slice(0, 8)})${ext}`);
  const today = new Date().toISOString().slice(0, 10);
  const last = days(await trash()).at(-1);
  if (last?.slice(7) === today) {
    const ask = [rel, named];
    for (let up = posix.dirname(rel); up !== '.'; up = posix.dirname(up)) ask.push(up);
    const [plain, same, ...above] = await kinds(ask.map((one) => `trash/${last}/${one}`));
    if (above.every((kind) => kind === undefined || kind === 'dir')) {
      if (why === 'deleted' && plain === undefined) return `trash/${last}/${rel}`;
      if (same === undefined || same === 'file') return `trash/${last}/${named}`;
    }
  }
  return `trash/${String(Number(last?.slice(0, 6) ?? 0) + 1).padStart(6, '0')}-${today}/${why === 'lost' ? named : rel}`;
}
