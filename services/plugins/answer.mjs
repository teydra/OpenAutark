// The answer to a request: somebody wants to add, change or delete the listing file of their plugin. This looks at the
// request through GitHub's API, says in one comment what has to change, or merges it.
// It runs with the rights of our repository on something a stranger sent, so:
//   - the request is data. Nothing of it is checked out, run, or put into a shell line; the workflow hands over its number
//     and nothing else, and the title, text and branch of the request are never read;
//   - what was checked is what gets merged: every read names the exact commits of the request and of main, and the merge
//     names the request's commit again. GitHub refuses it when somebody pushed in between; that push starts a new answer;
//   - main can move too, when another request is merged during the check: right before the merge both are asked again, and
//     when main is another commit everything is checked once more. Two merges in the same second can still pass each
//     other; then both files are on main, and the daily run judges them in order and takes only the first (run.mjs);
//   - the author may own what they list: the number of the account that opened the request has to be the owner's.
// usage: node answer.mjs --request <number>, with GH_TOKEN and STORE (owner/name) in the environment
// Owns: this answer. Never: says that a plugin was checked or is safe (nobody read its code), closes a request, or lists
// anything itself: that is the run's work, from the head of the author's repository at that time.

import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerWith, bullets } from './comments.mjs';
import { github, Unsure } from './github.mjs';
import { takenOut } from './list.mjs';
import { barredBy, code, COMMIT, HOUSE, idOfFile, LIMITS, ownerPart, ownerProblems, parseListing, titleProblem, titlesOf } from './rules.mjs';
import { readVersion } from './source.mjs';

const PLAIN_FILE = 33188; // 100644: no link, no program
const ROUNDS = 3;
const STAFF = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const REFUSED = (sentences) => `Not in the store yet. Please change this:\n\n${bullets(sentences)}\n\nWhen you have changed your request, the answer comes by itself. When you changed only your plugin's repository, close this request and open it again.`;
const LATER = 'GitHub gave no clear answer just now, so nothing was decided. Nothing is wrong with your request. Close it and open it again in some minutes.';

const LISTED = (id, version, hints) => [
  `Your plugin is let in as \`${id}\`: ${code(version.title)}. It shows up in Autark after the next run, normally within the hour.`,
  `What people will see that it can access: ${access(version)}`,
  ...(hints.length ? [`Worth a look:\n\n${bullets(hints)}`] : []),
  `New versions need no request: push them to your repository, and they come to people ${LIMITS.waitDays} days later. To take back a version that still waits, put your folder back as it was before. To leave the store, delete your file here by a request.`,
  'A program compared your folder with the store\'s rules. Nobody has read your code, and the store says so to everyone.',
].join('\n\n');
const access = ({ program, internet, dashboard }) => [
  dashboard ? 'its page can read the company\'s chats, files, tasks and calendar' : '', internet ? 'it can send to the internet' : '', program ? 'it runs a program that can do everything on the PC' : '',
].filter(Boolean).join('; ').concat('.');

const CHANGED = (id) => `The file of \`${id}\` is changed. If the new place holds other files than before, they count as a new version and come to people ${LIMITS.waitDays} days after the next run.`;
const REMOVED = (id) => `\`${id}\` leaves the store with the next run. Copies people have installed keep working and get no more updates. The name stays yours.`;

/** The request as far as it counts: {author, head, open, merged, draft, toMain, staff}. */
async function requestOf(hub, store, number) {
  const pull = await hub.get(`/repos/${store}/pulls/${number}`);
  const usable = COMMIT.test(pull.head?.sha ?? '') && Number.isSafeInteger(pull.user?.id);
  if (!usable) throw new Unsure('the request came without its commit or author');
  return {
    open: pull.state === 'open', merged: pull.merged === true, draft: pull.draft === true, toMain: pull.base?.ref === 'main' && pull.base?.repo?.full_name?.toLowerCase() === store.toLowerCase(),
    author: { id: pull.user.id, login: String(pull.user.login), type: pull.user.type }, head: pull.head.sha, staff: STAFF.has(pull.author_association),
  };
}

async function commitOf(hub, store, branch) {
  const { status, body } = await hub.rest('GET', `/repos/${store}/git/ref/heads/${branch}`);
  if (status === 404) return undefined;
  if (status !== 200 || !COMMIT.test(body?.object?.sha ?? '')) throw new Unsure(`answer ${status}`);
  return body.object.sha;
}

