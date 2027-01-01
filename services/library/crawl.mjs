// The library's crawler (owner 04.12.2026: "Skills aus der ganzen Welt"): reads the open skills of GitHub into the public
// library's index. It runs in the daily Action (.github/workflows/library.yml) or by hand. Sources in this order, first
// seen wins a duplicate: sources.json (curated; a `list` entry is a README of links whose repositories join as
// curated-but-not-trusted), the GitHub topic `autark-skills` (the publisher tag), then the topics `agent-skills` and
// `claude-skills` (>= MIN_OPEN_STARS stars, the top 300 each).
// Within GitHub's limits: the run's GITHUB_TOKEN has 1,000 REST requests an hour. The crawler first gathers the sources,
// then reads the repositories checked longest ago first (state/repos.json `checked`; never checked first of all), and stops
// near the limit – the rest follows on the next day, so every repository gets its turn.
// Per repository one API call gives stars, licence and push time; an unchanged head only moves the stars (repoWrite);
// a changed one is cloned shallow, every folder with a SKILL.md (Agent Skills format) is read, and the index is told each
// skill (share – its folder, the commit it was read at, its hash and the names of its files; never its text) and the
// ones that vanished (`gone`). Taken: body <= 60,000 characters, text files beside it <= 30 files / 200,000 characters,
// <= 500 skills a repository, forks only when curated. Licence: shown, not a gate – the entry's `license` is the SPDX id
// when it is an open one (MIT, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD, Unlicense, CC0-1.0, CC-BY-4.0, MPL-2.0 – the skill's
// own `license`, else the repository's), else the skill's own words or the repository's id as found, else `none`. The
// open list is the app's OPEN_LICENSES (apps/desktop/src/shared/model/library.ts), imported – one list.
// Excluded: sources.json `excluded` names repositories whose author asked not to be listed – never crawled, their entries
// leave the index (like robots.txt for a search engine).
// Never: runs code of a crawled repository (it only reads files; a clone runs no hook, filter or script), follows a
// symlink, leaves a temp directory behind, writes to the index in --dry-run, or pushes anything (the Action commits).
// usage: node crawl.mjs --index <checkout of library-index> [--dry-run] [--only owner/repo] [--limit N] [--force]
// env: GITHUB_TOKEN (read-only API calls; nothing else – no key of ours)
// 04.12.2026: first version.
// 04.12.2026 (DESIGN-2, no server of ours): the Worker client and its admin key give way to
// indexStore(dir) of index-store.mjs with the same three calls on state/repos.json; each skill keeps its commit and the
// real names of its files (a licence text only when it lies in the skill's own folder); the hash rule moved to
// index-store.mjs textHash (unchanged: BOM dropped, whitespace runs one space – what the app checks); --daily skips a run
// when the last whole crawl is under 23 h old.
// 04.12.2026 (owner): an index like a search engine – every public skill, its licence shown, not a gate. The index keeps
// name, description, stars and a link to a pinned commit; the user's own app reads the text from GitHub. The `skip:
// 'licence'` path and its report lines are gone; the exclude list is new (sources.json is now {sources, excluded}).
// 04.12.2026 (owner asked about 100,000 skills): the Action runs once a day and crawls on every scheduled run, so --daily
// and its 23-hour mark are gone; repositories are read oldest-checked first (crawlOrder); a discovered ("open") repository
// with fewer than MIN_OPEN_STARS stars is not taken at all (it was >= 50).

import { execFile } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { OPEN_LICENSES } from '../../apps/desktop/src/shared/model/library.ts';
import { indexStore, textHash } from './index-store.mjs';

const run = promisify(execFile);

