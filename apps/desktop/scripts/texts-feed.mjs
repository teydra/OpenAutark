// The signed text feed, from the texts on main to the branch `texts-feed` that every app reads (docs/TEXT-FEED.md; the app's
// side is src/runtime/texts/feed.ts). .github/workflows/texts-feed.yml runs one step per job, so the key meets no write
// access and no shell of another step:
//   keygen <file>          a new key: the private half into <file> (outside this repository), the line for feed-keys.ts printed
//   show                   what would be signed, as Markdown for the person who approves it; `on` and `changed` for the workflow
//   protected              exit 1 unless the environment that holds the key waits for a person (GH_TOKEN, GITHUB_REPOSITORY)
//   sign --out <dir>       feed.json and its texts into <dir>, signed with TEXTS_FEED_KEY (PEM)
//   publish --out <dir>    checks <dir> as an app would and against what is published, then commits it to `texts-feed`
//   current                exit 1 when main has a newer text than this checkout (the release build runs it)
// Owns: these steps. The format, signing and opening are the app's own code (texts/signature.ts, texts/manifest.ts).
// Never: prints a private key, writes one into the repository, or publishes what an app would refuse.

import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEED_KEYS } from '../src/runtime/texts/feed-keys.ts';
import { feedCarries, parseManifest, sha256 } from '../src/runtime/texts/manifest.ts';
import { keyId, openFeed, publicOf, SIGNED_FILE, signFeed } from '../src/runtime/texts/signature.ts';
import { build } from './texts-manifest.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RESOURCES = 'apps/desktop/resources';
const BRANCH = 'refs/heads/texts-feed';
const PUBLISHED = 'refs/texts-feed/published';
export const ENVIRONMENT = 'texts-signing';
/** What decides what gets signed and how: a change here is read line by line before anyone approves. */
const SIGNING_CODE = ['.github/workflows/texts-feed.yml', '.github/workflows/texts-manifest.yml', 'apps/desktop/scripts/texts-feed.mjs', 'apps/desktop/scripts/texts-manifest.mjs', 'apps/desktop/src/runtime/texts', 'apps/desktop/src/shared/model/devices.ts'];
const SUMMARY_MAX = 900_000; // GitHub shows 1 MiB of a job's summary
const README = 'The AI texts of Autark, signed. `.github/workflows/texts-feed.yml` on main writes this branch; a change by hand is refused by every app.\n';

function run(cwd, args, options = {}) {
  const result = spawnSync('git', args, { cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...options, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...options.env } });
  if (result.error) throw result.error;
  return result;
}
function git(cwd, args, options) {
  const result = run(cwd, args, options);
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr.toString('utf8').trim() || `exit ${result.status}`}`);
  return result.stdout;
}
const line = (cwd, args, options) => git(cwd, args, options).toString('utf8').trim();

// ── what is here, what is published ─────────────────────────────────────────────────────────────────────────────────

/** What this checkout would sign: its manifest (with its commit) but for the security texts, and each text's bytes by sha256. Throws when texts.json is not current. */
export function collect(repo = REPO) {
  const root = path.join(repo, ...RESOURCES.split('/'));
  const written = JSON.parse(readFileSync(path.join(root, 'texts.json'), 'utf8'));
  if (JSON.stringify(build(written, { root })) !== JSON.stringify(written)) throw new Error('resources/texts.json is not current: run `node scripts/texts-manifest.mjs`');
  const texts = Object.fromEntries(Object.entries(written.texts).filter(([rel]) => feedCarries(rel)));
  const files = new Map([...Object.entries(texts), ...Object.entries(written.tasks)].map(([rel, entry]) => [entry.sha256, readFileSync(path.join(root, ...rel.split('/')))]));
  return { manifest: { format: written.format, commit: line(repo, ['rev-parse', 'HEAD']), texts, tasks: written.tasks }, files };
}

/** A signed file as an app opens it: its manifest, the commit it was made from and the key that signed it. */
function opened(bytes, keys) {
  const { payload, key } = openFeed(bytes, keys);
  const raw = JSON.parse(payload.toString('utf8'));
  const manifest = parseManifest(raw);
  if (!manifest?.serial) throw new Error('the signed file holds no text manifest with a serial');
  for (const kind of ['texts', 'tasks']) {
    if (Object.keys(manifest[kind]).length !== Object.keys(raw[kind] ?? {}).length) throw new Error(`the app's own reader leaves out some of the signed ${kind}`);
  }
  return { manifest, key, commit: /^[0-9a-f]{40}$/.test(raw.commit) ? raw.commit : undefined };
}

