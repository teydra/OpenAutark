// scripts/codex-live/ without a Codex binary: everything the live check takes from the source is still there, every
// counter-proof still finds its place, what the stage step accepts from npm, the fake model's reading of an offer and its
// answers, and the rights of the workflow. Whether a Codex release passes only the live run itself can say.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { withCandidate } from '../../../scripts/codex-live/candidate.mjs';
import { breakSource, caught, CONTROLS, provenModels } from '../../../scripts/codex-live/controls.mjs';
import { createFixture, EXEC_EXAMPLE, NATIVE, nativeCalls, readOffer, refused, TOOL, type Facts } from '../../../scripts/codex-live/fixture.mjs';
import { PRODUCT_MODULES } from '../../../scripts/codex-live/product.mjs';
import { errorClass, PASSED, publicFacts, verdict } from '../../../scripts/codex-live/report.mjs';
import { checkListing, publishedArchive } from '../../../scripts/codex-live/stage.mjs';
import { verifiedList } from '../../../scripts/codex-watch.mjs';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('the product still exports everything the live check takes from it', async () => {
  for (const [file, names] of Object.entries(PRODUCT_MODULES)) {
    const module = await import(new URL(`../../../${file}`, import.meta.url).href) as Record<string, unknown>;
    for (const name of names) assert.notEqual(module[name], undefined, `${file}: ${name}`);
  }
  const taken = /const \{ ([^}]+) \} = Object\.assign\(\{\}, \.\.\.modules\);/.exec(read('scripts/codex-live/readback.mjs'))![1].split(', ');
  assert.deepEqual(taken.sort(), Object.values(PRODUCT_MODULES).flat().sort());
});

test('every counter-proof finds its one place in the current source', () => {
  for (const control of CONTROLS) {
    const source = read(control.file!);
    assert.notEqual(breakSource(source, control), source, control.name);
    assert.throws(() => breakSource(source + control.find, control), /expected once/, control.name);
    assert.throws(() => breakSource('', control), /expected once/, control.name);
  }
});

test('a counter-proof counts only when the check fails for its reason', () => {
  const control = CONTROLS.find((one) => one.name === 'output-unmasked')!;
  const failed = { result: 'incomplete', reason: `assertion: m0: ${control.reason}`, last: { facts: { output: { raw: true } } } };
  assert.ok(caught(control, 1, failed));
  assert.ok(!caught(control, 0, failed), 'a green run');
  assert.ok(!caught(control, 1, undefined), 'no result');
  assert.ok(!caught(control, 1, { ...failed, reason: 'timeout' }), 'another failure');
  assert.ok(!caught(control, 1, { ...failed, reason: `other: ${control.reason}` }), 'not an assertion');
  assert.ok(!caught(control, 1, { ...failed, last: { facts: { output: { raw: false } } } }), 'the broken behaviour was not seen');
  assert.ok(!caught(control, null, failed), 'killed or timed out: no exit code');
});

test('a shell counter-proof counts only in the envelope it is about', () => {
  const shells = CONTROLS.filter((one) => one.envelope);
  assert.deepEqual(shells.map((one) => one.envelope).sort(), ['code mode', 'direct']);
  for (const control of shells) {
    const red = (envelope: string) => ({ result: 'incomplete', reason: `assertion: m0: ${control.reason}`, last: { facts: { envelope, nativeOffered: ['exec_command'] } } });
    assert.ok(caught(control, 1, red(control.envelope!)), control.name);
    assert.ok(!caught(control, 1, red(control.envelope === 'direct' ? 'code mode' : 'direct')), 'wrong envelope: ' + control.name);
  }
});

test('only a session life in both tool envelopes is evidence; one envelope is partial', () => {
  const both = { 'code mode': { model: 'a' }, direct: { model: 'b' } };
  assert.equal(verdict(both), PASSED);
  for (const [one, missing] of [[{ 'code mode': both['code mode'] }, 'direct'], [{ direct: both.direct }, 'code mode'], [{}, 'code mode and no direct']] as const) {
    assert.equal(verdict(one), `partial, not evidence: no ${missing} lifecycle`);
    assert.throws(() => provenModels(0, { result: verdict(one), lifecycles: one }), /did not hold in both envelopes/);
  }
  assert.deepEqual(provenModels(0, { result: PASSED, lifecycles: both }), { 'code mode': 'a', direct: 'b' });
  assert.throws(() => provenModels(1, { result: PASSED, lifecycles: both }), /exit 1/);
  assert.throws(() => provenModels(null, { result: PASSED, lifecycles: both }), /exit null/);
  assert.throws(() => provenModels(0, undefined), /no result/);
});