export const MAX_BODY = 60_000;
export const MAX_FILE = 60_000;
export const MAX_FILES = 30;
export const MAX_FILES_CHARS = 200_000;
export const MAX_SKILLS = 500;
const MAX_SKILL_MD = 1_000_000;
/** A discovered repository nobody starred is mostly a test or a copy: three stars say that someone found it useful. */
export const MIN_OPEN_STARS = 3;
const DISCOVER_PAGES = { tag: 10, open: 3 };
const SKIP_DIRS = new Set(['.git', '.github', 'node_modules']);
/** A skill below one of these is a project's test material, not meant for use; a security scanner keeps real malware there. */
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'testdata', 'test-data', 'fixtures', '__fixtures__', 'benchmarks']);
const REPO_NAME = /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[\w.-]+\/[\w.-]+$/;
const PLAIN_PATH = /^(?:[\w.-]+(?:\/[\w.-]+)*)?$/;
const ALIASES = new Map([
  ...OPEN_LICENSES.map((id) => [squash(id), id]),
  ['apachelicense20', 'Apache-2.0'], ['apache20', 'Apache-2.0'], ['apachelicenseversion20', 'Apache-2.0'], ['mitlicense', 'MIT'],
  ['bsd2', 'BSD-2-Clause'], ['bsd3', 'BSD-3-Clause'], ['cc0', 'CC0-1.0'], ['ccby4', 'CC-BY-4.0'], ['mpl2', 'MPL-2.0'],
]);
const LIST_SKIP_OWNERS = new Set(['topics', 'features', 'orgs', 'sponsors', 'marketplace', 'settings', 'apps', 'about', 'login', 'collections', 'trending', 'search', 'explore', 'pricing', 'enterprise', 'issues', 'pulls', 'notifications', 'new', 'codespaces', 'security', 'readme', 'site', 'customer-stories']);

function squash(value) { return String(value).toLowerCase().replace(/[^a-z0-9]/g, ''); }

/** The SPDX id of an allowed open licence for whatever a front matter or GitHub says; '' when it is not one of them. */
export function licenseId(value) {
  return typeof value === 'string' ? ALIASES.get(squash(value.trim())) ?? '' : '';
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading a checkout (files only)

/** Folders under `dir` that hold a SKILL.md (not entered further). Symlinks are never followed; dot folders only with `dots`. */
export function skillFolders(dir, { dots = false } = {}, out = [], depth = 0) {
  if (depth > 12) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || SKIP_DIRS.has(entry.name) || (!dots && entry.name.startsWith('.'))) continue;
    const full = path.join(dir, entry.name);
    if (isFile(path.join(full, 'SKILL.md'))) out.push(full);
    else skillFolders(full, { dots }, out, depth + 1);
  }
  return out;
}

function isFile(file) {
  try { return lstatSync(file).isFile(); } catch { return false; }
}

/** Front matter as top-level key → text: plain, quoted and block (`>`, `|`) values; nested maps are left out. */
export function frontMatter(source) {
  const text = source.replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { data: {}, body: text };
  const data = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const pair = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(lines[i]);
    if (!pair) continue;
    const key = pair[1];
    const value = pair[2].trim();
    const block = [];
    while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^\s/.test(lines[i + 1]))) block.push(lines[++i]);
    while (block.length && block[block.length - 1].trim() === '') block.pop();
    const rows = block.filter((line) => line.trim() !== '');
    if (/^[>|][+-]?\d*$/.test(value)) {
      const indent = Math.min(...rows.map((line) => /^\s*/.exec(line)[0].length), Infinity);
      const cut = block.map((line) => line.slice(Number.isFinite(indent) ? indent : 0));
      data[key] = (value[0] === '>' ? cut.reduce((acc, line) => (line.trim() === '' ? `${acc}\n` : acc && !acc.endsWith('\n') ? `${acc} ${line.trim()}` : `${acc}${line.trim()}`), '') : cut.join('\n')).trim();
    } else if (value === '') {
      data[key] = rows.length && !/^(-\s|[\w-]+:)/.test(rows[0].trim()) ? rows.map((line) => line.trim()).join(' ') : '';
    } else {
      const whole = [value, ...rows.map((line) => line.trim())].join(' ');
      data[key] = /^"[\s\S]*"$/.test(whole) ? whole.slice(1, -1).replace(/\\(["\\])/g, '$1') : /^'[\s\S]*'$/.test(whole) ? whole.slice(1, -1).replace(/''/g, "'") : whole;
    }
  }
  return { data, body: text.slice(match[0].length) };
}

const isText = (buffer) => {
  if (buffer.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buffer); return true; } catch { return false; }
};

/** The folder's other text files {relative path: text}: smallest first until the limits; `lead` files (the folder's own
 *  licence text, under its real name) come first. Binaries, dot files, symlinks, licence files (they travel as `lead`) and
 *  files over `maxFile` are left out. */
