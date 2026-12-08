import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadSkill } from '../../../src/runtime/skills/install-source.ts';
import { isPublicIPv4, publicFetchRedirect, publicFetchUrl, type PublicFetch } from '../../../src/runtime/http/public-fetch.ts';
import { zip } from '../files/office-fixture.ts';

const raw = 'https://downloads.example/SKILL.md';
const archive = 'https://downloads.example/sample.zip';
const github = 'https://github.com/x/y/tree/main/skills/sample';
const markdown = '---\nname: sample-skill\ndescription: Help with a sample task.\n---\nDo a sample task.';
const only = (url: string, content: string | Buffer): PublicFetch => async seen => {
  assert.equal(seen.href, url);
  return Buffer.from(content);
};

test('GitHub folder: pin a commit and fetch only allowed files, not a script or symlink', async () => {
  const sha = 'a'.repeat(40);
  const api = 'https://api.github.com/repos/x/y/';
  const content = 'https://raw.githubusercontent.com/x/y/' + sha + '/skills/sample/';
  const suffix = '?ref=' + sha;
  const source = new Map([
    [api + 'commits?sha=main&per_page=1', JSON.stringify([{ sha }])],
    [api + 'contents/skills/sample' + suffix, JSON.stringify([
      { name: 'SKILL.md', type: 'file', size: 125 },
      { name: 'run.sh', type: 'file', size: 7 },
      { name: 'link.md', type: 'symlink' },
      { name: 'notes', type: 'dir' },
    ])],
    [api + 'contents/skills/sample/notes' + suffix, JSON.stringify([{ name: 'how.md', type: 'file', size: 4 }])],
    [content + 'notes/how.md', 'Info'],
    [content + 'SKILL.md', markdown],
  ]);
  const fetched: string[] = [];
  const preview = await downloadSkill(publicFetchUrl(github), async url => {
    fetched.push(url.href);
    const data = source.get(url.href);
    assert.ok(data, 'only known mock files are read');
    return Buffer.from(data);
  });
  assert.equal(preview.name, 'sample-skill');
  assert.deepEqual(preview.documents, [{ file: 'notes/how.md', text: 'Info' }]);
  assert.deepEqual(preview.skipped, ['link.md', 'run.sh']);
  assert.deepEqual(fetched, [...source.keys()]);
});

test('ZIP slip, links, path aliases, expansion and count limits fail before install', async () => {
  const skill = { name: 'SKILL.md', data: markdown };
  for (const name of ['../outside.md', 'docs\\outside.md', '/outside.md', 'a:outside.md', 'docs/CON .md']) {
    await assert.rejects(downloadSkill(publicFetchUrl(archive), only(archive, zip([skill, { name, data: 'X' }]))), /unsafe file path/);
  }
  const link = zip([skill, { name: 'link.md', data: 'target' }]);
  const central = link.readUInt32LE(link.length - 6);
  link.writeUInt32LE((0o120777 << 16) >>> 0, central + 46 + skill.name.length + 38);
  await assert.rejects(downloadSkill(publicFetchUrl(archive), only(archive, link)), /links or special files/);
  const aliases = zip([skill, { name: 'Docs/a.md', data: 'A' }, { name: 'docs/b.md', data: 'B' }]);
  await assert.rejects(downloadSkill(publicFetchUrl(archive), only(archive, aliases)), /conflicting file paths/);
  const many = zip([skill, ...Array.from({ length: 32 }, (_, i) => ({ name: i + '.md', data: 'x' }))]);
  await assert.rejects(downloadSkill(publicFetchUrl(archive), only(archive, many)), /too many entries/);
  const bomb = zip([skill, { name: 'big.md', data: 'x'.repeat(70_000), claimSize: 1 }]);
  await assert.rejects(downloadSkill(publicFetchUrl(archive), only(archive, bomb)), /too large/);
  await assert.rejects(downloadSkill(publicFetchUrl(raw), only(raw, 'x'.repeat(70_000))), /size limit/);
});

test('library key check refuses secret-shaped text without echoing it', async () => {
  const fixture = 'ghp_' + 'X'.repeat(36);
  await assert.rejects(downloadSkill(publicFetchUrl(raw), only(raw, markdown + '\n' + fixture)), (error: Error) =>
    error.message.includes('possible secret') && !error.message.includes(fixture));
});

test('URL and pinned address must be public HTTPS; no literal IPs or attached credentials', () => {
  for (const url of ['http://downloads.example/SKILL.md', 'https://2130706433/SKILL.md',
    'https://user:pass@downloads.example/SKILL.md', 'https://downloads.example/SKILL.md?token=x',
    'https://downloads.example:80/SKILL.md', 'https://[::1]/SKILL.md']) assert.throws(() => publicFetchUrl(url));
  for (const address of ['127.0.0.1', '10.0.0.1', '100.100.100.200', '169.254.169.254', '192.168.1.1', '::ffff:127.0.0.1']) assert.equal(isPublicIPv4(address), false);
  assert.equal(isPublicIPv4('140.82.121.6'), true);
  assert.throws(() => publicFetchUrl('https://[::1]/SKILL.md'), /IPv4 only/);
});

test('GitHub API can redirect a renamed repo and retain the generated query, not jump to another site', () => {
  const from = new URL('https://api.github.com/repos/x/y/contents/skills/sample?ref=123');
  assert.equal(publicFetchRedirect(from, '/repositories/42/contents/skills/sample?ref=123').href,
    'https://api.github.com/repositories/42/contents/skills/sample?ref=123');
  assert.throws(() => publicFetchRedirect(from, 'https://downloads.example/SKILL.md?ref=123'));
  assert.throws(() => publicFetchRedirect(new URL(raw), '?token=123'));
});