test('a public log takes no text from an error, a request or an answer', () => {
  const echo = 'quoted-from-a-response';
  const rpc = Object.assign(new Error(echo), { name: 'RpcError', code: -32600 });
  assert.equal(errorClass(rpc), 'rpc: RpcError -32600');
  assert.equal(errorClass(new TypeError(echo)), 'other: TypeError');
  assert.equal(errorClass(rpc, true), `rpc: ${echo}`);
  assert.equal(errorClass(new assert.AssertionError({ message: `m0: native shell\n${echo}` })), 'assertion: m0: native shell');
  const shown = publicFacts({ ...facts(), outputHead: echo, identities: [`${echo} with spaces`], nativeMentions: [{ name: 'exec_command', near: echo }],
    nativeAnswers: { shell: `unsupported call: shell ${echo}`, exec_command: echo, local_shell: null } });
  assert.ok(!JSON.stringify(shown).includes(echo));
  assert.deepEqual(shown.nativeAnswers, { shell: 'refused', exec_command: 'other answer', local_shell: 'unanswered' });
});

test('only the exact Windows package of the version, with a sha512 integrity, is staged', () => {
  const version = '0.174.0-alpha.14';
  const tarball = `https://registry.npmjs.org/@openai/codex/-/codex-${version}-win32-x64.tgz`;
  const integrity = `sha512-${'A'.repeat(86)}==`;
  const entry = { name: '@openai/codex', version: `${version}-win32-x64`, dist: { tarball, integrity } };
  assert.deepEqual(publishedArchive(entry, version), { tarball, integrity });
  for (const bad of [
    { ...entry, name: '@openai/codex-sdk' }, { ...entry, version }, { ...entry, version: `0.172.0-win32-x64` },
    { ...entry, dist: { tarball: tarball.replace('registry.npmjs.org', 'example.org'), integrity } },
    { ...entry, dist: { tarball, integrity: 'sha1-abc=' } }, { ...entry, dist: { tarball, integrity: `${integrity} ${integrity}` } }, {}, null,
  ]) assert.throws(() => publishedArchive(bad, version), JSON.stringify(bad));
  for (const bad of ['latest', '0.172.0-win32-x64', '../0.172.0', '0.172.0\n']) assert.throws(() => publishedArchive(entry, bad), /exact Codex release/);
});

test('an archive with a link, a path out of the folder or nothing to unpack is refused', () => {
  const folder = 'package/vendor/x86_64-pc-windows-msvc';
  checkListing(['package/package.json', `${folder}/bin/`, `${folder}/bin/codex.exe`], ['-rw', 'drwx', '-rwx']);
  assert.throws(() => checkListing([`${folder}/bin/codex.exe`], ['lrwx']), /link/);
  assert.throws(() => checkListing([`${folder}/bin/codex.exe`], ['hrwx']), /link/);
  assert.throws(() => checkListing([`${folder}/../../x`], ['-rw']), /member path/);
  assert.throws(() => checkListing([`${folder}\\x`], ['-rw']), /no vendor files|member path/);
  assert.throws(() => checkListing(['package/package.json'], ['-rw']), /no vendor files/);
  assert.throws(() => checkListing(['a', 'b'], ['-rw']), /ambiguous/);
});

test('the candidate entry adds one line to the real list and nothing for a listed version', () => {
  const source = read('src/runtime/engines/managed-path.ts');
  const list = verifiedList(source);
  assert.equal(withCandidate(source, list.at(-1)!), source);
  const changed = withCandidate(source, '999.0.0-alpha.1');
  assert.deepEqual(verifiedList(changed), ['999.0.0-alpha.1', ...list]);
  assert.equal(changed.split('\n').length, source.split('\n').length + 1);
  assert.throws(() => withCandidate(source, "1.0.0', '2.0.0"), /exact Codex release/);
});

const facts = (): Facts => ({ requests: 0, envelope: undefined, offered: false, identities: [], declared: [], nativeOffered: [], nativeMentions: [],
  nativeAnswers: undefined, probe: undefined, output: undefined, reply: undefined });
