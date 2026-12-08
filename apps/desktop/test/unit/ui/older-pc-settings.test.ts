// Feedback FCMXDOS3 (08.12.2026, Android 0.3.35, Settings › Calls): the phone's page was on teydra-linux, still on an older
// Autark without voice.engine (a phone takes whichever PC of the company answers). The page showed "Auto" while teydra-server
// had ChatGPT chosen, and the pick failed with "Invalid setting voice.engine: expected a known key." Here: the pick from
// the phone through the one settings path (lib/store.ts updateSettings) against such a PC names that PC with its version
// and keeps nothing of the refused change; the page knows the PC lacks the key (a PC that knows it always sends it, with
// its default); any other refusal keeps the PC's own words; the Calls page and the call sheet never show a guessed "Auto".
// Owns: these assertions. Never: a real PC or socket (rpc.call is a fake that answers as the older PC did).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Settings, SystemInfo } from '../../../src/shared/model/system.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { settings, systemInfo, updateSettings } from '../../../src/ui/lib/store.ts';
import { oldRuntime, olderPcLine, pcLacks, settingError, unknownSetting } from '../../../src/ui/lib/older-pc.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';

const OLD_PC = { deviceName: 'teydra-linux', version: '0.3.34' } as SystemInfo;
/** What a PC before 0.3.35 sends: its voice section without `engine` (and no `calls`). */
function olderPcSettings(): Settings {
  const current = defaultSettings({ timezone: 'UTC' });
  const { engine: _engine, ...voice } = current.voice as unknown as Record<string, unknown>;
  return { ...current, voice } as unknown as Settings;
}
const refusal = (message: string) => new RpcError({ code: 'bad_request', message, details: { path: 'voice.engine' } });
const realCall = rpc.call;

afterEach(() => { Object.assign(rpc, { call: realCall }); settings.value = null; systemInfo.value = null; });

test('FCMXDOS3: ChatGPT picked on the phone while its page is on an older PC – the error names that PC, nothing of the pick stays', async () => {
  const sent: unknown[] = [];
  Object.assign(rpc, { call: async (method: string, params: unknown) => {
    sent.push([method, params]);
    throw refusal('Invalid setting voice.engine: expected a known key.'); // the older PC's store, word for word (screenshot)
  } });
  const before = olderPcSettings();
  settings.value = before;
  systemInfo.value = OLD_PC;
  await assert.rejects(updateSettings({ voice: { engine: 'codex-live' } }), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.message, "teydra-linux runs Autark 0.3.34, which doesn't have this setting yet. It works once Autark there is updated.");
    assert.equal(error.data.details?.path, 'voice.engine');
    assert.doesNotMatch(error.message, /known key/, 'never the bare refusal');
    return true;
  });
  assert.deepEqual(sent, [['settings.update', { voice: { engine: 'codex-live' } }]], 'the one settings path, once');
  assert.equal(settings.value, before, 'the optimistic pick is taken back');
  assert.equal(pcLacks(settings.value, 'voice.engine'), true, 'the page knows that PC has no voice setting – so it shows no "Auto"');
});

test('a whole section the older PC lacks (calls) names it too; any other refusal keeps the PC\'s own words', () => {
  const section = new RpcError({ code: 'bad_request', message: 'Invalid setting calls: expected a known settings section.' });
  assert.equal(unknownSetting(section), 'calls');
  assert.match((settingError(section, OLD_PC) as Error).message, /^teydra-linux runs Autark 0\.3\.34, which doesn't have this setting yet\./);
  const value = refusal('Invalid setting voice.engine: expected auto | codex-live | gpt-live | gpt-realtime | gemini-live | talker.');
  assert.equal(settingError(value, OLD_PC), value, 'a wrong value is not an older PC');
  const forbidden = new RpcError({ code: 'forbidden', message: 'Open the HTTPS address to change this; over plain LAN http only the look and notifications change.' });
  assert.equal(settingError(forbidden, OLD_PC), forbidden);
  assert.match((settingError(section, null) as Error).message, /^The PC this device talks to runs Autark in an older version/, 'before system.info answered');
  assert.equal(oldRuntime(new RpcError({ code: 'not_found', message: 'Unknown method: calls.engines' })), true, 'the calls screens\' check moved here unchanged');
  assert.equal(olderPcLine(OLD_PC, 'this'), "teydra-linux runs Autark 0.3.34, which can't do this yet. It works once Autark there is updated.");
});

test('a current PC always sends voice.engine (its default fills it), so only an older PC lacks it; nothing loaded lacks nothing', () => {
  const current = defaultSettings({ timezone: 'UTC' });
  assert.equal(current.voice.engine, 'auto', 'the default a current PC sends when nothing is picked');
  assert.equal(pcLacks(current, 'voice.engine'), false);
  assert.equal(pcLacks({ ...current, voice: { ...current.voice, engine: 'codex-live' } }, 'voice.engine'), false);
  assert.equal(pcLacks(olderPcSettings(), 'voice.engine'), true);
  assert.equal(pcLacks(null, 'voice.engine'), false, 'before settings arrive the page waits, it does not warn');
});

test('Settings › Calls and the call sheet show the older-PC line, never a guessed "Auto"', () => {
  const read = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  const page = read('settings/CallsSection.tsx');
  assert.ok(page.includes("if (pcLacks(current, 'voice.engine')) return <Note tone=\"muted\">{olderPcLine(systemInfo.value, 'call settings', true)}</Note>;"));
  assert.ok(page.indexOf('useDevices()') < page.indexOf("pcLacks(current, 'voice.engine')"), 'the hook runs before the early return');
  assert.ok(read('calls/CallSheet.tsx').includes('isAuto={!enginePick && !engineUnknown()}'), 'the sheet ticks no Auto on such a PC');
});
