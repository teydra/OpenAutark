// scripts/codex-watch.mjs: the list read from the real source, one issue per unlisted release, red on every failure
// (fake npm and GitHub, no network), and the rights its workflow gives each job.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isRelease, issueBody, issueTitle, verifiedList, watch } from '../../../scripts/codex-watch.mjs';
import { verifiedCli } from '../../../src/runtime/engines/managed-path.ts';

const real = readFileSync(new URL('../../../src/runtime/engines/managed-path.ts', import.meta.url), 'utf8');
const source = `// head
const CODEX_VERIFIED: readonly string[] = [
  '0.171.0', // npm's latest; "quoted" and ] in a comment
  /* '9.9.9', */ "0.172.0",
];
`;
const TOKEN = 'ghs_fixture-token-never-printed';

interface Issue { number: number; title: string; body: string; state: string; labels: { name: string }[]; pull_request?: object; user?: { login: string }; author_association?: string }
interface Call { method: string; url: string; authorization?: string; data?: any }
type Answer = Response | Error | undefined;

/** npm and the GitHub routes in memory, the label missing at first; `fail` replaces an answer. */
function world(latest: unknown, issues: Issue[] = [], fail: (call: Call) => Answer = () => undefined) {
  const calls: Call[] = [];
  const lines: string[] = [];
  let label = false;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call: Call = { method: init.method ?? 'GET', url: String(input), authorization: headers.authorization, data: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const failed = fail(call);
    if (failed instanceof Error) throw failed;
    if (failed) return failed;
    const url = new URL(call.url);
    if (url.host === 'registry.npmjs.org') return json({ latest, alpha: '9.0.0-alpha.1' });
    if (url.pathname.endsWith('/labels/codex-watch')) return json({}, label ? 200 : 404);
    const relabel = /\/issues\/(\d+)\/labels$/.exec(url.pathname);
    if (relabel) {
      issues.find((issue) => issue.number === Number(relabel[1]))!.labels.push(...call.data.labels.map((name: string) => ({ name })));
      return json([]);
    }
    if (url.pathname.endsWith('/labels')) { label = true; return json({}, 201); }
    if (call.method === 'GET') {
      const page = Number(url.searchParams.get('page'));
      return json(issues.slice((page - 1) * 100, page * 100));
    }
    const issue = { number: issues.length + 1, state: 'open', ...call.data, labels: call.data.labels.map((name: string) => ({ name })) } as Issue;
    issues.push(issue);
    return json(issue, 201);
  }) as typeof fetch;
  const run = (more: { dryRun?: boolean; source?: string; token?: string } = {}) =>
    watch({ source, repository: 'o/r', token: TOKEN, fetcher, log: (line) => lines.push(line), ...more });
  const writes = () => calls.filter((call) => call.method !== 'GET');
  const created = () => writes().filter((call) => call.url.endsWith('/issues'));
  return { run, calls, lines, issues, writes, created };
}

const issueFor = (version: string, state: string, number = 7): Issue =>
  ({ number, state, title: issueTitle(version), body: issueBody(version, ['0.172.0']), labels: [{ name: 'codex-watch' }] });

test('the list is read from the real source and agrees with verifiedCli', () => {
  const list = verifiedList(real);
  assert.ok(list.length > 0);
  for (const version of list) assert.ok(verifiedCli('codex', version), version);
  assert.equal(verifiedCli('codex', '999.0.0'), false);
  // No entry is missed: as many as the declaration has entry lines.
  const declaration = /^const CODEX_VERIFIED[\s\S]*?^\];/m.exec(real.replaceAll('\r\n', '\n'))![0];
  assert.equal(list.length, declaration.match(/^\s*'[^']+',/gm)!.length);
});

