// The public library's shapes (owner 14.11.2026: skills and notes anyone shares, found by their words, rated by those who
// used them, no sign-in; owner 04.12.2026: "I don't want a library server, and if we need anything, we do it with
// Firebase"): the index is the branch library-index of teydra/OpenAutark on GitHub, written by a GitHub Action
// (services/library); every Autark reads its catalogue and sends signed Firestore rows (runtime/library).
// Owns: the shapes and the addresses. Never: logic (runtime/library/).
// 04.12.2026 (DESIGN-2 §4): CatalogRow is one entry of catalog.json (path, commit, hash, files, owner); the server's hit, page
// and item shapes, the flags, the share's address and the server's URL went with the server.
// 04.12.2026 (owner: the index is like a search engine – every public skill, its licence shown, not a gate): `license` is
// whatever the skill states, and openLicense says whether it lets me pass the text on (OPEN_LICENSES, the one open list –
// services/library/crawl.mjs imports it; keep this file free of TypeScript-only syntax and of imports, Node runs it there).
// 04.12.2026 (owner asked about 100,000 skills): the catalogue is a release asset built once a day (LIBRARY_CATALOG_URL –
// no bandwidth limit), named by catalog-meta.json in the index branch (CATALOG_META, CATALOG_ASSET: one name for app and build).

export type LibraryKind = 'skill' | 'note';

/** One entry of the index's catalogue: what the local catalogue keeps – never the text. */
export interface CatalogRow {
  id: string;
  kind: LibraryKind;
  name: string;
  description: string;
  /** The licence as the skill or its repository states it: an SPDX id when it is an open one (see openLicense), else its own
   *  words, else 'none'; CC0-1.0 for what Autark teams shared. */
  license: string;
  author: string;
  /** The GitHub repository it was read from ('owner/name'); '' for one an Autark team shared (its files lie in the index branch, shared/<kind>/<id>/). */
  repo: string;
  /** Its folder in that repository ('' at the root). */
  path: string;
  /** The commit it was read at: its files are read at this commit, which never changes ('' for one a team shared). */
  commit: string;
  /** sha256 of its SKILL.md with whitespace runs as one space – what knowledge.open checks the text it reads against. */
  hash: string;
  /** The files beside its SKILL.md, by relative path. */
  files: string[];
  /** The stars of its repository (one number per repository, not per skill). */
  ghStars: number;
  /** The sum of its ratings' stars and how many raters (keys) – the average is stars / votes. */
  stars: number;
  votes: number;
  uses: number;
  /** YYYY-MM-DD. */
  updated: string;
  /** key16 of the Autark that shared it (only an entry a team shared). */
  owner?: string;
}

/** What those who used an entry wrote (notes/<id>.json of the index, the newest five). */
export interface LibraryNote {
  stars: number;
  note: string;
  /** YYYY-MM-DD. */
  day: string;
}

/** The licences that let a text be passed on, as SPDX ids – the one list (services/library/crawl.mjs imports it too). */
export const OPEN_LICENSES: readonly string[] = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'Unlicense', 'CC0-1.0', 'CC-BY-4.0', 'MPL-2.0'];

/** True when the licence is one of the open SPDX ids (what the crawler writes for them); words, 'none' and '' are not. */
export const openLicense = (license: string): boolean => OPEN_LICENSES.includes(license.trim());

/** The form of a SKILL.md that its `hash` is the sha256 of: a leading BOM dropped, every whitespace run one space, trimmed –
 *  the one rule for the index (services/library/index-store.mjs) and for the app's check (runtime/library/hub.ts). */
export const hashForm = (text: string): string => text.replace(/^﻿/, '').replace(/\s+/g, ' ').trim();

/** An entry's version as a candidate and derived-from name it: the first 12 hex of its hash. */
export const entryVersion = (entry: Pick<CatalogRow, 'hash'>): string => entry.hash.slice(0, 12);

const DOCUMENT_FILE = /\.(md|txt|json|ya?ml|toml|csv)$/i;

/** A file that is a plain document (.md .txt .json .yaml .yml .toml .csv, nothing under scripts/) – the rest is code or binary, a stranger's program. */
export const isDocumentFile = (file: string): boolean => DOCUMENT_FILE.test(file) && !/(^|[\\/])scripts[\\/]/i.test(file);

/** The files beside an entry that are code – what "has scripts" means. */
export const scriptFiles = (files: readonly string[]): string[] => files.filter((file) => !isDocumentFile(file));

export interface PublishInput {
  kind: LibraryKind;
  name: string;
  /** The whole Markdown text (front matter included for a skill). */
  text: string;
}

/** `id`: the entry's id once the index took it – its name, or `<name>--<key8>` when another Autark owns that name. */
export type PublishResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'off' | 'secret' | 'internal' | 'no-check' | 'failed'; text: string };

/** Where public files of GitHub are read raw. */
export const GITHUB_RAW = 'https://raw.githubusercontent.com/';

/** The GitHub repository that holds the library's index and its catalogue. */
const LIBRARY_REPO = 'teydra/OpenAutark';

/** The public library's index (the branch library-index); AUTARK_LIBRARY_URL points a test or a copy elsewhere. */
export const LIBRARY_INDEX_URL = `${GITHUB_RAW}${LIBRARY_REPO}/library-index/`;

/** The catalogue's file names: the small meta in the index branch – { v: 1, built, sha256 (of the gz), bytes, count } – and
 *  the catalogue itself, gzip of { v: 1, built, entries } (services/library/build.mjs writes both). */
export const CATALOG_META = 'catalog-meta.json';
export const CATALOG_ASSET = 'catalog.json.gz';

/** The catalogue as an asset of the rolling release library-catalog: release assets have no bandwidth limit, files of the
 *  repository do (a tag of its own – one named like the branch would make `library-index` ambiguous for git and raw reads). */
export const LIBRARY_CATALOG_URL = `https://github.com/${LIBRARY_REPO}/releases/download/library-catalog/${CATALOG_ASSET}`;
