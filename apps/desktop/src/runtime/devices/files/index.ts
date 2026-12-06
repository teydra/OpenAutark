// One file engine (rebuild identity-sync P7, 30.11.2026; plan §3.6) – the island's door. Every file that moves between
// linked devices moves through it: by sha256, in pieces of at most 1 MiB, from any linked device that has it, grown in
// one temp file (or in memory, for a sealed root) and put in place by one writer. Before, eight engines did that each in
// their own way (three piece sizes defined, two scanners each capped at 200,000 files, four temp-and-rename writers, two
// conflict rules).
// - roots.ts – the roots as configuration (data, blobs, home:<agent>, browser:<agent>, logins:<plan>, send:<id>): which
//   paths travel, who holds them, the conflict rule, whether a root is a secret.
// - engine.ts – pull from the holders (tryWays) to a file or into memory, pieces served, pushed files (sender and receiver).
// - scan.ts – the one scanner and manifest entry: walk (MAX_FILES), look, the link guard, a root folder's identity.
// - writer.ts – the one writer: temp beside, rename (a copy where Windows refuses it), mode 0600 for a secret, free names.
// - hooks.ts, cookies.ts – the conflict rules: newer wins, keep both, newer token, the cookie merge.
// The manifests of data, home and browser and the plan logins are units of the version-vector sync (sync/kinds/files.ts,
// home.ts, browser.ts, logins.ts); their pieces go by 'sync.file' (get, blob, home, browser), a sent file by 'files.put';
// the callers in devices/sync/ and devices/ speak it and use this island for everything a file needs. Accounts' own
// whole-file writes (accounts/login-file.ts, cli-homes.ts) import writer.ts and hooks.ts directly (roots.ts reads their
// login size).
// Owns: this door. Never: anything of its own – it only names what the island offers.

export { PIECE, appendPiece, pieceOf, pull, pullBytes, pushPieces, readPiece, type Holder, type Piece, type Pushed, type Recover } from './engine.ts';
export { Guard, MAX_FILES, hashFile, inside, look, rootId, walk, type Look, type Seen, type Tree } from './scan.ts';
export { placeFile, placeFolder, putInPlace, putInPlaceSync, tempBeside, writeWhole, writeWholeSync } from './writer.ts';
export { ROOTS, homePeers, isAgentId, type Conflict, type Root } from './roots.ts';
export { bumpVv, copyName, decide, dominates, joinVv, newerToken, type Version, type Vv } from './hooks.ts';
export { isState, joinRemoved, mergeStates, putIn, removals, without, type Removed, type SharedState } from './cookies.ts';