test('comments are no entries; anything but version strings is unreadable', () => {
  assert.deepEqual(verifiedList(source), ['0.171.0', '0.172.0']);
  assert.deepEqual(verifiedList("const CODEX_VERIFIED = ['1.0.0'];\r\n"), ['1.0.0']);
  for (const bad of [
    '', "const OTHER = ['1.0.0'];", 'const CODEX_VERIFIED = [];', 'const CODEX_VERIFIED = [...OLD];',
    "const CODEX_VERIFIED = ['1.0.0', NEXT];", "const CODEX_VERIFIED = ['1.0.0' '1.0.1'];", "const CODEX_VERIFIED = [,'1.0.0'];",
    "const CODEX_VERIFIED = ['1.0.0'", "const CODEX_VERIFIED = ['^1.0.0'];", 'const CODEX_VERIFIED = [`1.0.0`];',
    "const CODEX_VERIFIED = ['1.0.0'].concat(MORE);", "const CODEX_VERIFIED = ['1.0.0'];\nconst CODEX_VERIFIED = ['2.0.0'];",
  ]) assert.throws(() => verifiedList(bad), /CODEX_VERIFIED/, bad);
});

test('release versions: pre-releases are, platform packages, ranges and injected text are not', () => {
  for (const good of ['0.172.0', '0.171.0-alpha.13', '0.167.0-alpha.3.2', '1.0.0-beta', '1.0.0-alpha.01']) assert.ok(isRelease(good), good);
  for (const bad of ['0.172.0-win32-x64', '0.171.0-alpha.13-linux-arm64', '0.172.0-darwin-x64', 'v0.172.0', '0.172', '^0.172.0', ' 0.172.0',
    '0.172.0\n::error::x', '0.172.0$(id)', '0.172.0`id`', '0.172.0-a b', `1.0.0-${'a'.repeat(80)}`, '', 172, null, undefined]) {
    assert.ok(!isRelease(bad), String(bad));
  }
});

test('a verified latest opens nothing', async () => {
  const w = world('0.172.0');
  assert.deepEqual(await w.run(), { version: '0.172.0', listed: true, action: 'none' });
  assert.equal(w.writes().length, 0);
});

test('a new release opens one labelled issue, and the next day none', async () => {
  const w = world('0.173.0');
  assert.deepEqual(await w.run(), { version: '0.173.0', listed: false, action: 'opened', number: 1 });
  assert.equal(w.created().length, 1);
  const { title, body, labels } = w.created()[0].data;
  assert.deepEqual(labels, ['codex-watch']);
  assert.equal(title, 'Codex 0.173.0: live check before CODEX_VERIFIED');
  for (const part of ['`0.173.0`', '`0.171.0`, `0.172.0`', 'only after a green live check', 'after a restart', 'masked', 'same rollout', '0.173.0-win32-x64']) {
    assert.ok(body.includes(part), part);
  }
  assert.equal((await w.run()).action, 'exists');
  assert.equal(w.created().length, 1);
});

test('an open or closed issue covers its version, also on a later page and with an edited title', async () => {
  for (const state of ['open', 'closed']) {
    const w = world('0.173.0', [{ ...issueFor('0.173.0', state), title: 'renamed by hand' }]);
    assert.deepEqual(await w.run(), { version: '0.173.0', listed: false, action: 'exists', number: 7 });
    assert.equal(w.writes().length, 0);
    assert.match(w.calls.find((call) => call.url.includes('/issues?'))!.url, /\/issues\?state=all&/); // no label filter
  }
  const older = Array.from({ length: 100 }, (_, i) => issueFor(`0.1.${i}`, 'closed', i + 1));
  const w = world('0.173.0', [...older, issueFor('0.173.0', 'closed', 101)]);
  assert.equal((await w.run()).number, 101);
  assert.equal(w.writes().length, 0);
});

test('another version\'s issue or a pull request does not cover a new one', async () => {
  const w = world('0.173.0', [issueFor('0.173.0-alpha.1', 'open', 1), { ...issueFor('0.173.0', 'open', 2), pull_request: {} }]);
  assert.equal((await w.run()).action, 'opened');
  assert.equal(w.created().length, 1);
});

