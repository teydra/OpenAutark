// What the store's program writes under a request, as `github-actions[bot]`. Its own comments carry a hidden mark, and it
// takes only a comment for its own that has the mark and that name: anybody can write the mark, nobody else the name.
// The sentences come from rules.mjs and hold a stranger's text only as code spans; nothing else of theirs gets in here.
// `node comments.mjs --notes <file>` writes what the daily run left to say, after the list was pushed, so that nobody
// hears of something that did not happen. A comment that fails stops nothing; the next run says it once more.
// Owns: finding, adding and taking away these comments. Never: decides, or touches what somebody else wrote.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { github } from './github.mjs';
import { clipped } from './rules.mjs';

const BOT = 'github-actions[bot]';
const MOST = 100;
const PAGES = 10;

export const bullets = (sentences) => clipped(sentences).map((sentence) => `- ${sentence}`).join('\n');

/** Our own comment with this mark under a request, undefined when there is none among the first PAGES hundred. */
async function ownComment(hub, store, request, mark) {
  for (let page = 1; page <= PAGES; page++) {
    const comments = await hub.get(`/repos/${store}/issues/${request}/comments?per_page=100&page=${page}`);
    const own = comments.find((comment) => comment.user?.login === BOT && comment.body?.startsWith(mark));
    if (own || comments.length < 100) return own;
  }
  return undefined;
}

/** One comment per request for the answer. A new answer is a new comment, because GitHub mails nothing for an edited one, and then the old one goes. */
export async function answerWith(hub, store, request, text) {
  const mark = '<!-- autark-plugins:answer -->';
  const own = await ownComment(hub, store, request, mark);
  const body = `${mark}\n${text}`;
  if (own?.body === body) return;
  const { status } = await hub.rest('POST', `/repos/${store}/issues/${request}/comments`, { body: { body } });
  if (status >= 300) throw new Error(`the comment was not taken (${status})`);
  if (own) await hub.rest('DELETE', `/repos/${store}/issues/comments/${own.id}`).catch(() => {}); // else it goes with the next answer
}
/** The daily run's notes [{request, id, mark, sentences}]: each once, known by its mark. Returns how many did not get through. */
export async function sayNotes(hub, store, notes) {
  let failed = 0;
  for (const note of notes.slice(0, MOST)) {
    try {
      const mark = `<!-- autark-plugins:run ${note.mark} -->`;
      if (await ownComment(hub, store, note.request, mark)) continue;
      const kept = note.listed ? 'The version in the store stays as it is until this is changed.' : 'The plugin is not in the store until this is changed.';
      const text = `The daily run of the store could not take what is in the repository of \`${note.id}\` now:\n\n${bullets(note.sentences)}\n\n${kept} The store looks again every day; you need no new request.`;
      const { status } = await hub.rest('POST', `/repos/${store}/issues/${note.request}/comments`, { body: { body: `${mark}\n${text}` } });
      if (status >= 300) failed += 1;
    } catch { failed += 1; }
  }
  return failed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const notes = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--notes') + 1], 'utf8'));
  const failed = await sayNotes(github({ token: process.env.GH_TOKEN }), process.env.STORE, notes);
  console.log(`said: ${Math.min(notes.length, MOST) - failed} of ${notes.length}`);
}
