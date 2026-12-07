// Owner 05.12.2026 (companies side by side): every company on this PC in the lists the system offers – the Windows taskbar
// jump list (category "Companies"), the macOS dock menu, and on every platform the tray menu (Linux's launcher quicklist
// is a static .desktop file and cannot hold companies, so the tray carries them there). A pick on this process's own
// company shows its window; another one starts that company (companies.ts spawnApp) – a running one only shows its window
// through its single-instance lock, beside this one. Each company's process writes the same list (they all read the same
// folders), the last write wins; the jump list stays after a quit, so a pinned taskbar icon starts any company. Entries the
// person removed from the jump list stay out (Windows drops a custom category holding one). The list comes from the
// runtime's companies.list (it names each company from its settings – main reads none). `several` tells desktop.ts to
// name the first company in its title too once there is more than one.
// Owns: the menu entries, the jump list's categories and the refresh. Never: imports electron at runtime (desktop.ts
// passes it in), reads a company's folder or settings, starts a company itself (the `open` it is given does).

import type { JumpListCategory, JumpListItem, JumpListSettings, Menu, MenuItemConstructorOptions } from 'electron';
import { companyMenuName, type CompanyEntry } from '../shared/model/companies.ts';
import { companyArgs } from './companies.ts';

/** One company as the menus show it. */
export interface MenuCompany {
  id: string | null;
  title: string;
  current: boolean;
}

/** The list's entries: each company's menu name (shared names get " 2", " 3" in list order, as the profile menu). */
export function menuCompanies(list: readonly CompanyEntry[]): MenuCompany[] {
  const names = list.map((entry) => companyMenuName(entry.label, entry.folder));
  return list.map((entry, index) => {
    const name = names[index]!;
    const same = names.filter((other) => other === name).length;
    const ordinal = names.slice(0, index + 1).filter((other) => other === name).length;
    return { id: entry.id, title: (same > 1 ? `${name} ${ordinal}` : name).slice(0, 120), current: entry.current };
  });
}

/** One Windows command-line argument, quoted where it needs it (CommandLineToArgvW rules). */
export function quoteArg(arg: string): string {
  if (arg && !/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** What starts a company: [program, args] (companies.ts appCommand). */
export type Command = (args: string[]) => [string, string[]];

/** The jump list: one custom category "Companies", the ones the person removed from it left out. */
export function jumpList(companies: readonly MenuCompany[], command: Command, removed: readonly JumpListItem[] = []): JumpListCategory[] {
  const gone = new Set(removed.map((item) => `${item.program ?? ''}\n${item.args ?? ''}`));
  const items: JumpListItem[] = companies.map((company) => {
    const [program, args] = command(companyArgs(company.id));
    return { type: 'task' as const, title: company.title, description: `Open ${company.title}`, program, args: args.map(quoteArg).join(' '), iconPath: program, iconIndex: 0 };
  }).filter((item) => !gone.has(`${item.program}\n${item.args}`));
  return items.length ? [{ type: 'custom', name: 'Companies', items }] : [];
}

/** Menu items for the dock and the tray: each company, the current one ticked. */
export function companyItems(companies: readonly MenuCompany[], open: (id: string | null) => void): MenuItemConstructorOptions[] {
  return companies.map((company) => ({ label: company.title, type: 'checkbox', checked: company.current, click: () => open(company.id) }));
}

export interface CompanyMenusDeps {
  platform: string;
  list(): Promise<CompanyEntry[]>;
  command: Command;
  open(id: string | null): void;
  /** Windows: app.setJumpList / app.getJumpListSettings. */
  setJumpList?(categories: JumpListCategory[] | null): string;
  jumpListSettings?(): JumpListSettings;
  /** macOS: app.dock.setMenu with Menu.buildFromTemplate. */
  setDockMenu?(menu: Menu): void;
  buildMenu(template: MenuItemConstructorOptions[]): Menu;
  /** The tray's company items (none while there is only one company). */
  setTray(items: MenuItemConstructorOptions[]): void;
  /** More than one company on this PC (titles name the company then), after each refresh. */
  onSeveral(several: boolean): void;
  log(line: string): void;
  now?(): number;
}

/** desktop.ts's wiring: Electron's app and Menu passed in; a pick on `current` shows its window, another starts that company. */
export function electronCompanyMenus(
  electron: { app: { setJumpList(categories: JumpListCategory[] | null): string; getJumpListSettings(): JumpListSettings; dock?: { setMenu(menu: Menu): void } }; Menu: { buildFromTemplate(template: MenuItemConstructorOptions[]): Menu } },
  deps: Pick<CompanyMenusDeps, 'platform' | 'list' | 'command' | 'setTray' | 'onSeveral' | 'log'> & { current: string | null; show(): void; spawn(args: string[]): void },
): CompanyMenus {
  const { app, Menu: menu } = electron;
  return new CompanyMenus({
    ...deps,
    open: (id) => {
      if (id === deps.current) { deps.show(); return; }
      try { deps.spawn(companyArgs(id)); } catch (error) { deps.log(`company menus: could not start a company: ${error instanceof Error ? error.message : 'error'}`); }
    },
    setJumpList: (categories) => app.setJumpList(categories),
    jumpListSettings: () => app.getJumpListSettings(),
    setDockMenu: (built) => app.dock?.setMenu(built),
    buildMenu: (template) => menu.buildFromTemplate(template),
  });
}

/** How often a window's focus asks again at most. */
const FOCUS_REFRESH_MS = 30_000;

export class CompanyMenus {
  private running: Promise<void> | null = null;
  private again = false;
  private last = 0;
  private shown = '';
  private readonly deps: CompanyMenusDeps;

  constructor(deps: CompanyMenusDeps) {
    this.deps = deps;
  }

  /** Reads the list again and writes it where it changed; a call while one runs runs once more after it. */
  refresh(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.last = (this.deps.now ?? Date.now)();
    this.running = this.once().finally(() => {
      this.running = null;
      if (this.again) { this.again = false; void this.refresh(); }
    });
    return this.running;
  }

  /** A window got focus: a refresh at most every 30 s (a company added or renamed elsewhere). */
  focused(): void {
    if ((this.deps.now ?? Date.now)() - this.last >= FOCUS_REFRESH_MS) void this.refresh();
  }

  private async once(): Promise<void> {
    const { deps } = this;
    let list: CompanyEntry[];
    try { list = await deps.list(); } catch (error) { deps.log(`company menus: list not read: ${error instanceof Error ? error.message : 'error'}`); return; }
    const companies = menuCompanies(list);
    const several = companies.length > 1;
    deps.onSeveral(several);
    const key = JSON.stringify(companies);
    if (key === this.shown) return;
    this.shown = key;
    deps.setTray(several ? companyItems(companies, deps.open) : []);
    try {
      if (deps.platform === 'win32' && deps.setJumpList) {
        const removed = deps.jumpListSettings?.().removedItems ?? [];
        const result = deps.setJumpList(several ? jumpList(companies, deps.command, removed) : null);
        if (result !== 'ok') deps.log(`company menus: jump list not set (${result})`);
      }
      if (deps.platform === 'darwin' && deps.setDockMenu) deps.setDockMenu(deps.buildMenu(several ? companyItems(companies, deps.open) : []));
    } catch (error) {
      deps.log(`company menus: not set: ${error instanceof Error ? error.message : 'error'}`);
    }
  }
}
