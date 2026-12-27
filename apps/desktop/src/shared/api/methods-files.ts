// RPC contract part: files by their path on this PC, the pane's file tab (handlers runtime/rpc/handlers/files-path.ts).
// No folder limits; for the owner and the phone ('manage'). B-076: `device` names the linked CEO PC the file is on (a
// tab that came from there) – the call goes on to that PC. B-081: a missing path answers with `near`, similar paths
// found on the PC that holds it. 25.12.2026: files.piecePath reads a file of any size bit by bit, so 'large' is what the
// editor cannot load, not what cannot be shown. Merged into Methods by module augmentation.
// Owns: these method shapes. Never: behaviour.

/** What a path holds now. `same`: the file still has the stamp the caller named in `since`. */
export type PathState = 'text' | 'binary' | 'large' | 'missing' | 'folder' | 'same';

export interface PathRead {
  /** The absolute path, normalised. */
  path: string;
  state: PathState;
  size: number;
  /** Tells a later read whether the file changed (mtime + size; '' for a missing file or a folder). */
  stamp: string;
  /** The content, for `state: 'text'`. */
  text?: string;
  /** B-081, with `state: 'missing'`: similar existing paths (at most 5, best first, the nearest existing folder last). */
  near?: PathEntry[];
}

export interface PathWritten { path: string; size: number; stamp: string }

export interface PathEntry { name: string; path: string; folder: boolean }

export interface PathList {
  path: string;
  /** The folder above; absent at a drive's or the system's root. */
  parent?: string;
  /** Folders first, then by name. */
  entries: PathEntry[];
  /** How many entries the folder has (more than `entries` when it is very long). */
  total: number;
  /** The folder does not exist. */
  missing?: true;
  /** B-081, with `missing`: similar existing paths (at most 5, best first, the nearest existing folder last). */
  near?: PathEntry[];
}

declare module '../api/methods.ts' {
  interface Methods {
    /** What the file at `path` holds; with `since` only a change costs a read. */
    'files.readPath': { params: { path: string; since?: string; device?: string }; result: PathRead };
    /** Writes the text (folders are created). `base`: the stamp it was made on; a file changed since is a conflict. */
    'files.writePath': { params: { path: string; text: string; base?: string; device?: string }; result: PathWritten };
    /** The bytes from `offset` on (base64, at most 1 MiB; empty past the end) and the file's whole size now. */
    'files.piecePath': { params: { path: string; offset: number; device?: string }; result: { data: string; size: number } };
    'files.listPath': { params: { path: string; device?: string }; result: PathList };
    /** The person confirms a network host (`\\host\…`): this PC may open paths there from now on. */
    'files.allowHost': { params: { host: string }; result: { host: string } };
  }
}

export {};