/** What the branch holds now; `feed` is missing when there is no branch yet or no key of this app signed what is there. */
export function published(repo = REPO, { remote = 'origin', keys = FEED_KEYS } = {}) {
  run(repo, ['update-ref', '-d', PUBLISHED]);
  if (!line(repo, ['ls-remote', remote, BRANCH])) return {};
  git(repo, ['fetch', '--quiet', '--no-tags', remote, `+${BRANCH}:${PUBLISHED}`]);
  const head = line(repo, ['rev-parse', PUBLISHED]);
  try { return { head, feed: opened(git(repo, ['show', `${PUBLISHED}:${SIGNED_FILE}`]), keys) }; } catch { return { head }; }
}

/**
 * The highest serial ever published under a key of this app (0: none). The release build puts it into the app, which then
 * refuses an older feed even when it holds none yet. The whole history counts: an old feed pushed on top lowers nothing.
 */
export function floor(repo = REPO, { remote = 'origin', keys = FEED_KEYS } = {}) {
  if (!keys.length || !published(repo, { remote, keys }).head) return 0;
  const serials = line(repo, ['rev-list', PUBLISHED, '--', SIGNED_FILE]).split('\n').filter(Boolean).map((commit) => {
    try { return opened(git(repo, ['show', `${commit}:${SIGNED_FILE}`]), keys).manifest.serial; } catch { return 0; }
  });
  return Math.max(0, ...serials);
}

// ── sign ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Writes feed.json and the texts it names into `out`. The key must be one the app trusts, else no app would take it. */
export function signInto(out, { repo = REPO, pem, keys = FEED_KEYS, now = Date.now() }) {
  if (!pem) throw new Error(`no key: TEXTS_FEED_KEY is empty (a secret of the environment ${ENVIRONMENT})`);
  if (!keys.includes(publicOf(pem))) throw new Error('this key is not in src/runtime/texts/feed-keys.ts: no app would trust what it signs');
  const { manifest, files } = collect(repo);
  const signed = signFeed(Buffer.from(JSON.stringify({ ...manifest, serial: Math.floor(now / 1000) }), 'utf8'), pem);
  mkdirSync(path.join(out, 'texts'), { recursive: true });
  for (const [sum, bytes] of files) writeFileSync(path.join(out, 'texts', `${sum}.md`), bytes);
  writeFileSync(path.join(out, SIGNED_FILE), signed);
}

// ── publish ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The feed in `out` when an app that holds `before` would take it; throws with the reason otherwise. */
export function check(out, before, { keys = FEED_KEYS } = {}) {
  const feed = opened(readFileSync(path.join(out, SIGNED_FILE)), keys);
  for (const kind of ['texts', 'tasks']) {
    for (const [rel, entry] of Object.entries(feed.manifest[kind])) {
      if (!feedCarries(rel)) throw new Error(`${rel}: a security text comes with an app update, never with the feed`);
      if (sha256(readFileSync(path.join(out, 'texts', `${entry.sha256}.md`))) !== entry.sha256) throw new Error(`${rel}: its bytes do not match the manifest`);
      const old = before?.manifest[kind][rel];
      if (old && (entry.v < old.v || (entry.v === old.v && entry.sha256 !== old.sha256))) throw new Error(`${rel}: version ${entry.v} does not follow the published ${old.v}`);
    }
  }
  if (before && feed.manifest.serial <= before.manifest.serial) throw new Error('it is not newer than what is published');
  return feed;
}