/** What the store holds at these commits: the listing files on main, what was taken out and why, and the run's rows. */
async function storeAt(hub, store, main, index) {
  const files = await hub.texts(store, main, 'plugins') ?? [];
  const listings = new Map();
  for (const file of files) {
    const { id } = idOfFile(file.path);
    if (id !== undefined && file.type === 'blob' && file.text !== undefined) listings.set(id, parseListing(Buffer.from(file.text), file.path));
  }
  const text = async (file, commit) => hub.get(`/repos/${store}/contents/${file}?ref=${commit}`, { text: true });
  let rows = {};
  if (index) {
    const state = JSON.parse(await text('state/plugins.json', index));
    if (state?.v !== 1) throw new Error('state/plugins.json cannot be read as format 1');
    rows = state.plugins;
  }
  return { listings, rows, out: takenOut(await text('out.json', main)) };
}

/**
 * Checks the request at `head` against the store at `main`. Returns {silent}, {refused: sentences} or
 * {merge: title of the commit, say: the comment}. Every reason is collected, so an author changes everything at once.
 */
async function check(hub, store, request, main, index, now) {
  const { head, author, staff } = request;
  const { files } = await hub.get(`/repos/${store}/compare/${main}...${head}`);
  if (!Array.isArray(files)) throw new Unsure('the request came without its files');
  const inPlugins = (file) => [file.filename, file.previous_filename].some((name) => name?.startsWith('plugins/'));
  if (staff && !files.some(inPlugins)) return { silent: true }; // work on the repository itself: a person's matter
  if (files.length !== 1 || files[0].status === 'renamed') {
    const count = files.length === 1 ? 'renames a file' : `changes ${files.length === 0 ? 'no file' : `${files.length} files`}`;
    return { refused: [`This request ${count}. A request adds, changes or deletes exactly one file, \`plugins/<your GitHub name>.<plugin name>.json\`. For a second plugin or a new name open a second request.`] };
  }
  const [file] = files;
  const { id, problem } = idOfFile(file.filename);
  if (problem) return { refused: [inPlugins(file) ? problem : `This request changes ${code(file.filename)}. Authors change only their own file, \`plugins/<your GitHub name>.<plugin name>.json\`.`] };

  const held = await storeAt(hub, store, main, index);
  const known = held.rows[id]?.owner === undefined ? undefined : held.rows[id];
  if (file.status === 'removed') {
    const own = known ? known.owner === author.id : ownerPart(id) === author.login.toLowerCase();
    return own ? { merge: `Remove ${id}`, say: REMOVED(id) } : { refused: [`Only the account that owns \`${id}\` can take it out of the store.`] };
  }

  const refused = [];
  const { mode, size } = await hub.fileAt(store, head, file.filename);
  if (mode !== PLAIN_FILE) return { refused: [`${code(file.filename)} has to be a plain text file, not a link or a program.`] };
  if (!Number.isSafeInteger(size)) throw new Unsure('the file came without its size');
  // a file that is too large is refused by its size and never loaded
  const load = async () => Buffer.from((await hub.get(`/repos/${store}/git/blobs/${encodeURIComponent(file.sha)}`)).content ?? '', 'base64');
  const listing = parseListing(size > LIMITS.listingBytes ? Buffer.alloc(LIMITS.listingBytes + 1) : await load(), file.filename);
  if (held.out.has(id)) refused.push(`\`${id}\` was taken out of the store, so its file cannot be changed or added again.`);
  if (listing.problems) return { refused: [...refused, ...listing.problems] };

  const [repo] = await hub.heads([{ repo: listing.repo }]);
  if (repo.state === 'unsure') throw new Unsure('no answer about the repository');
  if (repo.state === 'gone' || repo.isPrivate) return { refused: [...refused, `There is no public repository ${code(listing.repo)}. Make it public, or correct "repo" in the file.`] };
  if (repo.owner.type === 'User' && repo.owner.id !== author.id) {
    return { refused: [...refused, `${code(listing.repo)} belongs to the account ${code(repo.owner.login)}, and this request comes from ${code(author.login)}. Only the owner of a repository can list what is in it.`] };
  }
  if (repo.name.toLowerCase() !== listing.repo.toLowerCase()) refused.push(`${code(listing.repo)} is called ${code(repo.name)} now. Write that name into "repo".`);
  const others = [...held.listings].filter(([other]) => other !== id)
    .map(([other, place]) => ({ id: other, repo: '', path: '', ...place, ...(held.rows[other]?.owner === undefined ? {} : { owner: held.rows[other].owner }) }));
  refused.push(...ownerProblems({ id, path: listing.path, repo, known, others, now }));
  if (repo.owner.type !== 'User') return { refused };
  const barred = barredBy(held.out, held.rows)(repo);
  if (barred) return { refused: [...refused, barred] };

  if (!repo.commit) return { refused: [...refused, `${code(repo.name)} has no files yet.`] };
  const [{ state, tree }] = await hub.trees([{ node: repo.node, commit: repo.commit, path: listing.path }]);
  if (state !== 'ok') throw new Unsure('no answer about the folder');
  const reading = await readVersion(hub, { id, repo: repo.name, commit: repo.commit, path: listing.path, tree });
  if (reading.refused) return { refused: [...refused, ...reading.refused] };
  const titles = Object.entries(held.rows).filter(([other, row]) => other !== id && row.pin && row.owner !== repo.owner.id && held.listings.has(other) && row.removed === undefined).flatMap(([, row]) => titlesOf(row));
  const title = titleProblem(reading.version.title, { owner: repo.owner.id, others: titles, kept: held.listings.has(id) ? known?.pin?.title : undefined });
  if (title) refused.push(title);
  if (refused.length) return { refused };
  return held.listings.has(id) ? { merge: `Change ${id}`, say: CHANGED(id) } : { merge: `Add ${id}`, say: LISTED(id, reading.version, reading.hints) };
}

