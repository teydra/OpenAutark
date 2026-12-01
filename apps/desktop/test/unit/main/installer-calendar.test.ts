// assets/installer.nsh's calendarDataRemove (01.12.2026): the real uninstall deletes the connected calendars. Where it
// stands in the uninstaller and what the package carries for it; and through the real makensis of electron-builder's
// cache (warnings as errors) a tiny silent installer that runs the macro on a folder whose "app executable" is a copy of
// node.exe – every path with spaces, APPDATA a temporary folder (skipped where makensis is not cached; nothing here
// installs or uninstalls anything). CI's Windows job requires that run (AUTARK_NSIS_REQUIRED=1, build.yml).
// Owns: checks of that macro. Never: a real data folder or install folder.

import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { SourcesRepo } from '../../../src/runtime/calendar/sources/repo.ts';

const installerNsh = path.resolve('assets', 'installer.nsh');
const SCRIPT = 'app/calendar-uninstall.mjs';

const macro = (text: string, name: string) => text.slice(text.indexOf(`!macro ${name}`), text.indexOf('!macroend', text.indexOf(`!macro ${name}`)));

test('only a real uninstall removes the calendar data, and the package carries the script outside the asar', () => {
  const text = readFileSync(installerNsh, 'utf8');
  assert.equal(text.match(/!insertmacro calendarDataRemove/g)?.length, 1);
  const uninstall = macro(text, 'customUnInstall');
  const real = uninstall.indexOf('${ifNot} ${isUpdated}');
  const at = uninstall.indexOf('!insertmacro calendarDataRemove');
  assert.ok(real >= 0 && at > real, 'inside the block an update skips');
  const own = macro(text, 'calendarDataRemove');
  assert.ok(own.includes('"$INSTDIR\\resources\\app.asar.unpacked\\app\\calendar-uninstall.mjs" "$0"'));
  assert.ok(own.includes('ExpandEnvStrings $0 "%APPDATA%\\${PRODUCT_NAME}"'));
  assert.doesNotMatch(own, /\b(RMDir|Delete)\b/, 'no file or folder is removed');
  const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
  assert.ok(pkg.build.asarUnpack.includes(SCRIPT));
  assert.match(readFileSync(path.resolve('scripts', 'build.mjs'), 'utf8'), /uninstall-main\.ts[\s\S]{0,200}app\/calendar-uninstall\.mjs/);
});

function findMakensis(): string | null {
  const cache = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache');
  try {
    for (const entry of readdirSync(cache)) {
      if (!entry.startsWith('nsis-3')) continue;
      for (const inner of readdirSync(path.join(cache, entry))) {
        const file = path.join(cache, entry, inner, 'makensis.exe');
        if (existsSync(file)) return file;
      }
    }
  } catch { /* no cache */ }
  return null;
}

/** CI's Windows job: the stub has to run there, and the builder's makensis is fetched into its cache first. */
const required = process.env.AUTARK_NSIS_REQUIRED === '1';
if (required) await createRequire(import.meta.url)('app-builder-lib/out/toolsets/windows.js').getMakeNsisPath();
const makensis = process.platform === 'win32' ? findMakensis() : null;
const root = mkdtempSync(path.join(os.tmpdir(), 'wf nsh calendar '));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

let counter = 0;
let refusal = '';
/**
 * The macro in a tiny silent installer on `instdir`: "<the script's exit code>|<ELECTRON_RUN_AS_NODE afterwards>"; null
 * when Windows would not start the fresh unsigned stub (Smart App Control refuses some).
 */
