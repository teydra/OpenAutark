// What counts as news for an open model page that looks at this PC's local servers (src/ui/settings/use-server-look.ts, 3.1.125).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serversChanged } from '../../../src/ui/settings/use-server-look.ts';
import type { DetectionReport } from '../../../src/shared/model/providers.ts';

const report = (models?: string[], checkedAt = 1): DetectionReport => ({
  clis: [], envKeys: [], checkedAt, localServers: models ? [{ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', models }] : [],
});

test('a server that started or stopped, or a model that came or went, is news; the same answer a moment later is not', () => {
  assert.equal(serversChanged(report(), report([])), true, 'started');
  assert.equal(serversChanged(report([]), report(['qwen3:8b'])), true, 'its first model');
  assert.equal(serversChanged(report(['qwen3:8b']), report()), true, 'stopped');
  assert.equal(serversChanged(report(['qwen3:8b']), report(['qwen3:8b'], 2)), false);
  assert.equal(serversChanged(report(), report(undefined, 2)), false);
  assert.equal(serversChanged(null, report()), false, 'no scan yet and nothing running');
});
