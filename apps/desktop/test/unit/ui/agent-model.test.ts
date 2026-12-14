// 26.11.2026 (owner): the agent page's model choice (src/ui/team/agent-model.ts, Profile.tsx) and Settings › Models'
// "Advanced" disclosure (ModelUses.tsx, uses-view.ts modelsStatus). The .tsx cannot be imported by node --test, so its
// wiring is read from the source; the rules live in the .ts files and are asserted directly.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SWITCH_HINT, SWITCH_LABEL, SWITCH_NOW_CONFIRM, switchRequest } from '../../../src/ui/team/agent-model.ts';
import { modelsStatus } from '../../../src/ui/settings/uses-view.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');

const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';

test('two ways: "From next context" is the start model alone, "Now" adds now; Auto has only the first', () => {
  assert.deepEqual(SWITCH_LABEL, { next: 'From next context', now: 'Now' });
  assert.ok(SWITCH_HINT.next && SWITCH_HINT.now);
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS, 'next'), { agentId: 'ag_1', policy: { pin: OPUS } });
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS, 'now'), { agentId: 'ag_1', policy: { pin: OPUS }, now: true });
  // the policy's other fields stay; who set the start model (pinBy) is the runtime's to write
  const current = { pin: OPUS, pinBy: { name: 'Manager', at: 5 }, effort: 'high' as const, avoid: [SOL] };
  assert.deepEqual(switchRequest('ag_1', current, SOL, 'now'), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL], pin: SOL }, now: true });
  assert.deepEqual(switchRequest('ag_1', current, '', 'now'), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL] } }, 'Auto: the start model goes, nothing to switch to now');
});

test('"Now" asks first, in English: title, text and the two buttons', () => {
  assert.deepEqual(SWITCH_NOW_CONFIRM, {
    title: 'Switch model now?',
    body: 'The agent reads the whole conversation again with the new model. That costs more.',
    confirmLabel: 'Switch now',
  });
  const page = read('team/AgentModelPicker.tsx');
  assert.match(page, /if \(when === 'now' && model && !\(await confirm\(SWITCH_NOW_CONFIRM\)\)\) return;/, 'cancel: nothing is sent');
  assert.match(page, /rpc\.call\('models\.setPolicy', switchRequest\(agentId, agent\.modelPolicy, model, when\)\)/);
  const dialog = read('lib/dialog.tsx');
  assert.match(dialog, /Cancel/, 'the confirm dialog has its Cancel');
});


test('the agent page offers the stored model policy only, never the one-shot Now route', () => {
  assert.match(read('team/Profile.tsx'), /switchRequest\(agent\.id, agent\.modelPolicy, model, 'next'\)/);
});

test('Settings › Models: up front only whether models work; the ten uses and Model choice are behind "Advanced"', () => {
  assert.deepEqual(modelsStatus(undefined), { state: 'pending', text: '' });
  assert.deepEqual(modelsStatus([{ use: 'work', state: 'ready' }, { use: 'voice', state: 'off' }]), { state: 'ready', text: 'Models work' });
  assert.deepEqual(modelsStatus([{ use: 'work', state: 'ready' }, { use: 'stt', state: 'setup' }]), { state: 'ready', text: 'Models work · 1 more use needs one step' });
  assert.deepEqual(modelsStatus([{ use: 'work', state: 'ready' }, { use: 'stt', state: 'setup' }, { use: 'tts', state: 'setup' }]).text, 'Models work · 2 more uses need one step');
  assert.deepEqual(modelsStatus([{ use: 'work', state: 'setup' }]), { state: 'setup', text: 'Models need one step' });
  assert.deepEqual(modelsStatus([{ use: 'voice', state: 'ready' }]), { state: 'setup', text: 'Models need one step' }, 'no ready work use');
  const uses = read('settings/ModelUses.tsx');
  assert.match(uses, /<span>Advanced<\/span>/);
  assert.match(uses, /aria-expanded=\{shown\}/);
  assert.match(uses, /\{shown && \(\s*<div id="settings-uses-advanced" class="uses-advanced">\s*\{MODEL_USES\.map\(/, 'the rows exist only while it is open');
  assert.match(uses, /const shown = advanced \|\| settingsSearch\.value\.trim\(\) !== '';/, 'a settings search opens it');
  // a signal of the module, not state of the component: the phone and desktop layouts each mount the page anew
  assert.match(uses, /^const advancedOpen = signal\(false\);/m, 'closed to begin with, kept for the session');
  assert.match(uses, /const advanced = advancedOpen\.value;/);
});