function runMacro(image: string, instdir: string, appData: string): string | null {
  counter += 1;
  const script = path.join(root, `case${counter}.nsi`);
  const exe = path.join(root, `case${counter}.exe`);
  const result = path.join(root, `case${counter}.txt`);
  writeFileSync(script, [
    'Unicode true',
    'SetCompressor zlib',
    `!define APP_EXECUTABLE_FILENAME "${image}"`,
    '!define PRODUCT_NAME "Autark"',
    '!include LogicLib.nsh',
    '!include FileFunc.nsh',
    '!include nsDialogs.nsh',
    '!macro _isUpdated _a _b _t _f',
    '  StrCmp "0" "1" `${_t}` `${_f}`',
    '!macroend',
    '!define isUpdated `"" isUpdated ""`',
    `!include "${installerNsh}"`,
    `OutFile "${exe}"`,
    'SilentInstall silent',
    'RequestExecutionLevel user',
    'Function .onInit',
    `  StrCpy $INSTDIR "${instdir}"`,
    '  !insertmacro calendarDataRemove',
    '  ReadEnvStr $3 ELECTRON_RUN_AS_NODE',
    `  FileOpen $2 "${result}" w`,
    '  FileWrite $2 "$1|$3"',
    '  FileClose $2',
    '  SetErrorLevel 0', // Quit in .onInit otherwise reports 2, "aborted by script"
    '  Quit',
    'FunctionEnd',
    'Section',
    'SectionEnd',
    '',
  ].join('\r\n'));
  const compile = spawnSync(makensis!, ['-WX', '-V2', script], { encoding: 'utf8' });
  assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: appData };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(exe, ['/S'], { env, encoding: 'utf8', timeout: 150_000 });
  if (run.error || !existsSync(result)) { refusal = `${run.error?.message ?? 'no result'} (exit ${run.status})`; return null; }
  assert.equal(run.status, 0, 'a silent uninstall goes on');
  return readFileSync(result, 'utf8');
}

/** A new compile is a new file, which Windows may start; after three refusals only the compile was checked. */
function started(t: TestContext, image: string, instdir: string, appData: string): string | null {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = runMacro(image, instdir, appData);
    if (result !== null) return result;
  }
  assert.ok(!required, `Windows refused the stub: ${refusal}`);
  t.diagnostic(`not run, Windows refused the stub: ${refusal}`);
  return null;
}

function database(file: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Db(file);
  migrate(db);
  new SourcesRepo(db).insert({ id: 'cal_ms', ownerId: 'human', kind: 'microsoft', label: 'Outlook', visible: true, writable: true, status: 'ok', createdAt: 1 });
  db.close();
  return file;
}

const sources = (file: string): number => {
  const db = new Db(file);
  try { return db.all('SELECT id FROM calendar_sources').length; } finally { db.close(); }
};

test('the macro runs the installed executable as Node on the data folders, clears the variable again, and a missing script does not stop the uninstall', { skip: !makensis && !required }, (t) => {
  assert.ok(makensis, 'electron-builder\'s makensis is in its cache');
  const image = `Autark Stub ${process.pid}.exe`;
  const instdir = path.join(root, 'Program Files', 'Autark App');
  const appData = path.join(root, 'App Data Roaming');
  const unpacked = path.join(instdir, 'resources', 'app.asar.unpacked', 'app');
  mkdirSync(unpacked, { recursive: true });
  copyFileSync(process.execPath, path.join(instdir, image));
  const live = database(path.join(appData, 'Autark', 'workforce.db'));
  const second = database(path.join(appData, 'Autark Companies', 'company-2', 'workforce.db'));

  const without = started(t, image, instdir, appData); // the script is not there yet
  if (without === null) return;
  assert.match(without, /^1\|$/, 'it failed, the silent run went on, the variable is gone');
  assert.equal(sources(live), 1);

  const marker = path.join(root, 'ran as.txt');
  const main = pathToFileURL(path.resolve('src', 'runtime', 'calendar', 'uninstall-main.ts')).href;
  writeFileSync(path.join(unpacked, 'calendar-uninstall.mjs'), [
    `import { writeFileSync } from 'node:fs';`,
    `writeFileSync(${JSON.stringify(marker)}, process.env.ELECTRON_RUN_AS_NODE ?? '');`,
    `await import(${JSON.stringify(main)});`,
    '',
  ].join('\n'));
  const done = started(t, image, instdir, appData);
  if (done === null) return;
  assert.equal(done, '0|');
  assert.equal(readFileSync(marker, 'utf8'), '1', 'the executable was started as Node');
  assert.deepEqual([sources(live), sources(second)], [0, 0]);
});