/** Merges exactly `head`. When the answer gets lost, the request itself says whether it was merged. */
async function merge(hub, store, number, head, title) {
  try {
    return await hub.rest('PUT', `/repos/${store}/pulls/${number}/merge`, { body: { sha: head, merge_method: 'squash', commit_title: title, commit_message: '' } });
  } catch (error) {
    if (error instanceof Unsure && (await requestOf(hub, store, number)).merged) return { status: 200 };
    throw error;
  }
}

/** Answers request `number`. Returns 'merged', 'refused', 'silent' or 'later'. */
export async function answer({ hub, store, number, now = Date.now() }) {
  const say = (text) => answerWith(hub, store, number, text);
  try {
    let request = await requestOf(hub, store, number);
    if (!request.open || !request.toMain) return 'silent';
    if (request.draft) { await say(REFUSED(['The request is a draft. Press "Ready for review" when it is finished.'])); return 'refused'; }
    let notMerged = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const main = await commitOf(hub, store, 'main');
      if (!main) throw new Unsure('no answer about main');
      const result = await check(hub, store, request, main, await commitOf(hub, store, 'index'), now);
      if (result.silent) return 'silent';
      const { head } = request;
      request = await requestOf(hub, store, number);
      if (request.head !== head || !request.open || !request.toMain) return 'silent'; // a push during the check: its own answer is on the way
      if (result.refused) { await say(REFUSED(result.refused)); return 'refused'; }
      if (await commitOf(hub, store, 'main') !== main) continue;
      const { status } = await merge(hub, store, number, head, result.merge);
      if (status === 200) { await say(result.say).catch(() => {}); return 'merged'; } // merged is merged, also when the comment fails
      if (status === 409) return 'silent';
      // 405 says a conflict, and also that main moved in this very moment: once more from the start tells them apart
      if (status === 405 && ++notMerged === 1) continue;
      if (status === 405) { await say(REFUSED(['GitHub cannot merge this request, because the same file was changed in the store meanwhile. Update your branch from `main`, or open a new request.'])); return 'refused'; }
      throw new Unsure(`the merge was answered with ${status}`);
    }
    throw new Unsure('main moved all the time');
  } catch (error) {
    if (!(error instanceof Unsure)) throw error;
    console.log(`no clear answer: ${error.message}`);
    await say(LATER);
    return 'later';
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const number = Number(process.argv[process.argv.indexOf('--request') + 1]);
  const { GH_TOKEN: token, STORE: store, GITHUB_OUTPUT: output } = process.env;
  if (!Number.isSafeInteger(number) || number < 1 || !token || !store) throw new Error('--request, GH_TOKEN and STORE are needed');
  const result = await answer({ hub: github({ token }), store, number }).catch((error) => { console.error(`The answer stopped: ${error.message}`); return 'later'; });
  console.log(`request ${number}: ${result}`);
  if (output) appendFileSync(output, `result=${result}\n`);
  if (result === 'later') process.exitCode = 1;
}
