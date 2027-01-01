// What a stranger's pull request may set off on GitHub: a check, never a merge or a run that holds this repository's
// write token. Entries of library/ are read by people's agents, so a maintainer reads and merges each one by hand.
// Owns: these assertions over .github/workflows. Never: runs a workflow step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', '.github', 'workflows');
/** Each workflow without its comment lines, which may name what the workflow does not do. */
const workflows = (existsSync(folder) ? readdirSync(folder) : []).filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, code: readFileSync(path.join(folder, name), 'utf8').split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n') }));
const skip = workflows.length === 0 && 'no .github/workflows next to the app';

test('no workflow runs on pull_request_target, which would hand a fork\'s pull request the write token', { skip }, () => {
  assert.deepEqual(workflows.filter(({ code }) => /\bpull_request_target\b/.test(code)).map(({ name }) => name), []);
});

test('no workflow merges or approves a pull request', { skip }, () => {
  const merges = /\bgh\s+pr\s+(merge|review)\b|\/pulls\/[^\s"']+\/(merge|reviews)\b|\b(mergePullRequest|enablePullRequestAutoMerge)\b|automerge-action/;
  assert.deepEqual(workflows.filter(({ code }) => merges.test(code)).map(({ name }) => name), []);
});

test('the library check reads only, also for entries from our own branches', { skip }, () => {
  const check = workflows.find(({ name }) => name === 'library-check.yml');
  assert.ok(check, 'library-check.yml exists');
  assert.match(check.code, /^permissions:\n  contents: read\n  pull-requests: read\n/m);
  assert.doesNotMatch(check.code, /:\s*write\b|write-all|secrets\./);
});
