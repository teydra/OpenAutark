// Companies side by side (src/main/company-menus.ts): the companies' menu names (shared names as they are, an unnamed one
// as the profile menu shows it), the Windows jump list's category with each company's start command (quoted where a path
// has spaces; entries the person removed stay out), the dock and tray items, and the refresh: Windows writes the jump
// list, macOS the dock menu, every platform the tray; one company alone clears them; the same list twice writes nothing
// again; a pick on this company shows its window, another starts that company. The tray menu carries the items after Open.
// Owns: these assertions only. Never: starts a process or touches Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { JumpListCategory, Menu, MenuItemConstructorOptions } from 'electron';
import { CompanyMenus, electronCompanyMenus, jumpList, menuCompanies, windowTitle, type CompanyMenusDeps } from '../../../src/main/company-menus.ts';
import { quoteArg } from '../../../src/shared/windows-args.ts';
import { trayMenu } from '../../../src/main/tray.ts';
import type { CompanyEntry } from '../../../src/shared/model/companies.ts';

const entry = (id: string | null, label: string, current = false): CompanyEntry => ({ id, label, folder: id ?? 'first', current });
const A = entry(null, 'Company A', true);
const B = entry('company-2', 'Company B');
const command = (args: string[]): [string, string[]] => ['C:\\Program Files\\Autark\\Autark.exe', args];

test('Windows arguments are quoted only where they need it', () => {
  assert.equal(quoteArg('--company=company-2'), '--company=company-2');
  assert.equal(quoteArg('C:\\My Apps\\app'), '"C:\\My Apps\\app"');
  assert.equal(quoteArg('a "b"'), '"a \\"b\\""');
  assert.equal(quoteArg('C:\\dir with space\\'), '"C:\\dir with space\\\\"');
  assert.equal(quoteArg(''), '""');
});

test('jump list: one "Companies" category, each company its own start; removed entries stay out; none left: no category', () => {
  const companies = menuCompanies([A, B]);
  const [category] = jumpList(companies, command);
  assert.equal(category?.type, 'custom');
  assert.equal(category?.name, 'Companies');
  assert.deepEqual(category?.items?.map((item) => [item.title, item.program, item.args]), [
    ['Company A', 'C:\\Program Files\\Autark\\Autark.exe', ''],
    ['Company B', 'C:\\Program Files\\Autark\\Autark.exe', '--company=company-2'],
  ], 'the first company starts without a flag, another with its own');
  const dev = jumpList(companies, (args) => ['C:\\e\\electron.exe', ['C:\\My Repo\\app', ...args]])[0]?.items?.[1];
  assert.equal(dev?.args, '"C:\\My Repo\\app" --company=company-2', 'a development start keeps its app path, quoted');
  const removed = [{ type: 'task' as const, program: 'C:\\Program Files\\Autark\\Autark.exe', args: '--company=company-2' }];
  assert.deepEqual(jumpList(companies, command, removed)[0]?.items?.map((item) => item.title), ['Company A']);
  assert.deepEqual(jumpList([companies[1]!], command, removed), []);
});

interface Bench { deps: CompanyMenusDeps; jump: Array<JumpListCategory[] | null>; dock: MenuItemConstructorOptions[][]; tray: MenuItemConstructorOptions[][]; several: boolean[]; logs: string[]; opened: Array<string | null>; setList(list: CompanyEntry[]): void; clock: { now: number } }

function bench(platform: string): Bench {
  let list: CompanyEntry[] = [A, B];
  const b: Bench = {
    jump: [], dock: [], tray: [], several: [], logs: [], opened: [], clock: { now: 1_000_000 },
    setList: (next) => { list = next; },
    deps: undefined as never,
  };
  b.deps = {
    platform,
    list: async () => list,
    command,
    open: (id) => { b.opened.push(id); },
    setJumpList: (categories) => { b.jump.push(categories); return 'ok'; },
    jumpListSettings: () => ({ minItems: 10, removedItems: [] }),
    setDockMenu: (menu) => { b.dock.push(menu as unknown as MenuItemConstructorOptions[]); },
    buildMenu: (template) => template as unknown as Menu,
    setTray: (items) => { b.tray.push(items); },
    onSeveral: (several) => { b.several.push(several); },
    log: (line) => { b.logs.push(line); },
    now: () => b.clock.now,
  };
  return b;
}