test('a pre-release or an older unlisted latest opens an issue too', async () => {
  for (const version of ['0.173.0-alpha.2', '0.170.0']) assert.equal((await world(version).run()).action, 'opened', version);
});

test('a dry run only reads, with or without a token', async () => {
  for (const token of [TOKEN, '']) {
    const w = world('0.173.0');
    assert.equal((await w.run({ dryRun: true, token })).action, 'would-open');
    assert.equal(w.writes().length, 0);
    assert.ok(w.lines.join('\n').includes(issueTitle('0.173.0')));
  }
});

test('npm failures end the run before anything is written', async () => {
  const npm = (answer: Answer) => (call: Call) => (call.url.includes('registry.npmjs.org') ? answer : undefined);
  for (const [answer, message] of [
    [new Response('no', { status: 503 }), /npm answered 503/],
    [new Response('<html>'), /npm answered with no JSON/],
    [new Response('{}'), /not a Codex release/],
    [new Response('null'), /not a Codex release/],
    [new TypeError('fetch failed'), /npm failed/],
  ] as const) {
    const w = world('0.173.0', [], npm(answer));
    await assert.rejects(w.run(), message);
    assert.equal(w.writes().length, 0);
  }
  for (const latest of ['0.173.0-win32-x64', '0.173.0\n::set-output', 17]) {
    const w = world(latest);
    await assert.rejects(w.run(), (error: Error) => /not a Codex release/.test(error.message) && !error.message.includes('\n'));
    assert.equal(w.writes().length, 0);
  }
});

test('an unreadable list ends the run before any request', async () => {
  const w = world('0.173.0');
  await assert.rejects(w.run({ source: 'const CODEX_VERIFIED = load();' }), /CODEX_VERIFIED/);
  assert.equal(w.calls.length, 0);
});