export function readFiles(folder, { lead = {}, maxFile = MAX_FILE, maxFiles = MAX_FILES, maxChars = MAX_FILES_CHARS } = {}) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 8) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full, depth + 1); continue; }
      if (!entry.isFile()) continue;
      const relative = path.relative(folder, full).replace(/\\/g, '/');
      if (/^skill\.md$/i.test(relative) || /^licen[cs]e/i.test(entry.name) || lstatSync(full).size > maxFile || !PLAIN_PATH.test(relative)) continue;
      const buffer = readFileSync(full);
      if (isText(buffer)) found.push([relative, buffer.toString('utf8')]);
    }
  };
  walk(folder, 0);
  const files = { ...lead };
  let size = Object.values(lead).reduce((sum, text) => sum + text.length, 0);
  for (const [relative, text] of found.sort((a, b) => a[1].length - b[1].length)) {
    if (Object.keys(files).length >= maxFiles || size + text.length > maxChars) break;
    files[relative] = text;
    size += text.length;
  }
  return files;
}

/** The SPDX id an open licence text announces itself as, '' when it is none of the allowed ones (a proprietary text stays ''). */
export function detectLicense(text) {
  const t = text.replace(/\s+/g, ' ');
  if (/Apache License,? Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/Mozilla Public License,? (?:Version|v\.?) 2\.0/i.test(t)) return 'MPL-2.0';
  if (/free and unencumbered software released into the public domain/i.test(t)) return 'Unlicense';
  if (/CC0 1\.0 Universal/i.test(t)) return 'CC0-1.0';
  if (/Permission is hereby granted, free of charge, to any person obtaining a copy/i.test(t)) return 'MIT';
  if (/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee/i.test(t)) return /ISC|Internet Systems Consortium/i.test(t) ? 'ISC' : '0BSD';
  return '';
}

/** The licence text of a skill – its own folder's, else the repository's – and its file name when it lies in the skill's
 *  folder ('' for the repository's: an Autark reads the files of an entry from the entry's folder). */
function licenseFile(folder, root) {
  for (const base of [folder, root]) {
    for (const name of ['LICENSE.txt', 'LICENSE', 'LICENSE.md']) {
      const file = path.join(base, name);
      if (isFile(file) && lstatSync(file).size <= MAX_FILE) {
        const buffer = readFileSync(file);
        if (isText(buffer)) return { text: buffer.toString('utf8'), name: base === folder ? name : '' };
      }
    }
  }
  return { text: '', name: '' };
}

/** One skill folder → {skill} to send, or {skip: reason}. Reasons: invalid, size, symlink. */
export function takeSkill(root, folder, info) {
  const file = path.join(folder, 'SKILL.md');
  const stat = lstatSync(file);
  if (!stat.isFile()) return { skip: 'symlink' };
  if (stat.size > MAX_SKILL_MD) return { skip: 'size' };
  const source = readFileSync(file, 'utf8');
  const { data, body } = frontMatter(source);
  const relative = path.relative(root, folder).replace(/\\/g, '/');
  if (!PLAIN_PATH.test(relative)) return { skip: 'invalid' };
  const name = (data.name || path.basename(folder)).trim();
  const description = (data.description ?? '').slice(0, 1024).trim();
  if (name.replace(/[^A-Za-z0-9]/g, '').length < 2 || description.length < 10 || body.trim().length < 20) return { skip: 'invalid' };
  if (body.trim().length > MAX_BODY) return { skip: 'size' };
  const own = typeof data.license === 'string' ? data.license.trim() : '';
  const licence = licenseFile(folder, root);
  const text = licence.text;
  // "Complete terms in LICENSE.txt" (or no word at all and no licence on the repository): the skill's own licence file decides.
  const ownText = isFile(path.join(folder, 'LICENSE.txt')) || isFile(path.join(folder, 'LICENSE')) || isFile(path.join(folder, 'LICENSE.md')) ? text : '';
  const open = (own ? licenseId(own) || (/licen[cs]e/i.test(own) ? detectLicense(ownText) : '') : licenseId(info.license) || detectLicense(ownText));
  const license = open || (own || info.license || 'none').slice(0, 80);
  return {
    skill: {
      kind: data.kind === 'note' ? 'note' : 'skill', name, description, body: body.trim(), license, path: relative,
      files: readFiles(folder, { lead: licence.name ? { [licence.name]: text } : {} }), hash: textHash(source),
    },
  };
}