test('refresh on Windows: the jump list and the tray; the same list again writes nothing; one company alone clears both', async () => {
  const b = bench('win32');
  const menus = new CompanyMenus(b.deps);
  await menus.refresh();
  assert.equal(b.jump.length, 1);
  assert.deepEqual(b.jump[0]?.[0]?.items?.map((item) => item.title), ['Company A', 'Company B']);
  assert.deepEqual(b.tray[0]?.map((item) => [item.label, item.checked]), [['Company A', true], ['Company B', false]]);
  assert.deepEqual(b.dock, [], 'no dock on Windows');
  assert.deepEqual(b.several, [true]);
  b.tray[0]?.[1]?.click?.(undefined as never, undefined as never, undefined as never);
  assert.deepEqual(b.opened, ['company-2'], 'a tray pick opens that company');
  await menus.refresh();
  assert.equal(b.jump.length, 1, 'unchanged: not written again');
  b.setList([A]);
  await menus.refresh();
  assert.deepEqual(b.jump.at(-1), null, 'one company: the jump list is cleared');
  assert.deepEqual(b.tray.at(-1), []);
  assert.deepEqual(b.several, [true, true, false]);
});

test('refresh on macOS: the dock menu; on Linux only the tray', async () => {
  const mac = bench('darwin');
  await new CompanyMenus(mac.deps).refresh();
  assert.deepEqual(mac.dock[0]?.map((item) => item.label), ['Company A', 'Company B']);
  assert.deepEqual(mac.jump, []);
  const linux = bench('linux');
  await new CompanyMenus(linux.deps).refresh();
  assert.deepEqual([linux.jump, linux.dock], [[], []]);
  assert.equal(linux.tray[0]?.length, 2);
});

test('Electron wiring: a pick on this company shows its window, another starts that company; the dock is optional', async () => {
  const calls: string[] = [];
  const app = {
    setJumpList: (categories: JumpListCategory[] | null) => { calls.push(`jump ${categories?.[0]?.items?.length ?? 0}`); return 'ok'; },
    getJumpListSettings: () => ({ minItems: 10, removedItems: [] }),
  };
  let tray: MenuItemConstructorOptions[] = [];
  const menus = electronCompanyMenus({ app, Menu: { buildFromTemplate: (template) => template as unknown as Menu } }, {
    platform: 'win32', current: 'company-2', list: async () => [entry(null, 'Company A'), entry('company-2', 'Company B', true)], command,
    show: () => { calls.push('show'); }, spawn: (args) => { calls.push(`spawn ${args.join(' ')}`.trim()); },
    setTray: (items) => { tray = items; }, onSeveral: () => {}, log: (line) => { calls.push(line); },
  });
  await menus.refresh();
  for (const item of tray) item.click?.(undefined as never, undefined as never, undefined as never);
  assert.deepEqual(calls, ['jump 2', 'spawn', 'show']);
  const failing = electronCompanyMenus({ app, Menu: { buildFromTemplate: (template) => template as unknown as Menu } }, {
    platform: 'darwin', current: null, list: async () => [A, B], command, show: () => {}, spawn: () => { throw new Error('EACCES'); },
    setTray: (items) => { tray = items; }, onSeveral: () => {}, log: (line) => { calls.push(line); },
  });
  await failing.refresh();
  tray[1]?.click?.(undefined as never, undefined as never, undefined as never);
  assert.match(calls.at(-1) ?? '', /could not start a company: EACCES/);
});
