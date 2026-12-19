// A beta (vX.Y.Z-beta.N) goes through the same release gates as an official version, and only as a GitHub prerelease: that
// mark alone keeps it from everyone without the switch. The draft guard runs here with a stand-in gh; the rest is text.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_TAG } from '../../../scripts/require-main-ancestor.mjs';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const read = (file: string): string => readFileSync(path.join(repo, file), 'utf8');

test('a release tag is an official version or a numbered beta, nothing else', () => {
  for (const tag of ['v0.3.70', 'v0.3.70-beta.1', 'v10.0.2-beta.12']) assert.match(tag, RELEASE_TAG);
  for (const tag of ['v0.3.70-beta', 'v0.3.70-beta.', 'v0.3.70-beta.1.2', 'v0.3.70-rc.1', 'v0.3.70-local.1', '0.3.70-beta.1', 'v0.3.70-beta.1 ']) assert.doesNotMatch(tag, RELEASE_TAG);
});

test('Windows, Linux and Android take the same tags; Apple takes official versions only', () => {
  for (const file of ['.github/release-ci/check-desktop-draft.sh', '.github/workflows/desktop-hotfix-source.yml', '.github/workflows/windows-release-unpacked.yml', '.github/workflows/android-release.yml']) {
    assert.ok(read(file).includes(RELEASE_TAG.source), file);
  }
  for (const file of ['.github/release-ci/mac-signed-feed.sh', '.github/release-ci/mac-release-preflight.sh', '.github/workflows/mac-notarize.yml']) {
    assert.doesNotMatch(read(file), /beta/, file);
  }
});

test('the Windows and Android workflows refuse a draft whose prerelease mark does not fit its tag', () => {
  assert.match(read('.github/workflows/desktop-hotfix-source.yml'), /if \(\$draft\.isPrerelease -ne \(\$env:RELEASE_TAG -clike '\*-beta\.\*'\)\) \{ throw/);
  assert.match(read('.github/workflows/android-release.yml'), /if \(\$releases\[0\]\.prerelease -ne \(\$tag -clike '\*-beta\.\*'\)\) \{ throw/);
});

test('the Android number is compared with every beta out since the official version, not with that one alone', () => {
  const text = read('.github/workflows/android-release.yml');
  const loop = text.indexOf('foreach ($from in @($latest) + @($before');
  assert.ok(loop > 0 && text.indexOf('if ($code -le [int]$published.versionCode)') > loop);
});

test('the draft guard accepts a beta only as a prerelease and an official version only without that mark', { skip: process.platform === 'win32' }, () => {
  const bin = mkdtempSync(path.join(tmpdir(), 'beta-draft-'));
  try {
    const tool = (name: string, body: string): void => { writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`); chmodSync(path.join(bin, name), 0o755); };
    tool('git', 'if [[ "$1" == rev-parse ]]; then echo abc; else printf \'abc\\t%s\\n\' "$4"; fi');
    tool('gh', 'case "$*" in *"select(.isDraft and .isPrerelease == $MARKED) | .id"*) echo RE_1 ;; "api --paginate "*) printf "%b" "$PUBLISHED" ;; esac'); // gh prints nothing when the filter finds nothing
    const guard = (tag: string, marked: boolean, published = 'v0.3.69\\nlibrary-catalog\\n') => spawnSync('bash', [path.join(repo, '.github/release-ci/check-desktop-draft.sh')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, MARKED: String(marked), PUBLISHED: published, RELEASE_TAG: tag, GITHUB_REF: `refs/tags/${tag}`, GITHUB_SHA: 'abc', GITHUB_REPOSITORY: 'o/r', EXPECTED_DRAFT_ID: '' },
    });
    for (const [tag, beta] of [['v0.3.70', false], ['v0.3.70-beta.1', true]] as const) {
      const ok = guard(tag, beta);
      assert.equal(ok.stdout, 'RE_1\n', `${tag}: ${ok.stderr}`);
      const wrong = guard(tag, !beta);
      assert.notEqual(wrong.status, 0, tag);
      assert.match(wrong.stderr, new RegExp(`marked as a prerelease: ${beta}`));
    }
    assert.notEqual(guard('v0.3.70-rc.1', true).status, 0);
    // Below or equal to a published version it would never reach who has that one.
    for (const [tag, published, ok] of [
      ['v0.3.70', 'v0.3.70-beta.10', true], ['v0.3.70-beta.10', 'v0.3.70-beta.9', true], ['v0.3.10', 'v0.3.9', true], ['v0.3.70', '', true],
      ['v0.3.71', 'v0.4.0-beta.1', false], ['v0.3.70-beta.9', 'v0.3.70-beta.10', false], ['v0.3.70-beta.1', 'v0.3.70', false], ['v0.3.70', 'v0.3.70', false],
    ] as const) {
      const said = guard(tag, tag.includes('-beta.'), `v0.3.1\\n${published}\\n`);
      assert.equal(said.status === 0, ok, `${tag} over ${published}: ${said.stderr}`);
      if (!ok) assert.ok(said.stderr.includes(`not above the published ${published};`), said.stderr);
    }
  } finally { rmSync(bin, { recursive: true, force: true }); }
});
