// One folder in an author's repository, at one exact commit, read into a version: its files by the rules (rules.mjs), its
// bytes, what the app will say of it (folder.mjs) and its file list with the hash (file-list.mjs).
// The tree is asked by the id it has in that commit and every file by that commit, so a branch that moves while this
// reads changes nothing: what comes out is that commit's folder, whole, or nothing.
// Owns: the way from a commit to a version. Never: chooses the commit (github.mjs heads does), judges the title or the
// owner, writes anything, or runs what it reads.

import { fileList } from './file-list.mjs';
import { readFolder } from './folder.mjs';
import { Unsure } from './github.mjs';
import { clipped, code, contentProblem, folderFiles, LIMITS, namePart } from './rules.mjs';

const AT_ONCE = 8;

/**
 * `tree`: the id of the folder's tree in `commit`, undefined when the commit has no such folder. Returns
 * {version: {commit, hash, files, bytes, title, …}, list, hints} or {refused: at most LIMITS.sentences sentences and a count}. Throws Unsure without a clear answer.
 */
export async function readVersion(hub, { id, repo, commit, path, tree }) {
  if (tree === undefined) return { refused: [path === '' ? `${code(repo)} has no files yet.` : `There is no folder ${code(path)} in ${code(repo)}. Check "path", small and capital letters too.`] };
  const [owner, name] = repo.split('/');
  const answer = await hub.get(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${tree}?recursive=1`);
  if (!Array.isArray(answer?.tree)) throw new Unsure('the folder came without its files');
  if (answer.truncated) return { refused: [`The folder holds far more files than the ${LIMITS.files} a plugin can have. Leave out what it does not need to run.`] };
  const { files, problems } = folderFiles(answer.tree);
  if (problems.length) return { refused: clipped(problems) }; // the run keeps them in its state

  const content = new Map();
  const waiting = [...files];
  const worker = async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) content.set(file.path, await hub.bytes(repo, commit, path, file));
  };
  await Promise.all(Array.from({ length: AT_ONCE }, () => worker().catch((error) => { waiting.length = 0; throw error; })));

  const refused = files.map((file) => contentProblem(file.path, content.get(file.path))).filter(Boolean);
  const reading = readFolder(content, namePart(id));
  refused.push(...reading.refused);
  const list = fileList(content);
  if (refused.length) return { refused: clipped(refused) };
  return { version: { commit, hash: list.hash, files: list.files, bytes: list.bytes, ...reading.read }, list: list.text, hints: reading.hints };
}
