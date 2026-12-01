// The uninstaller's start of calendar/uninstall.ts (built as app/calendar-uninstall.mjs; assets/installer.nsh runs it
// with the app's own executable as Node while the app's files are still there). One argument: the first company's data
// folder (%APPDATA%\Autark). Exit code 0: every database found holds no connected calendar any more; 1: one could not be
// cleaned (named on stderr); 2: no absolute folder given.
// Owns: the argument, the printed summary and the exit code. Never: prints a calendar, an address or a value.

import path from 'node:path';
import { removeCalendarData } from './uninstall.ts';

const folder = process.argv[2];
if (!folder || !path.isAbsolute(folder)) {
  console.error('Give the data folder of Autark (an absolute path).');
  process.exitCode = 2;
} else {
  const removed = removeCalendarData(folder);
  console.log(`Connected calendars removed: ${removed.sources} with ${removed.events} events, from ${removed.cleaned} databases.`);
  for (const where of removed.failed) console.error(`Not cleaned: ${where}`);
  process.exitCode = removed.failed.length ? 1 : 0;
}