/** One commit on `texts-feed` with the new feed; the texts the last one named stay for an app that just read it. */
export function publish(out, { repo = REPO, remote = 'origin', keys = FEED_KEYS } = {}) {
  const last = published(repo, { remote, keys });
  const feed = check(out, last.feed, { keys });
  if (!feed.commit) throw new Error('the signed file does not name its commit');
  if (last.feed?.commit && run(repo, ['merge-base', '--is-ancestor', last.feed.commit, feed.commit]).status !== 0) throw new Error(`${feed.commit} does not follow the published ${last.feed.commit}`);
  const sumsOf = (manifest) => [...Object.values(manifest.texts), ...Object.values(manifest.tasks)].map((entry) => `${entry.sha256}.md`);
  const blob = (bytes) => line(repo, ['hash-object', '-w', '--no-filters', '--stdin'], { input: bytes });
  const tree = (items) => line(repo, ['mktree'], { input: items.map(([name, kind, id]) => `${kind === 'tree' ? '040000' : '100644'} ${kind} ${id}\t${name}\n`).join('') });
  const texts = new Map();
  if (last.feed) for (const name of sumsOf(last.feed.manifest)) { const found = run(repo, ['rev-parse', '--verify', '--quiet', `${PUBLISHED}:texts/${name}`]); if (found.status === 0) texts.set(name, found.stdout.toString('utf8').trim()); }
  for (const name of sumsOf(feed.manifest)) texts.set(name, blob(readFileSync(path.join(out, 'texts', name))));
  const root = tree([[SIGNED_FILE, 'blob', blob(readFileSync(path.join(out, SIGNED_FILE)))], ['README.md', 'blob', blob(README)], ['texts', 'tree', tree([...texts].map(([name, id]) => [name, 'blob', id]))]]);
  const who = { GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com' };
  const commit = line(repo, ['commit-tree', root, ...(last.head ? ['-p', last.head] : []), '-m', `texts: serial ${feed.manifest.serial} from ${feed.commit}`], { env: { ...who, GIT_COMMITTER_NAME: who.GIT_AUTHOR_NAME, GIT_COMMITTER_EMAIL: who.GIT_AUTHOR_EMAIL } });
  git(repo, ['push', '--quiet', remote, `${commit}:${BRANCH}`]); // never forced: a feed that came in between is refused here
  return { commit, serial: feed.manifest.serial };
}

// ── show ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A text as it is, in a block it cannot close. */
const block = (kind, text) => [`\`\`\`\`\`${kind}`, text.replaceAll('`````', '` ` ` ` `').trimEnd(), '`````', ''];

/** What a person reads before approving: each changed text's lines, and first of all a change to the signing itself. */
export function show({ repo = REPO, remote = 'origin', keys = FEED_KEYS, web = '' } = {}) {
  const { manifest, files } = collect(repo);
  if (!keys.length) return { on: false, changed: false, text: '## Text feed: off\n\nThe app holds no key for it (`src/runtime/texts/feed-keys.ts`), so nothing is signed and every app uses its own texts. `docs/TEXT-FEED.md` has the steps.\n' };
  const last = published(repo, { remote, keys });
  const before = last.feed;
  const changed = [];
  const gone = [];
  for (const kind of ['tasks', 'texts']) { // tasks first: every Manager carries one out
    for (const [rel, entry] of Object.entries(manifest[kind])) {
      const old = before?.manifest[kind][rel];
      if (JSON.stringify(old) !== JSON.stringify(entry)) changed.push({ rel, entry, old });
    }
    for (const rel of Object.keys(before?.manifest[kind] ?? {})) if (!manifest[kind][rel]) gone.push(rel);
  }
  const out = [`## Texts to sign from ${manifest.commit}`, ''];
  if (before?.commit) {
    out.push(`Everything since the last signed commit: ${web ? `${web}/compare/${before.commit}...${manifest.commit}` : `${before.commit}...${manifest.commit}`}`, '');
    const known = run(repo, ['cat-file', '-e', `${before.commit}^{commit}`]).status === 0;
    const code = known ? line(repo, ['diff', '--name-only', before.commit, 'HEAD', '--', ...SIGNING_CODE]) : 'the last signed commit is not in this history';
    if (code) out.push('> [!CAUTION]', '> **What signs the texts changed too.** Approving runs this new code with the key. Read these changes on GitHub itself first:', ...code.split('\n').map((name) => `> - ${name}`), '');
  } else {
    out.push('> [!CAUTION]', `> **${last.head ? 'What is published now carries no signature this app trusts' : 'Nothing was signed before'}.** So there is nothing to compare with: read the workflow and the texts at this commit.`, '');
  }
  if (!changed.length && !gone.length) out.push('Nothing changed since the last signature.');
  for (const rel of gone) out.push(`- ${rel}: taken back, each app's own text stands again`);
  for (const { rel, entry, old } of changed) {
    const window = [entry.minApp && `from ${entry.minApp}`, entry.maxApp && `up to ${entry.maxApp}`].filter(Boolean).join(' ');
    const reach = [window ? `apps ${window}` : 'every app, however old', entry.uses && 'if it has the tools and placeholders named', entry.needs && `needs ${entry.needs.join(', ')}`].filter(Boolean).join(', ');
    out.push(`### ${rel}`, '', `version ${old ? `${old.v} → ` : ''}${entry.v} · reaches ${reach}`, '');
    if (!old) { if (before) out.push('New:', '', ...block('markdown', files.get(entry.sha256).toString('utf8'))); continue; }
    if (old.sha256 === entry.sha256) { out.push('The same text for other apps.', ''); continue; }
    const diff = run(repo, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', `${PUBLISHED}:texts/${old.sha256}.md`, `HEAD:${RESOURCES}/${rel}`]).stdout.toString('utf8');
    const lines = diff.split('\n').slice(diff.split('\n').findIndex((row) => row.startsWith('@@')));
    out.push(...block('diff', lines.join('\n')));
  }
  let text = `${out.join('\n')}\n`;
  if (Buffer.byteLength(text) > SUMMARY_MAX) text = `> [!CAUTION]\n> **This list is cut off: it is larger than GitHub shows.** Read the whole change by the compare link.\n\n${text.slice(0, SUMMARY_MAX / 4)}\n`;
  return { on: true, changed: changed.length > 0 || gone.length > 0, text };
}

// ── the environment, the release ────────────────────────────────────────────────────────────────────────────────────

/** Why the environment would hand out the key without a second person's word ([]: it waits for one). */
export function unprotected(environment, branches) {
  const reviewers = environment?.protection_rules?.find((rule) => rule.type === 'required_reviewers');
  const names = (branches?.branch_policies ?? []).map((policy) => `${policy.type ?? 'branch'}:${policy.name}`);
  return [
    ...(reviewers?.reviewers?.length ? [] : ['no required reviewer']),
    ...(reviewers?.prevent_self_review === true ? [] : ['whoever started the run may approve it (Prevent self-review is off)']),
    ...(environment?.can_admins_bypass === false ? [] : ['administrators may pass over the rules']),
    ...(environment?.deployment_branch_policy?.custom_branch_policies && names.length === 1 && names[0] === 'branch:main' ? [] : ['it is not limited to the branch main']),
  ];
}

/** The texts another manifest has newer than `here` (a release tag behind main would ship old ones). */
export function newer(here, there) {
  return ['texts', 'tasks'].flatMap((kind) => Object.entries(there[kind] ?? {}).filter(([rel, entry]) => entry.v > (here[kind]?.[rel]?.v ?? 0)).map(([rel]) => rel));
}

async function api(pathname) {
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${pathname}`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' } });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${pathname}`);
  return response.json();
}

async function main([command, ...rest]) {
  const option = (name) => { const at = rest.indexOf(`--${name}`); return at < 0 ? undefined : rest[at + 1]; };
  const out = () => { const dir = option('out'); if (!dir) throw new Error(`${command} needs --out <dir>`); return path.resolve(dir); };
  if (command === 'keygen') {
    const file = path.resolve(rest[0] ?? '');
    if (!rest[0] || !path.relative(REPO, file).startsWith('..') && !path.isAbsolute(path.relative(REPO, file))) throw new Error('keygen needs a file outside this repository');
    const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    writeFileSync(file, pem, { mode: 0o600, flag: 'wx' });
    console.log(`private key: ${file}\npublic key for src/runtime/texts/feed-keys.ts (id ${keyId(publicOf(pem))}):\n  '${publicOf(pem)}',`);
  } else if (command === 'show') {
    const shown = show({ web: process.env.GITHUB_REPOSITORY ? `https://github.com/${process.env.GITHUB_REPOSITORY}` : '' });
    console.log(shown.text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, shown.text);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `on=${shown.on}\nchanged=${shown.changed}\n`);
  } else if (command === 'protected') {
    const environment = await api(`/environments/${ENVIRONMENT}`);
    const problems = environment ? unprotected(environment, await api(`/environments/${ENVIRONMENT}/deployment-branch-policies`)) : ['it does not exist'];
    if (problems.length) throw new Error(`the environment ${ENVIRONMENT} does not guard the key: ${problems.join('; ')}. docs/TEXT-FEED.md has the steps.`);
    console.log(`${ENVIRONMENT} waits for a second person`);
  } else if (command === 'sign') {
    signInto(out(), { pem: process.env.TEXTS_FEED_KEY });
    console.log('signed');
  } else if (command === 'publish') {
    const done = publish(out());
    console.log(`published serial ${done.serial} as ${done.commit}`);
  } else if (command === 'current') {
    // Never --depth here: in a full clone it cuts the history off, for every worktree of it.
    git(REPO, ['fetch', '--quiet', '--no-tags', 'origin', 'refs/heads/main']);
    const behind = newer(JSON.parse(readFileSync(path.join(REPO, ...RESOURCES.split('/'), 'texts.json'), 'utf8')), JSON.parse(git(REPO, ['show', `FETCH_HEAD:${RESOURCES}/texts.json`]).toString('utf8')));
    if (behind.length) throw new Error(`main has newer AI texts than this build: ${behind.join(', ')}. Tag a commit that holds them.`);
    console.log('the AI texts are those of main');
  } else throw new Error('texts-feed.mjs keygen <file> | show | protected | sign --out <dir> | publish --out <dir> | current');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
}
