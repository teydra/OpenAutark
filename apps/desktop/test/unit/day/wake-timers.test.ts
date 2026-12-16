// "Wake this PC for scheduled work" (src/runtime/day/wake-timers.ts): whether Windows allows wake timers, read from
// powercfg in any language (the current indexes are its only hex values, AC then DC; 2 = "important only" leaves Task
// Scheduler out).
// Owns: these assertions only. Never: runs powercfg.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWakeTimers } from '../../../src/runtime/day/wake-timers.ts';

const GERMAN = `    GUID der Energieeinstellung: bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d  (Zeitgeber zur Aktivierung zulassen)
      GUID-Alias: RTCWAKE
      Index der möglichen Einstellung: 000
      Anzeigename der möglichen Einstellung: Deaktivieren
      Index der möglichen Einstellung: 001
      Index der möglichen Einstellung: 002
    Index der aktuellen Wechselstromeinstellung: 0x00000001
    Index der aktuellen Gleichstromeinstellung: 0x00000000
`; // teydra-server, 16.12.2026

test('wake timers: on mains here, off on battery; "important only" counts as off; unreadable says nothing', () => {
  assert.deepEqual(parseWakeTimers(GERMAN), { ac: true, battery: false });
  assert.deepEqual(parseWakeTimers('Current AC Power Setting Index: 0x00000002\r\nCurrent DC Power Setting Index: 0x00000001\r\n'), { ac: false, battery: true });
  assert.equal(parseWakeTimers('Access denied'), undefined);
});
