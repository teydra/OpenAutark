// Every setting and every command of the Settings UI belongs to a page (shared/model/settings-pages.ts), so settings.open shows
// it to an agent: a new key in schema.ts or a new RPC call in src/ui/settings without a page fails here.
// Its limit: it reads the method names written as string literals in src/ui/settings only; a call made from ui/lib or built
// from a variable passes unseen, and NOT_A_COMMAND here and OTHER_TOOL (runtime/settings/pages-tool.ts) are kept by hand.
// Owns: these assertions only. Never: what a page's values are.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PAGE_INFO, SETTINGS_PAGES, pageOfKey, pageOfMethod } from '../../../src/shared/model/settings-pages.ts';
import { SECTIONS, keyDef, sectionDef } from '../../../src/runtime/settings/schema.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';

const UI = new URL('../../../src/ui/settings/', import.meta.url);
/** What the pages call that is no command of a page: settings.change's `set` itself, opening the page's file, a chat and its line, and what a try of dictation needs (hear-choice.ts asks whether it is allowed). */
const NOT_A_COMMAND = ['settings.get', 'settings.update', 'system.root', 'files.readPath', 'files.writePath', 'files.listPath', 'files.openPath', 'chats.direct', 'messages.send', 'voice.transcribe', 'files.upload'];

test('every key of settings.json has a page', () => {
  const keys = SECTIONS.flatMap((section) => (section.free ? [section.key as string] : section.keys.map((def) => `${section.key}.${def.key}`)));
  assert.deepEqual(keys.filter((key) => !pageOfKey(key)), []);
});

test('every command the Settings pages call has a page', () => {
  const methods = new Set<string>(createHandlerTable().methods());
  const missing = new Set<string>();
  for (const file of readdirSync(UI, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(new URL(file.replaceAll('\\', '/'), UI), 'utf8');
    for (const [, name] of source.matchAll(/['"`]([a-z]+\.[A-Za-z]+)['"`]/g)) {
      // The company header rechecks the PC and company before saving. This read is not a Settings command.
      if (file === 'CompanyFields.tsx' && name === 'system.info') continue;
      if (methods.has(name) && !pageOfMethod(name) && !NOT_A_COMMAND.includes(name)) missing.add(`${name} (${file})`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('what the pages name exists, each command and key on one page', () => {
  const methods = createHandlerTable().methods() as readonly string[];
  const commands = SETTINGS_PAGES.flatMap((page) => [...PAGE_INFO[page].methods] as string[]);
  const keys = SETTINGS_PAGES.flatMap((page) => [...PAGE_INFO[page].keys] as string[]);
  assert.deepEqual(commands.filter((name) => !methods.includes(name)), []);
  assert.deepEqual(keys.filter((key) => !(key.includes('.') ? keyDef(key) : sectionDef(key))), []);
  assert.deepEqual([new Set(commands).size, new Set(keys).size], [commands.length, keys.length]);
  assert.equal(pageOfKey('preferences.keepPcAwake'), 'pc', 'the longer name wins');
  assert.equal(pageOfMethod('security.saveTrustAgreement'), 'security');
  assert.equal(pageOfKey('profile.deviceUse'), 'security');
  assert.equal(pageOfKey('profile.companyNote'), 'security');
});