test('GitHub failures are red and never name the token', async () => {
  const on = (method: string, path: string, answer: () => Response) => (call: Call) =>
    (call.method === method && new URL(call.url).pathname.endsWith(path) ? answer() : undefined);
  const status = (code: number) => () => new Response(JSON.stringify({ message: 'no' }), { status: code });
  for (const [fail, message] of [
    [on('GET', '/issues', status(500)), /issue list answered 500/],
    [on('GET', '/issues', () => new Response('{}')), /not a list/],
    [on('GET', '/labels/codex-watch', status(500)), /label answered 500/],
    [on('POST', '/labels', status(403)), /label answered 403/],
    [on('POST', '/issues', status(403)), /creation answered 403/],
    [on('POST', '/issues', () => new Response('{}', { status: 201 })), /no issue number/],
    [on('POST', '/issues', () => new Response('{"number":9,"labels":[]}', { status: 201 })), /#9 was created without/],
  ] as const) {
    const w = world('0.173.0', [], fail);
    await assert.rejects(w.run(), (error: Error) => message.test(error.message) && !error.message.includes(TOKEN));
    assert.ok(!w.lines.join('\n').includes(TOKEN));
  }
  // A failing issue list is red even when today's version is verified.
  await assert.rejects(world('0.172.0', [], on('GET', '/issues', status(401))).run(), /401/);
});

test('a 422 on the label counts only when the label is there afterwards', async () => {
  const refused = world('0.173.0', [], (call) => (call.method === 'POST' && call.url.endsWith('/labels') ? new Response('{}', { status: 422 }) : undefined));
  await assert.rejects(refused.run(), /label answered 422/);
  assert.equal(refused.created().length, 0);
  // Someone else created it between the read and the write.
  let reads = 0;
  const raced = world('0.173.0', [], (call) => {
    if (call.url.endsWith('/labels/codex-watch')) return new Response('{}', { status: reads++ ? 200 : 404 });
    return call.method === 'POST' && call.url.endsWith('/labels') ? new Response('{}', { status: 422 }) : undefined;
  });
  assert.equal((await raced.run()).action, 'opened');
});

test('an issue created without its label is found again, relabelled, and never posted twice', async () => {
  const issues: Issue[] = [];
  const w = world('0.173.0', issues, (call) => {
    if (call.method !== 'POST' || !call.url.endsWith('/repos/o/r/issues')) return undefined;
    const made = { number: 1, state: 'open', title: call.data.title, body: call.data.body, labels: [], user: { login: 'github-actions[bot]' } };
    issues.push(made);
    return new Response(JSON.stringify(made), { status: 201 });
  });
  await assert.rejects(w.run(), /#1 was created without/);
  assert.equal((await w.run({ dryRun: true })).action, 'exists');
  assert.deepEqual(issues[0].labels, []);
  assert.equal((await w.run()).action, 'exists');
  assert.deepEqual(issues[0].labels, [{ name: 'codex-watch' }]);
  assert.equal(w.created().length, 1);
});

test('without the label only the workflow and the repository cover a version, never a stranger', async () => {
  const bare = { ...issueFor('0.173.0', 'closed'), labels: [] };
  for (const by of [{ user: { login: 'github-actions[bot]' } }, { author_association: 'OWNER' }, { author_association: 'COLLABORATOR' }]) {
    for (const found of [{ ...bare, ...by }, { ...bare, ...by, title: 'renamed by hand' }, { ...bare, ...by, body: '' }]) {
      assert.equal((await world('0.173.0', [{ ...found, labels: [] }]).run()).action, 'exists');
    }
  }
  const stranger = world('0.173.0', [{ ...bare, user: { login: 'someone' }, author_association: 'NONE' }]);
  assert.equal((await stranger.run()).action, 'opened');
  assert.equal(stranger.created().length, 1);
});

test('the token goes to GitHub only', async () => {
  const w = world('0.173.0');
  await w.run();
  for (const call of w.calls) {
    const host = new URL(call.url).host;
    assert.equal(call.authorization, host === 'api.github.com' ? `Bearer ${TOKEN}` : undefined, host);
    assert.ok(!call.url.includes(TOKEN) && !JSON.stringify(call.data ?? '').includes(TOKEN));
  }
  assert.ok(!w.lines.join('\n').includes(TOKEN));
});

test('the script exits red without a token', () => {
  const script = fileURLToPath(new URL('../../../scripts/codex-watch.mjs', import.meta.url));
  const done = spawnSync(process.execPath, [script], { env: { ...process.env, GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: '' }, encoding: 'utf8' });
  assert.equal(done.status, 1);
  assert.match(done.stderr, /codex-watch: GITHUB_TOKEN is missing/);
});

const workflow = new URL('../../../../../.github/workflows/codex-watch.yml', import.meta.url);
test('the workflow runs daily and by hand; only that job may write issues', { skip: !existsSync(workflow) && 'no workflow next to the app' }, () => {
  const text = readFileSync(workflow, 'utf8').replaceAll('\r\n', '\n');
  assert.match(text, /^ {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \*'\n {2}workflow_dispatch:/m);
  assert.doesNotMatch(text, /pull_request_target|secrets\.|: write-all/);
  assert.ok(text.includes('      - apps/desktop/src/runtime/engines/codex/release.ts\n'));
  assert.equal(text.match(/: write$/gm)?.length, 1);
  const [, watching, dry] = text.split(/^ {2}(?:watch|dry-run):$/m);
  // The write job: only the schedule or a dispatch, and only on main.
  assert.match(watching, /^ {4}if: \(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\) && github\.ref == 'refs\/heads\/main'$/m);
  assert.match(watching, /issues: write[\s\S]*run: node scripts\/codex-watch\.mjs\n/);
  assert.match(dry, /if: github\.event_name == 'pull_request'[\s\S]*issues: read[\s\S]*run: node scripts\/codex-watch\.mjs --dry-run\n/);
  for (const use of text.matchAll(/uses: (\S+)/g)) assert.match(use[1], /@[0-9a-f]{40}$/);
});
