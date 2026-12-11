// Settings › Models › Uses (3.1.234, Sara on 0.3.53): "Text to speech" and "Speech" looked like one thing.
// Each use's name must not be a word of another's (the row's two hint lines are measured in voice-settings-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_USES, USE_LABELS } from '../../../src/shared/model/models-uses.ts';

test('no use name is a word of another use\'s name', () => {
  for (const use of MODEL_USES) {
    for (const other of MODEL_USES) {
      if (use === other) continue;
      const words = USE_LABELS[other].toLowerCase().split(/\s+/);
      assert.ok(!words.includes(USE_LABELS[use].toLowerCase()), `"${USE_LABELS[use]}" reads like part of "${USE_LABELS[other]}"`);
    }
  }
});

