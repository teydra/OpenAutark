// The PC, Android and iPhone use the same examples. Only test seeds live here.
import assert from 'node:assert/strict';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { askOk, loadText, signLoad, type Load } from '../../../src/runtime/person/companies/ask.ts';
import { tieText } from '../../../src/runtime/person/companies/ties.ts';

const file = JSON.parse(readFileSync(new URL('../../link-vectors/person-load-v1.json', import.meta.url), 'utf8'));
const signer = (key: string) => {
  const seed = Buffer.from(file.keys[key].seed, 'hex');
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return (data: Uint8Array) => sign(null, data, priv).toString('base64url');
};

for (const { body, text } of file.loads as { body: Load; text: string }[]) {
  const { person, holder, company, n, tie } = body;
  const good = (what: Load) => !!askOk(what, person, holder, company, n);

  test(body.kind + ': the text, signature and both halves of the tie agree with the shared example', () => {
    assert.equal(loadText(body), text);
    assert.ok(signLoad(body, signer('person')).sig === body.sig);
    assert.equal(tieText('person', tie), file.byPerson);
    assert.equal(tieText('device', tie), file.byDevice);
    assert.ok(good(body));
  });

  test(body.kind + ': another line, holder, peer or company cannot take the same ask', () => {
    assert.ok(!askOk(body, person, holder, company, body.id));
    assert.ok(!askOk(body, person, holder, company, undefined));
    assert.ok(!askOk(body, person, company, company, n));
    assert.ok(!askOk(body, company, holder, company, n));
    assert.ok(!askOk(body, person, holder, person, n));
  });

  test(body.kind + ': another folder, another signer or a different wish counts for nothing', () => {
    assert.ok(!good(signLoad(body, signer('holder'))));
    assert.ok(!good({ ...body, id: n }));
    assert.ok(!good({ ...body, kind: body.kind === 'phone' ? 'pc' : 'phone' }));
    assert.ok(!good(signLoad({ ...body, device: holder }, signer('person'))));
    assert.ok(!good({ ...body, ref: 'dev_anotherref' }));
    assert.ok(!good({ ...body, tie: { ...tie, byDevice: tie.byPerson } }));
    assert.ok(!good({ ...body, tie: { ...tie, byPerson: tie.byDevice } }));
    assert.ok(!good(signLoad({ ...body, id: '\n' + body.id }, signer('person'))));
  });
}