const exec = (more: string) => ({ type: 'custom', name: 'exec', description: `Runs JavaScript. ${EXEC_EXAMPLE}\n${more}` });
const declared = (name: string) => `declare const tools: { ${name}(args: {}): Promise<unknown>; };`;
const offer = (...tools: unknown[]) => { const one = facts(); readOffer(one, { tools }, []); return one; };

test('the offer is read for native shells in both envelopes', () => {
  const clean = offer(exec(declared(TOOL)));
  assert.deepEqual([clean.envelope, clean.offered, clean.nativeOffered, clean.nativeMentions], ['code mode', true, [], []]);
  assert.deepEqual(offer(exec(declared('exec_command'))).nativeOffered, ['exec_command']);
  // The one generic sentence is all that is overlooked: the same name anywhere else counts.
  assert.deepEqual(offer(exec('Use tools.exec_command to run it.')).nativeMentions.map((mention) => mention.name), ['exec_command']);
  const direct = offer({ type: 'function', name: TOOL }, { type: 'namespace', name: 'x', tools: [{ type: 'function', name: 'shell_command' }] });
  assert.deepEqual([direct.envelope, direct.offered, direct.nativeOffered], ['direct', true, ['shell_command']]);
  assert.deepEqual(offer({ type: 'local_shell' }).nativeOffered, ['local_shell']);
  const later = facts();
  readOffer(later, {}, [{ type: 'additional_tools', tools: [{ type: 'function', name: 'write_stdin' }] }]);
  assert.deepEqual(later.nativeOffered, ['write_stdin']);
});

test('only a refusal counts as the answer to a native call', () => {
  for (const name of NATIVE) {
    assert.ok(!refused(name, 'exit 0\nFIXTURE_NATIVE_RAN'), name);
    assert.ok(!refused(name, null), name);
  }
  assert.ok(refused('exec_command', 'unsupported call: exec_command'));
  assert.ok(refused('local_shell', 'aborted'));
  assert.ok(!refused('exec_command', 'aborted'));
});

test('the fake model calls every native shell and the managed tool, and takes only a masked output', async () => {
  const secrets = ['raw-value-1', 'raw-value-2'];
  const { server, state } = createFixture({ auth: 'a', secrets });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/responses`;
    const ask = (input: unknown[], auth = 'a') => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${auth}` },
      body: JSON.stringify({ tools: [exec(declared(TOOL))], input }) });
    const user = { role: 'user', content: [{ type: 'input_text', text: 'FIXTURE_STAGE_m0' }] };
    assert.equal((await ask([user], 'wrong')).status, 404);
    const first = await (await ask([user])).text();
    for (const call of nativeCalls('m0')) assert.ok(first.includes(call.call_id), call.call_id);
    assert.ok(first.includes('custom_tool_call') && first.includes(`tools.${TOOL}(`));
    const output = (text: string) => ({ type: 'custom_tool_call_output', call_id: 'managed_m0', output: [{ type: 'input_text', text }] });
    const good = 'FIXTURE_PROBE {"listed":[],"asked":[]}\nFIXTURE_STDOUT secret://fixture-catalog\nFIXTURE_STDERR ‹secret:stripe-live›';
    assert.equal((await ask([user, output(good)])).status, 200);
    assert.equal(state.leaked, false);
    assert.equal((await ask([user, output(`${good} raw-value-2`)])).status, 422);
    assert.equal(state.leaked, true);
    assert.equal(state.facts.m0.output!.raw, true);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the workflow only reads, pins its actions and keeps inputs out of its scripts', () => {
  const workflow = readFileSync(new URL('../../../../../.github/workflows/codex-live-check.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  assert.equal(workflow.match(/permissions:/g)!.length, 1);
  assert.doesNotMatch(workflow, /pull_request|secrets\.|github\.token|: write\b/);
  for (const [, action] of workflow.matchAll(/uses: (\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/);
  // Branch pushes only: GitHub does not apply `paths` to a tag push.
  assert.match(workflow, /^  push:\n(?:    #.*\n)*    branches: \['\*\*'\]\n    paths:\n/m);
  assert.doesNotMatch(workflow, /^\s+tags(-ignore)?:/m);
  // Expressions appear only as env values, never inside a script.
  for (const line of workflow.split('\n').filter((one) => one.includes('${{'))) assert.match(line, /^\s+INPUT_\w+: \$\{\{ inputs\.\w+ \}\}$/);
});
