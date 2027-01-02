// What settings.json names joins the catalog (runtime/models/catalog-named.ts, catalog-merge.ts) and the resolvers find it: a
// connection's own id prefix, a free name on a use, the older "<provider>:<model>", two
// connections on one provider kept apart, a decision connection serving decisions only.
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNamedModels } from '../../../src/runtime/models/catalog-named.ts';
import { buildModel, fromRow, toRowParams, type Listing, type ModelRow } from '../../../src/runtime/models/catalog-merge.ts';
import { asListed, resolvePin } from '../../../src/runtime/routing/pins.ts';
import { servesUse } from '../../../src/shared/model/models-uses.ts';
import { modelOwner } from '../../../src/shared/model/provider-entries.ts';
import { type Account, type ModelInfo, type ProviderId } from '../../../src/shared/model/providers.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';

const priors = Priors.empty();
const account = (id: string, provider: ProviderId): Account => ({
  id, provider, label: id, auth: 'api_key', baseUrl: 'https://x.test/v1', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1,
});
const routing = (patch: object) => ({ work: 'auto', decision: 'auto', voice: 'auto', stt: 'auto', tts: 'auto', image: 'auto', video: 'auto', music: 'auto', sound: 'auto', costMode: 'balanced', allowPaidFallback: false, ...patch }) as never;

function catalog(accounts: Account[], listings: Record<string, string[]>, settings: { providers?: object; routing?: object }): ModelInfo[] {
  const named = { providers: settings.providers as never, routing: routing(settings.routing ?? {}) };
  const raw: Array<[string, Listing]> = Object.entries(listings).map(([id, names]) => [id, { models: names.map((model) => ({ model, name: model, efforts: [] })), at: 1 }]);
  const out: ModelInfo[] = [];
  for (const [id, listing] of withNamedModels(raw, accounts, named, 1)) {
    const owner = accounts.find((entry) => entry.id === id)!;
    for (const listed of listing.models) {
      const info = buildModel({ provider: owner.provider, engine: 'compatible', listed, priors, owner: modelOwner(owner, named.providers) });
      out.push({ ...info, available: true, accounts: [id] });
    }
  }
  return out;
}

test('two connections of one provider stay apart: the id names the connection', () => {
  const list = catalog([account('deepinfra', 'compatible'), account('mistral', 'compatible')], { deepinfra: ['same'], mistral: ['same'] }, { providers: { deepinfra: {}, mistral: {} } });
  assert.deepEqual(list.map((model) => model.id).sort(), ['deepinfra:same', 'mistral:same']);
  assert.deepEqual(resolvePin(list, 'mistral:same', asListed)?.accounts, ['mistral']);
  assert.equal(resolvePin(list, 'compatible:same', asListed)?.model, 'same', 'an older value keeps working');
  const plain = catalog([account('acc_1', 'compatible')], { acc_1: ['same'] }, { providers: {} });
  assert.equal(plain[0].id, 'compatible:same', 'an account the file does not name keeps its provider prefix');
});

test('a decision connection: its models serve decisions only, and what is said survives the table', () => {
  const list = catalog([account('typesafe', 'decision-api')], {}, { providers: { typesafe: { models: ['jev-latest'] } } });
  assert.equal(list[0].id, 'typesafe:jev-latest');
  assert.ok(servesUse(list[0], 'decision') && !servesUse(list[0], 'work'));
  const params = toRowParams(list[0], 1);
  const row = { id: params[0], provider: params[1], model: params[2], name: params[3], engine: params[4], efforts: params[5], default_effort: params[6], caps: params[7], scores: params[8], tier: params[9], strengths: params[10], accounts: params[11], available: params[12], updated_at: params[13] } as unknown as ModelRow;
  const back = fromRow(row, priors);
  assert.ok(servesUse(back, 'decision') && !servesUse(back, 'work'), 'a restart reads the same');
});
