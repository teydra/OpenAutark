// The list of a plugin's files and the hash that pins a version: one line per file, `<sha256> <size> <path>`, sorted by
// path in plain code-unit order, one LF after every line, the last too. The hash is the sha256 of that text. The app
// downloads the list by this hash and holds every byte it installs against it, so this text is the contract itself:
// a changed blank here makes every plugin in the store unusable (worked example in test/folder.test.mjs).
// Owns: that text. Never: reads files or decides which belong in it.

import { createHash } from 'node:crypto';

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** `files`: a Map of path to bytes. Returns {text, hash, files, bytes}. */
export function fileList(files) {
  const paths = [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const text = paths.map((path) => `${sha256(files.get(path))} ${files.get(path).length} ${path}\n`).join('');
  return { text, hash: sha256(text), files: paths.length, bytes: paths.reduce((sum, path) => sum + files.get(path).length, 0) };
}
