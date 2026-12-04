// Sharing in the public library (library/publish.ts, library/hub.ts sendShare; DESIGN-2 §4): every check keeps the text here and
// sends nothing – the key patterns before the model is even asked –, a clean text goes out once with its name, description and
// body, and the answer names the id the index will give it (the name, or <name>--<key8> under another owner); the share is one
// signed libshare row.
// Owns: these assertions. Never: the network, a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { publishEntry, sharedId, type PublishDeps } from '../../../src/runtime/library/publish.ts';
import { sendShare } from '../../../src/runtime/library/hub.ts';
import { libraryKey, shareText } from '../../../src/runtime/library/key.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import { fakeNet, world } from './fake-index.ts';

const SKILL = '---\nname: git-commits\ndescription: I use this when I write commit messages.\n---\n\n# Git commits\nSay what changed and why, in the imperative.';

function publishDeps(over: Partial<PublishDeps> = {}) {
  const shared: unknown[] = [];
  const asked: string[] = [];
  const check: StructuredRunner = async (input) => { asked.push(input.prompt); return { text: '', structured: { internal: false, found: [] }, by: 'fake' }; };
  const deps: PublishDeps = {
    enabled: () => true, redact: (text) => text.replace(/hunter2/g, 'secret://pw'), check,
    share: async (entry) => { shared.push(entry); return { key16: '52c4f46b3a4a8ca4' }; },
    known: async () => undefined, ...over,
  };
  return { deps, shared, asked };
}

test('publish: off, a stored secret, a key pattern, a path of this PC and the model check each keep the text here; nothing is sent', async () => {
  const { deps, shared, asked } = publishDeps();
  const off = await publishEntry({ kind: 'skill', name: 'git-commits', text: SKILL }, { ...deps, enabled: () => false });
  assert.deepEqual([off.ok, !off.ok && off.reason], [false, 'off']);
  const secret = await publishEntry({ kind: 'skill', name: 'git-commits', text: `${SKILL}\nThe password is hunter2.` }, deps);
  assert.equal(!secret.ok && secret.reason, 'secret');
  const token = await publishEntry({ kind: 'skill', name: 'git-commits', text: `${SKILL}\nexport GITHUB_TOKEN=ghp_${'a1'.repeat(18)}` }, deps);
  assert.ok(!token.ok && token.reason === 'secret' && /looks like a GitHub token/.test(token.text), JSON.stringify(token));
  assert.ok(!token.ok && !token.text.includes('ghp_'), 'the answer names the kind, never the value');
  assert.equal(asked.length, 0, 'the key patterns run before the model is asked');
  const local = await publishEntry({ kind: 'skill', name: 'git-commits', text: `${SKILL}\nLogs are in C:\\Users\\alex\\logs.` }, deps);
  assert.equal(!local.ok && local.reason, 'internal');
  const mail = await publishEntry({ kind: 'note', name: 'contact', text: `${SKILL}\nWrite to maria@acme.de.` }, deps);
  assert.equal(!mail.ok && mail.reason, 'internal');
  for (const line of ['Run `cp /home/anna/acme/keys .` first.', 'Keys sit in "~/acme/keys".', 'The share is \\\\fileserver\\team.']) {
    const quoted = await publishEntry({ kind: 'skill', name: 'git-commits', text: `${SKILL}\n${line}` }, deps);
    assert.equal(!quoted.ok && quoted.reason, 'internal', line);
  }
  const flagged = await publishEntry({ kind: 'skill', name: 'git-commits', text: SKILL }, { ...deps, check: async () => ({ text: '', structured: { internal: true, found: ['customer Müller'] }, by: 'fake' }) });
  assert.ok(!flagged.ok && flagged.reason === 'internal' && flagged.text.includes('customer Müller'));
  const nobody = await publishEntry({ kind: 'skill', name: 'git-commits', text: SKILL }, { ...deps, check: undefined });
  assert.equal(!nobody.ok && nobody.reason, 'no-check');
  const short = await publishEntry({ kind: 'note', name: 'tiny', text: 'Too short.' }, deps);
  assert.equal(!short.ok && short.reason, 'failed');
  assert.equal(shared.length, 0, 'nothing went out');
  for (const result of [off, secret, token, local, flagged, nobody]) assert.ok(!result.ok && !/\b(you|may|must|allowed)\b/i.test(result.text), 'first person, no permission words');
});

test('publish: a clean text goes out once with its name, description and body; the id is the name, or <name>--<key8> under another owner', async () => {
  const { deps, shared } = publishDeps();
  const done = await publishEntry({ kind: 'skill', name: 'Git Commits', text: SKILL }, deps);
  assert.deepEqual(done, { ok: true, id: 'git-commits' });
  assert.deepEqual(shared, [{ kind: 'skill', name: 'git-commits', description: 'I use this when I write commit messages.', body: '# Git commits\nSay what changed and why, in the imperative.' }]);
  const taken = await publishEntry({ kind: 'skill', name: 'git-commits', text: SKILL }, { ...deps, known: async () => ({ owner: 'ffffffffffffffff' }) });
  assert.deepEqual(taken, { ok: true, id: 'git-commits--52c4f46b' });
  assert.equal(sharedId('pdf', {}, '52c4f46b3a4a8ca4'), 'pdf--52c4f46b', 'a crawled entry of that name has no owner: another one');
  assert.equal(sharedId('pdf', { owner: '52c4f46b3a4a8ca4' }, '52c4f46b3a4a8ca4'), 'pdf', 'my own name stays mine');
  const failed = await publishEntry({ kind: 'skill', name: 'git-commits', text: SKILL }, { ...deps, share: async () => { throw new Error('The public library did not take it (HTTP 403).'); } });
  assert.ok(!failed.ok && failed.reason === 'failed' && /HTTP 403/.test(failed.text));
});

test('sendShare: one signed libshare row – create only, server time – owned by this installation\'s key', async () => {
  const w = world();
  const net = fakeNet();
  try {
    const entry = { kind: 'skill' as const, name: 'git-commits', description: 'I use this when I write commit messages.', body: '# Git commits\nSay what changed and why.' };
    const { key16 } = await sendShare(w.services, entry);
    const key = libraryKey(w.db, 0);
    assert.equal(key16, key.key16);
    const [write] = net.commits[0].writes;
    assert.match(write.update.name, /\/documents\/libshare\/[A-Za-z0-9_-]{16,64}$/);
    assert.deepEqual([write.currentDocument, write.updateTransforms], [{ exists: false }, [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }]]);
    const f = write.update.fields;
    assert.deepEqual(Object.keys(f).sort(), ['body', 'description', 'kind', 'name', 'pub', 'sig', 'ts', 'v']);
    assert.deepEqual([f.v.integerValue, f.kind.stringValue, f.name.stringValue, f.body.stringValue, f.pub.stringValue], ['1', 'skill', 'git-commits', entry.body, key.pub]);
    const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(key.pub, 'base64').toString('base64url') }, format: 'jwk' });
    assert.ok(verify(null, Buffer.from(shareText({ ...entry, ts: Number(f.ts.integerValue) })), pub, Buffer.from(f.sig.stringValue, 'base64')));
  } finally { net.restore(); w.done(); }
});