/** What the index is told of one skill: the texts go along only for its flags; it keeps the names, the commit and the hash.
 *  `was` (sources.json) names the repository's earlier names, whose entries it takes over with their ids. */
function sharePayload(skill, info, source, commit) {
  return {
    kind: skill.kind, name: skill.name, description: skill.description, body: skill.body, files: skill.files, license: skill.license,
    author: info.name.split('/')[0], repo: info.name, path: skill.path, hash: skill.hash, commit, tier: source.tier, was: source.was ?? [],
  };
}

/** True when a folder above the skill is a test folder. The skill's own folder may be called `test`, and a source `path` that
 *  leads into a test folder was chosen on purpose: only what lies below it counts. */
export function inTests(relative, paths) {
  const below = (base) => (base === '' ? relative : relative === base ? '' : relative.startsWith(`${base}/`) ? relative.slice(base.length + 1) : null);
  const rests = (paths?.length ? paths : ['']).map(below).filter((rest) => rest !== null);
  return rests.length > 0 && rests.every((rest) => rest.split('/').slice(0, -1).some((name) => TEST_DIRS.has(name.toLowerCase())));
}

const within = (relative, paths) => !paths?.length || paths.some((base) => base === '' || relative === base || relative.startsWith(`${base}/`));

// ---------------------------------------------------------------------------------------------------------------------
// The report

export function newReport() {
  return {
    repos: { seen: 0, changed: 0, unchanged: 0, archived: 0, gone: 0, missing: 0 },
    skills: { taken: 0, updated: 0, unchanged: 0, gone: 0 },
    skipped: { size: 0, invalid: 0, fork: 0, duplicate: 0, cap: 0, refused: 0, symlink: 0, excluded: 0, test: 0 },
    unresolved: [], stopped: '',
  };
}

/** sources.json `{sources, excluded}` → {sources, excluded: Set of lower-case owner/name}. */
export function readSources(raw) {
  const sources = raw.sources ?? [];
  const excluded = new Set((raw.excluded ?? []).map((item) => String(item.repo).toLowerCase()));
  return { sources, excluded };
}

export function formatReport(report, dry) {
  const word = dry ? 'would be' : 'were';
  return [
    `${dry ? 'DRY RUN – nothing was written. ' : ''}Crawl report`,
    `repos: ${report.repos.seen} seen, ${report.repos.changed} read, ${report.repos.unchanged} unchanged, ${report.repos.archived} archived (kept), ${report.repos.gone} gone, ${report.repos.missing} not found`,
    `skills ${word}: ${report.skills.taken} taken, ${report.skills.updated} updated, ${report.skills.unchanged} unchanged, ${report.skills.gone} gone`,
    `skipped: ${Object.entries(report.skipped).map(([reason, n]) => `${reason} ${n}`).join(', ')}`,
    report.unresolved.length ? `NOT FOUND on GitHub (curated): ${report.unresolved.join(', ')}` : '',
    report.stopped ? `stopped early: ${report.stopped}` : '',
  ].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// One repository

/**
 * Brings one repository up to date. `ctx`: {lib, report, dry, force, seen, fetchTree, headOf, log} – `lib` is the index
 * store (repoRead, repoWrite, share); `source`: {tier, paths?, was?}; `info`: {name, stars, license, pushed, fork, archived}.
 * Returns nothing; the report and the store carry the result.
 */
export async function crawlRepo(ctx, source, info) {
  const { lib, report, dry, force, seen, log } = ctx;
  const tier = source.tier;
  report.repos.seen += 1;
  const known = dry ? { head: '', pushed: 0, entries: [] } : await lib.repoRead(info.name);
  const record = { name: info.name, stars: info.stars, license: info.license, pushed: info.pushed, tier, state: info.archived ? 'archived' : 'ok' };
  const send = async (extra) => {
    if (dry) log(`would write repo ${JSON.stringify({ ...record, ...extra, gone: extra.gone?.length })}`);
    else await lib.repoWrite({ ...record, ...extra });
  };

  // Listed before the crawler left test folders out: read once more, also without a change, so that they leave the index.
  const again = force || known.entries.some((entry) => inTests(entry.path, source.paths));
  if (info.archived && known.head && !again) {
    report.repos.archived += 1;
    await send({ head: known.head });
    return;
  }
  const skipFork = info.fork && tier !== 'curated';
  if (skipFork) report.skipped.fork += 1;
  if (!skipFork && known.head && !again) {
    const same = info.pushed && info.pushed === known.pushed ? known.head : await ctx.headOf(info);
    if (same && same === known.head) {
      report.repos.unchanged += 1;
      await send({ head: known.head });
      return;
    }
  }

  report.repos.changed += 1;
  const tree = skipFork ? null : await ctx.fetchTree(info);
  try {
    const taken = [];
    if (tree) {
      const roots = source.paths?.length ? source.paths : [''];
      const folders = new Set();
      for (const base of roots) {
        const start = path.join(tree.dir, base);
        if (!existsSync(start) || !lstatSync(start).isDirectory()) continue;
        if (isFile(path.join(start, 'SKILL.md'))) folders.add(start);
        for (const folder of skillFolders(start, { dots: true })) folders.add(folder);
      }
      for (const folder of [...folders].sort()) {
        if (inTests(path.relative(tree.dir, folder).split(path.sep).join('/'), source.paths)) { report.skipped.test += 1; continue; }
        const got = takeSkill(tree.dir, folder, info);
        if (got.skip) {
          report.skipped[got.skip] += 1;
          continue;
        }
        if (taken.length >= MAX_SKILLS) { report.skipped.cap += 1; continue; }
        if (seen.has(got.skill.hash)) { report.skipped.duplicate += 1; continue; }
        seen.set(got.skill.hash, `${info.name}/${got.skill.path}`);
        taken.push(got.skill);
      }
    }
    const present = new Set();
    for (const skill of taken) {
      if (dry) {
        log(`would share ${info.name}/${skill.path || '.'} → ${skill.name} (${skill.license}, ${Object.keys(skill.files).length} files)`);
        present.add(skill.path);
        report.skills.taken += 1;
        continue;
      }
      const answer = await lib.share(sharePayload(skill, info, source, tree.head));
      if (answer.refused) { report.skipped.refused += 1; log(`refused ${info.name}/${skill.path}: ${answer.refused}`); continue; }
      if (answer.skipped === 'duplicate') { report.skipped.duplicate += 1; continue; }
      present.add(skill.path);
      report.skills[answer.created ? 'taken' : answer.unchanged ? 'unchanged' : 'updated'] += 1;
    }
    const gone = known.entries.filter((entry) => within(entry.path, source.paths) && !present.has(entry.path)).map((entry) => entry.id);
    report.skills.gone += gone.length;
    await send({ head: tree?.head ?? '', gone });
    if (!dry) log(`${info.name}: ${taken.length} skills read, ${gone.length} gone`);
  } finally {
    tree?.cleanup();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// GitHub

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class RateLimited extends Error {}

export function githubClient(token, fetchImpl = fetch) {
  const client = {
    coreLeft: null,
    async get(route, accept = 'application/vnd.github+json') {
      for (let attempt = 0; ; attempt++) {
        const response = await fetchImpl(`https://api.github.com${route}`, {
          headers: { accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'openautark-library-crawler', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        });
        if (response.headers.get('x-ratelimit-resource') === 'core') client.coreLeft = Number(response.headers.get('x-ratelimit-remaining'));
        if (response.status === 403 || response.status === 429) {
          const wait = Number(response.headers.get('retry-after') ?? 0);
          if (attempt === 0 && wait > 0 && wait <= 90) { await sleep(wait * 1000); continue; }
          throw new RateLimited(`GitHub: rate limit (${route.split('?')[0]})`);
        }
        return response;
      }
    },
    async repoInfo(name) {
      const response = await client.get(`/repos/${name}`);
      if (response.status === 404 || response.status === 451) return null;
      if (!response.ok) throw new Error(`GitHub ${response.status} for ${name}`);
      return mapRepo(await response.json());
    },
    async search(query, pages) {
      const out = [];
      for (let page = 1; page <= pages; page++) {
        const response = await client.get(`/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=100&page=${page}`);
        if (!response.ok) throw new Error(`GitHub search ${response.status}`);
        const items = (await response.json()).items ?? [];
        out.push(...items.map(mapRepo));
        if (items.length < 100) break;
        await sleep(2200); // the search API allows 30 a minute
      }
      return out;
    },
    async readme(name) {
      const response = await client.get(`/repos/${name}/readme`, 'application/vnd.github.raw+json');
      return response.ok ? response.text() : '';
    },
  };
  return client;
}

const mapRepo = (item) => ({
  name: item.full_name, stars: item.stargazers_count ?? 0, license: item.license?.spdx_id && item.license.spdx_id !== 'NOASSERTION' ? item.license.spdx_id : '',
  pushed: Date.parse(item.pushed_at) || 0, fork: Boolean(item.fork), archived: Boolean(item.archived),
});

// ---------------------------------------------------------------------------------------------------------------------
// Sources

/** The repositories a README links (github.com/<owner>/<repo>[/tree/<branch>/<folder>]), as sources: a repo linked whole is
 *  read whole; one linked only by folders is read at those folders. */
export function readmeLinks(markdown, skipRepo = '') {
  const found = new Map();
  const pattern = /https?:\/\/github\.com\/([A-Za-z0-9][\w-]*)\/([\w.-]+?)(?:\.git)?(?=[\/)\]>"'\s#?]|$)(?:\/(?:tree|blob)\/[^\/\s)\]>"'#]+\/([^\s)\]>"'#]*))?/g;
  for (const [, owner, repo, rest] of markdown.matchAll(pattern)) {
    const name = `${owner}/${repo.replace(/\.+$/, '')}`;
    if (LIST_SKIP_OWNERS.has(owner.toLowerCase()) || !REPO_NAME.test(name) || name.toLowerCase() === skipRepo.toLowerCase()) continue;
    let folder = '';
    try { folder = decodeURIComponent(rest ?? '').replace(/\/+$/, ''); } catch { folder = ''; }
    if (/(^|\/)SKILL\.md$/i.test(folder)) folder = folder.replace(/\/?SKILL\.md$/i, '');
    if (folder && !PLAIN_PATH.test(folder)) continue;
    const entry = found.get(name.toLowerCase()) ?? { repo: name, paths: new Set(), whole: false };
    if (folder) entry.paths.add(folder); else entry.whole = true;
    found.set(name.toLowerCase(), entry);
  }
  return [...found.values()].map((entry) => ({ repo: entry.repo, tier: 'list', ...(entry.whole || !entry.paths.size ? {} : { paths: [...entry.paths] }) }));
}

/** The sources in order: curated file (list entries expanded), the publisher tag, the open topics. Yields {source, info?}. */
export async function* sources(github, curated, { skipDiscovery = false } = {}) {
  for (const entry of curated) {
    if (entry.tier === 'list') {
      for (const linked of readmeLinks(await github.readme(entry.repo), entry.repo)) yield { source: linked };
    } else {
      yield { source: { tier: entry.tier, repo: entry.repo, ...(entry.path ? { paths: [entry.path.replace(/^\/+|\/+$/g, '')] } : {}), ...(entry.was ? { was: entry.was } : {}) } };
    }
  }
  if (skipDiscovery) return;
  for (const item of await github.search('topic:autark-skills fork:false', DISCOVER_PAGES.tag)) yield { source: { tier: 'tag', repo: item.name }, info: item };
  for (const topic of ['agent-skills', 'claude-skills']) {
    const found = await github.search(`topic:${topic} stars:>=${MIN_OPEN_STARS} fork:false`, DISCOVER_PAGES.open);
    for (const item of found.filter((repo) => repo.stars >= MIN_OPEN_STARS).slice(0, 300)) yield { source: { tier: 'open', repo: item.name }, info: item };
  }
}

/** The order of one crawl: each repository once (its first source wins, with its tier), the one checked longest ago first
 *  – `checkedOf(name)` in ms, 0 = never –, ties in source order. */
export function crawlOrder(items, checkedOf) {
  const name = (item) => item.info?.name ?? item.source.repo;
  const first = new Map();
  for (const item of items) if (!first.has(name(item).toLowerCase())) first.set(name(item).toLowerCase(), item);
  return [...first.values()].sort((a, b) => checkedOf(name(a)) - checkedOf(name(b))); // sort is stable: ties keep source order
}

// ---------------------------------------------------------------------------------------------------------------------
// Git (read only)

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' };
const temps = new Set();
process.on('exit', () => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

export async function headOf(info) {
  try {
    const { stdout } = await run('git', ['ls-remote', '--', `https://github.com/${info.name}.git`, 'HEAD'], { env: GIT_ENV, timeout: 60_000 });
    return /^([0-9a-f]{40,64})\s/.exec(stdout)?.[1] ?? '';
  } catch { return ''; }
}

/** A shallow clone in a fresh temp directory: {dir, head, cleanup}. Symlinks are written as plain files, no hook runs. */
export async function fetchTree(info) {
  if (!REPO_NAME.test(info.name)) throw new Error(`not a repository name: ${info.name}`);
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-crawl-'));
  temps.add(dir);
  const cleanup = () => { temps.delete(dir); rmSync(dir, { recursive: true, force: true }); };
  try {
    await run('git', ['-c', 'core.symlinks=false', 'clone', '--depth', '1', '--single-branch', '--no-tags', '--quiet', '--', `https://github.com/${info.name}.git`, dir], { env: GIT_ENV, timeout: 300_000, maxBuffer: 10_000_000 });
    const { stdout } = await run('git', ['-C', dir, 'rev-parse', 'HEAD'], { env: GIT_ENV });
    return { dir, head: stdout.trim(), cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------------

export async function main(argv, env) {
  const flag = (name) => argv.includes(name);
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const dry = flag('--dry-run');
  const only = value('--only');
  const limit = value('--limit') ? Number(value('--limit')) : Infinity;
  const index = value('--index');
  if (only && !REPO_NAME.test(only)) throw new Error('--only takes owner/repo');
  if (!dry && !index) throw new Error('--index <checkout of library-index> is missing (or use --dry-run).');
  const store = dry ? null : indexStore(path.resolve(index));
  const { sources: curated, excluded } = readSources(JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8')));
  const github = githubClient(env.GITHUB_TOKEN);
  const report = newReport();
  const ctx = { lib: store, report, dry, force: flag('--force'), seen: new Map(), fetchTree, headOf, log: (line) => console.log(line) };
  // --checkout <dir> (with --only): read a folder already on disk instead of cloning – for a machine that cannot run git.
  const checkout = value('--checkout');
  if (checkout) {
    if (!only) throw new Error('--checkout needs --only');
    ctx.fetchTree = async () => ({ dir: path.resolve(checkout), head: 'local', cleanup() {} });
  }
  const done = new Set();
  let processed = 0;
  try {
    let list;
    if (only) {
      const entry = curated.find((item) => item.repo.toLowerCase() === only.toLowerCase());
      list = [{ source: entry && entry.tier !== 'list' ? { tier: entry.tier, repo: entry.repo, ...(entry.path ? { paths: [entry.path] } : {}), ...(entry.was ? { was: entry.was } : {}) } : { tier: 'open', repo: only } }];
    } else {
      const found = [];
      for await (const item of sources(github, curated)) found.push(item);
      const checked = store?.checkedTimes() ?? new Map();
      list = crawlOrder(found, (name) => checked.get(name.toLowerCase()) ?? 0);
    }
    for (const { source, info: found } of list) {
      if (processed >= limit) break;
      if (github.coreLeft !== null && github.coreLeft < 25) { report.stopped = 'the GitHub rate limit is nearly used up; the rest follows tomorrow'; break; }
      if (excluded.has((found?.name ?? source.repo).toLowerCase())) {
        // an author asked not to be listed: never read, its entries leave the index
        report.skipped.excluded += 1;
        const name = found?.name ?? source.repo;
        if (!dry && (await ctx.lib.repoRead(name)).head) await ctx.lib.repoWrite({ name, tier: source.tier, state: 'gone' });
        continue;
      }
      const info = found ?? (await github.repoInfo(source.repo));
      if (!info) {
        report.repos.missing += 1;
        if (source.tier === 'curated') report.unresolved.push(source.repo);
        // a repository that vanished hides its entries
        if (!dry && (await ctx.lib.repoRead(source.repo)).head) { await ctx.lib.repoWrite({ name: source.repo, tier: source.tier, state: 'gone' }); report.repos.gone += 1; }
        continue;
      }
      if (done.has(info.name.toLowerCase())) continue;
      done.add(info.name.toLowerCase());
      processed += 1;
      await crawlRepo(ctx, source, info);
    }
  } catch (error) {
    if (error instanceof RateLimited) report.stopped = error.message;
    else { console.log(formatReport(report, dry)); throw error; }
  } finally {
    store?.save(); // what was read stays, also after a crash
  }
  console.log(formatReport(report, dry));
  return report.unresolved.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).then((code) => { process.exitCode = code; }, (error) => { console.error(error.message); process.exitCode = 1; });
}
