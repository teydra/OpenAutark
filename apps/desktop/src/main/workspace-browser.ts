// The person's browser: native website tabs (WebContentsView) in one separate persistent session, sandboxed renderers,
// a preload that only holds back passkey windows nobody clicked for (preload/site.ts), no Node, non-web navigation refused. Tabs live in spaces – global (the person's pane), one per chat (its
// area beside the messages) and one per agent (its area on the agent page) – all in this one session, so a login the person makes in one tab holds in every space. Each
// space shows one tab on its slot (workspace-shown.ts): the pane and a chat's area show pages at the same time.
// <data>/side-tabs.json keeps the spaces; main owns it and re-reads it when an AI or an editor changes it (workspace-tabs.ts).
// Memory (workspace-discard.ts): a page hidden 20 min goes, at most MAX_LIVE stay loaded, memory relief takes those out of sight; a tab not loaded loads when
// shown or used. A page an agent uses unseen lives on the host (workspace-host.ts), and so does one the person watches from another PC or a phone (B-076) – also when
// its slot's window is minimized or hidden, or it is lent to that watcher (workspace-lent.ts) – until that watch ends (sideRelease). Find, sound, zoom, history, DevTools,
// focus, page shortcuts and the app's theme for sites: workspace-chrome.ts; permissions and downloads: workspace-session.ts; page menu and closed tabs: their own files. Agents work here
// through main/side-driver (sideTabs, sideContents, sideOpen, sideKeep, sideClose, sideRelease); a tab an agent opens carries the agent
// and the chat (`opener`), and so do the pages it opens; an agent's page is its preview tab in that space until the person
// uses it or keeps it (workspace-marks.ts). Secure mode's guard on a tab an agent drives: workspace-guard.ts.
// Owns: tab lifetime, events, viewport and trusted IPC. Never: reads page content (except a picture for Send page to
// chat), cookies or tokens, or grants runtime ports.

import { Menu, clipboard, ipcMain, nativeTheme, session, shell, WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { GLOBAL_SPACE, WORKSPACE_BROWSER, browserUrl, type BrowserBounds, type PageOpener, type WorkspaceBrowserCommand, type WorkspaceBrowserPage } from '../shared/api/workspace-browser.ts';
import { trusted } from './ipc.ts';
import { captureTab } from './workspace-capture.ts';
import { PageHost } from './workspace-host.ts';
import { LentPages } from './workspace-lent.ts';
import { livePage, watchPageClose } from './workspace-live.ts';
import { MAX_TABS, PersonalTabs, watchTabsFile } from './workspace-tabs.ts';
import { WorkspaceSession } from './workspace-session.ts';
import { CHROME_ACTIONS, TabChrome, colorScheme, type ChromeCommand } from './workspace-chrome.ts';
import { browserCommand, tabId } from './workspace-commands.ts';
import { DiscardTimer, LiveTabs, discardAfter } from './workspace-discard.ts';
import { faviconData } from './workspace-favicon.ts';
import { attachPageMenu } from './workspace-page-menu.ts';
import { ClosedTabs } from './workspace-tab-memory.ts';
import { ShownTabs, fit } from './workspace-shown.ts';
import { TabMarks } from './workspace-marks.ts';
import { TabGuards, type TabGuardHooks } from './workspace-guard.ts';
import { askInBox } from './box-window.ts';

interface Tab { view: WebContentsView; error?: string; favicon?: string; iconAsk: number; closing?: boolean }

export interface WorkspaceBrowserOptions {
  tabsFile?: string; // <data>/side-tabs.json
  /** The flat list it replaces, moved over once. */
  oldTabsFile?: string;
  /** <data>/browser-history.json and <data>/workspace-zoom.json (without them both last until the app closes). */
  historyFile?: string; zoomFile?: string;
  /** <workspace>/downloads/personal (without it downloads are refused). */
  downloadsDir?: string;
  /** How long a hidden tab keeps its page (memory saver). */
  discardMs?: number;
  /** A tab's page was made (its contents) or is gone (null) – main/side-driver watches it for agents. */
  onTab?(id: string, contents: WebContents | null): void;
  keep?(id: string): boolean; // B-076: someone watches the page from another PC or a phone – it stays loaded
  pick?(id: string, on: boolean): void; // B-081: the Pin button – main/side-driver switches the tab's picker (workspace-chrome.ts)
  sitePreload?: string; // app/site.cjs (preload/site.ts)
  guard?: TabGuardHooks; // 25.11.2026: Secure mode's guard on a tab an agent drives (workspace-guard.ts)
}

export class WorkspaceBrowser {
  private tabs = new Map<string, Tab>();
  private readonly slots = new ShownTabs();
  private owner: BrowserWindow | null = null;
  private readonly host = new PageHost((id) => { if (!this.watched?.(id)) { this.lent.lend(id, false); this.fromHost(id); } }); // a watched page stays until its watch ends (sideRelease)
  private readonly lent = new LentPages({ painted: (id) => !this.host.has(id) && this.slots.painted(id, this.owner), back: (id) => this.again(id),
    take: (id) => { const tab = this.tabs.get(id); if (!livePage(tab) || !tab || tab.error) return false; this.host.take(id, tab.view); return true; } });
  private ended = false;
  private readonly live = new LiveTabs({ loaded: () => [...this.tabs.keys()], keep: (id) => this.keepLoaded(id),
    inUse: (id) => this.slots.isShown(id) || this.host.has(id), discard: (id) => this.discard(id) });
  private getWindow: () => BrowserWindow | null;
  private browserSession = session.fromPartition('persist:workspace-browser');
  private readonly saved: PersonalTabs;
  private readonly rules: WorkspaceSession;
  private readonly chrome: TabChrome;
  private readonly discards: DiscardTimer;
  /** A discarded tab's title (shown until it loads again). */
  private readonly parked = new Map<string, string>();
  /** Background tabs, openers and agents' preview tabs. */
  private readonly marks = new TabMarks();
  private readonly closedTabs = new ClosedTabs();
  /** The space whose next shown tab gets the keyboard (the page there that had it went). */
  private focusNext: string | null = null;
  private readonly onTab: WorkspaceBrowserOptions['onTab'];
  private readonly watched: WorkspaceBrowserOptions['keep']; private readonly guard: TabGuards; private readonly sitePreload: string | undefined;

  constructor(getWindow: () => BrowserWindow | null, options: WorkspaceBrowserOptions = {}) {
    this.getWindow = getWindow;
    this.onTab = options.onTab; this.watched = options.keep; this.sitePreload = options.sitePreload; this.guard = new TabGuards(options.guard);
    this.saved = new PersonalTabs({ file: options.tabsFile, oldFile: options.oldTabsFile });
    if (options.tabsFile) watchTabsFile(options.tabsFile, () => this.fileChanged());
    this.rules = new WorkspaceSession(this.browserSession, { tabOf: (contents) => this.idOf(contents), changed: () => this.publish() },
      { downloadsDir: options.downloadsDir, reveal: (file) => shell.showItemInFolder(file), ask: askInBox });
    this.chrome = new TabChrome({
      window: () => this.getWindow(), publish: () => this.publish(),
      mainKey: (id, action) => { try { this.command(action === 'reopen' ? { action, space: this.saved.spaceOf(id) } : { action, id }); } catch { /* the tab went meanwhile */ } },
      agentTab: (id) => Boolean(this.marks.opener(id) ?? this.saved.byOf(id)),
      pick: options.pick,
    }, { historyFile: options.historyFile, zoomFile: options.zoomFile });
    this.discards = new DiscardTimer({
      after: discardAfter(options.discardMs), now: Date.now, set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      keep: (id) => this.keepLoaded(id), discard: (id) => this.discard(id),
    });
    this.browserSession.webRequest.onBeforeRequest({ urls: ['*://*/*', 'file://*/*', 'app://*/*', 'wf-sandbox://*/*'] }, (details, callback) => {
      callback({ cancel: !/^https?:\/\//i.test(details.url) });
    });
    const handle = <T>(channel: string, run: (...args: unknown[]) => T | Promise<T>) => ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!trusted(event, this.getWindow()?.webContents.id ?? null)) return { ok: false, error: { code: 'forbidden', message: 'Untrusted request.' } };
      try { return { ok: true, value: await run(...args) }; }
      catch (error) { return { ok: false, error: { code: 'bad_request', message: error instanceof Error ? error.message : 'Could not update the browser.' } }; }
    });
    nativeTheme.on('updated', () => { for (const tab of this.tabs.values()) { const page = livePage(tab); if (page) this.scheme(page); } });
    handle(WORKSPACE_BROWSER.command, (value) => { const command = browserCommand(value); this.guard.person(command); return this.command(command); });
    handle(WORKSPACE_BROWSER.capture, (id) => captureTab(tabId(id), this.tabs.get(tabId(id))));
    handle(WORKSPACE_BROWSER.layout, () => this.saved.layout());
    handle(WORKSPACE_BROWSER.history, (request) => this.chrome.historyRequest(request));
  }

  /** Tabs the memory saver leaves loaded: shown (or last, workspace-shown.ts), playing sound, muted (a new page would forget it), DevTools open, downloading, or watched (B-076). */
  private keepLoaded(id: string): boolean {
    const contents = livePage(this.tabs.get(id));
    if (!contents) return false;
    return this.slots.kept(id) || contents.isCurrentlyAudible() || contents.isAudioMuted() || contents.isDevToolsOpened() || this.rules.busy(id) || Boolean(this.watched?.(id));
  }

  /** The memory saver: the page goes, its address and title stay; it loads when shown. True when it went (no time runs for it then). */
  private discard(id: string): boolean {
    const tab = this.tabs.get(id);
    const contents = livePage(tab);
    if (!tab || !contents || !/^https?:\/\//i.test(contents.getURL())) return false;
    this.parked.set(id, contents.getTitle());
    this.saved.discard(id, contents.getURL());
    this.chrome.closed(id); this.discards.shown(id);
    this.drop(id, tab);
    this.publish();
    return true;
  }

  /** 08.12.2026 memory relief (host op 'memory.relieve'): the pages out of sight go now (workspace-discard.ts); how many went. */
  relieve(): number { return this.live.relieve(); }

  /** A tab's view leaves its window and its page closes. */
  private drop(id: string, tab: Tab): void {
    try { if (!this.host.has(id)) this.owner?.contentView.removeChildView(tab.view); this.host.forget(id, tab.view); } catch { /* the view left with its page */ }
    tab.closing = true; livePage(tab)?.close(); // closing: the 'destroyed' event (create) must neither close the tab again nor forget the memory saver's address
    this.tabs.delete(id); this.live.gone(id); this.lent.clear(id);
  }

  /** The page leaves the host: into the app window when there is one. */
  private fromHost(id: string): void {
    const tab = this.tabs.get(id);
    if (tab) this.host.release(id, tab.view, this.getWindow() ? this.attachWindow() : null);
  }

  /** side-tabs.json changed from outside: its tabs and panels are what counts now. */
  private fileChanged(): void {
    const changes = this.saved.reload();
    if (!changes) return;
    this.getWindow()?.webContents.send(WORKSPACE_BROWSER.layoutChanged, this.saved.layout()); // first: a page list hearing of the closes below would make the window send its old layout back
    for (const id of changes.closed) try { this.command({ action: 'close', id }); } catch { /* it went meanwhile */ }
    for (const { id, url } of changes.navigate) void this.tabs.get(id)?.view.webContents.loadURL(url).catch(() => {});
    this.publish();
  }

  /** The page's prefers-color-scheme as the app's theme (workspace-chrome.ts). */
  private scheme(contents: WebContents): void { colorScheme(contents, nativeTheme.shouldUseDarkColors); }

  private idOf(contents: WebContents | null | undefined): string | undefined {
    return contents ? [...this.tabs].find(([, tab]) => tab.view.webContents === contents)?.[0] : undefined;
  }

  private list(): WorkspaceBrowserPage[] {
    const pages: WorkspaceBrowserPage[] = [];
    for (const id of this.saved.ids()) {
      const space = this.saved.spaceOf(id);
      const opener = this.openerOf(id, space);
      const tab = this.tabs.get(id);
      if (!tab) {
        const url = this.saved.restoredUrl(id);
        if (url) pages.push({ id, space, url, title: this.parked.get(id) ?? '', loading: false, back: false, forward: false, restored: true, ...this.marks.page(id), ...(opener ? { opener } : {}), ...this.taken(id) });
        continue;
      }
      const contents = livePage(tab); if (!contents) continue; // a page that closed itself leaves no entry
      pages.push({
        id, space, url: contents.getURL(), title: contents.getTitle(), loading: contents.isLoading(), back: contents.navigationHistory.canGoBack(), forward: contents.navigationHistory.canGoForward(),
        ...(tab.error ? { error: tab.error } : {}), ...(tab.favicon ? { favicon: tab.favicon } : {}), ...this.rules.extras(id), ...this.chrome.extras(id, contents),
        ...this.marks.page(id), ...(opener ? { opener } : {}), ...this.taken(id),
      });
    }
    return pages;
  }

  private taken(id: string): { used?: true } { return this.saved.usedOf(id) ? { used: true } : {}; }

  /** Who opened a tab: known while the app runs; after a restart the file's `by` and its space say it. */
  private openerOf(id: string, space: string): PageOpener | undefined {
    const known = this.marks.opener(id);
    if (known) return known;
    const by = this.saved.byOf(id);
    return by ? { agentId: by, agentName: '', ...(space.startsWith('chat:') ? { chatId: space.slice(5) } : {}) } : undefined;
  }

  /** Live tabs' current addresses (for saving). */
  private addresses(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [id, tab] of this.tabs) { const page = livePage(tab); if (page) out.set(id, page.getURL()); }
    return out;
  }

  private publish(): void {
    if (this.ended) return; // the pages closed for the quit: the window keeps its list and the file what dispose saved
    this.saved.save(this.addresses()); // only when order or addresses changed (workspace-tabs.ts)
    this.getWindow()?.webContents.send(WORKSPACE_BROWSER.changed, this.list());
  }

  private attachWindow(): BrowserWindow {
    const window = this.getWindow();
    if (!window) throw new Error('The window is closed.');
    if (this.owner !== window) {
      this.owner = window;
      for (const [id, tab] of this.tabs) if (!this.host.has(id) && livePage(tab)) { window.contentView.addChildView(tab.view); tab.view.setVisible(false); } // pages that waited without a window
      window.once('closed', () => this.windowGone());
      window.on('restore', () => this.backFromHost()); window.on('show', () => this.backFromHost()); window.on('focus', () => this.backFromHost()); // B-076: on screen again, or somebody is here
      // Hide before resize/reload so native content never covers newly positioned UI.
      window.on('resize', () => this.hide());
      window.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) this.hide(); });
    }
    return window;
  }

  /** The page's icon, read through the tab's own session; an older answer never overwrites a newer one. */
  private async icon(tab: Tab, urls: string[]): Promise<void> {
    const ask = ++tab.iconAsk;
    const data = await faviconData(this.browserSession, urls);
    if (ask === tab.iconAsk && livePage(tab) && data !== tab.favicon) { tab.favicon = data; this.publish(); }
  }

  private create(id: string, space: string = this.saved.spaceOf(id), by?: string): Tab {
    if (!this.saved.ids().includes(id) && this.saved.sizeOf(space) >= MAX_TABS) throw new Error('Close a browser tab before opening another.');
    const view = new WebContentsView({ webPreferences: {
      session: this.browserSession, sandbox: false, contextIsolation: true, nodeIntegration: false,
      ...(this.sitePreload ? { preload: this.sitePreload } : {}), nodeIntegrationInSubFrames: true, // with nodeIntegration off: only the preload, in a page's frames too
      webSecurity: true, webviewTag: false, safeDialogs: true,
      navigateOnDragDrop: false, backgroundThrottling: true,
    } });
    const tab: Tab = { view, iconAsk: 0 };
    this.tabs.set(id, tab);
    this.saved.shown(id, space, by);
    if (this.getWindow()) this.attachWindow().contentView.addChildView(view); // without a window an agent asked for it: it goes to the host at its first use
    view.setBounds(this.slots.boundsFor(space));
    view.setVisible(false);
    const contents = view.webContents;
    this.scheme(contents);
    this.chrome.attach(id, contents); // before the listeners below, so their publish carries its state
    const resetCloseUrl = watchPageClose(contents, () => !tab.closing && this.tabs.get(id) === tab,
      (page) => this.onTab?.(id, page), (url) => this.command({ action: 'close', id }, url));
    this.parked.delete(id);
    const allow = (url: string) => { try { return /^https?:\/\//i.test(url) && Boolean(new URL(browserUrl(url)).host); } catch { return false; } };
    contents.on('will-navigate', (event, url) => { if (!allow(url)) event.preventDefault(); });
    contents.on('will-frame-navigate', event => { if (!allow(event.url) && event.url !== 'about:blank') event.preventDefault(); });
    contents.on('will-redirect', (event, url) => { if (!allow(url)) event.preventDefault(); });
    contents.setWindowOpenHandler(({ url, disposition }) => {
      // in the background on a Ctrl / middle click or from a page the person does not look at; an agent's page passes its opener (and its Secure-mode guard) on
      const theirs = this.saved.usedOf(id) || (disposition === 'background-tab' && this.slots.isShown(id)); // the person's own Ctrl / middle click
      if (allow(url)) this.guard.opening(id, url, () => { const child = this.openTab(url, this.saved.spaceOf(id), disposition !== 'background-tab' && this.slots.isShown(id), this.marks.opener(id)); if (theirs && this.saved.use(child)) this.publish(); });
      return { action: 'deny' };
    });
    attachPageMenu(contents, { window: () => this.getWindow(), openLink: (url) => this.openLink(url, this.saved.spaceOf(id)), electron: { Menu, clipboard } });
    contents.on('did-start-loading', () => {
      tab.error = undefined;
      this.again(id);
      this.publish();
    });
    contents.on('did-stop-loading', () => { this.saved.landed(id); this.publish(); }); // landed: committed, failed or stopped – the page's own address is saved again
    contents.on('did-navigate', () => { resetCloseUrl(); tab.favicon = undefined; tab.iconAsk++; this.saved.landed(id); this.publish(); }); // another page: its own icon follows
    contents.on('did-navigate-in-page', (_event, _url, main) => { if (main) resetCloseUrl(); this.saved.landed(id); this.publish(); });
    contents.on('page-title-updated', () => this.publish());
    contents.on('page-favicon-updated', (_event, favicons) => { void this.icon(tab, favicons); });
    contents.on('did-fail-load', (_event, code, _description, _url, main) => {
      if (!main || code === -3) return;
      tab.error = 'This page could not be loaded. Check the address or try again.';
      this.saved.landed(id);
      if (this.slots.isShown(id) && !this.host.has(id)) view.setVisible(false);
      this.publish();
    });
    contents.on('render-process-gone', () => { tab.error = 'This page stopped responding. Reload to try again.'; view.setVisible(false); this.publish(); });
    if (!this.slots.isShown(id)) this.discards.hidden(id);
    this.live.used(id);
    return tab;
  }

  /** Takes `id` off its slot, or every tab (no id: the window resizes or reloads, so native content never covers newly placed UI). */
  private hide(id?: string): void {
    for (const off of this.slots.hide(id)) {
      const tab = this.tabs.get(off);
      const page = livePage(tab); if (!tab || !page || this.host.has(off)) continue;
      if (page.isFocused()) this.focusNext = this.saved.spaceOf(off); // the tab shown next there gets the keyboard
      tab.view.setVisible(false);
    }
  }

  /** `id` on its space's slot: it takes the place of the tab that space showed, the other spaces keep theirs. */
  private place(id: string, bounds: BrowserBounds): void {
    const space = this.saved.spaceOf(id);
    const before = this.tabs.get(this.slots.shownIn(space) ?? '');
    const typing = this.focusNext === space || Boolean(before && before !== this.tabs.get(id) && livePage(before)?.isFocused());
    const [width, height] = this.attachWindow().getContentSize();
    this.slots.show(space, id, fit(bounds, width, height));
    if (this.focusNext === space) this.focusNext = null;
    this.live.used(id);
    const shown = this.tabs.get(id);
    if (this.lent.stays(id, before !== shown)) shown?.view.setVisible(true); else this.fromHost(id); // shown: back in the window, unless it is lent
    if (this.marks.shown(id)) this.publish(); // shown: no background tab any more
    this.slots.arrange([...this.tabs].filter(([key, tab]) => livePage(tab) && !this.host.has(key)), (key, shown) => { if (shown) this.discards.shown(key); else this.discards.hidden(key); });
    if (typing && shown && !shown.error && !this.host.has(id)) livePage(shown)?.focus(); // keyboard tab switches keep typing in pages
  }

  /** A shown tab back on its slot (its page started loading again, or was reloaded after a failure). */
  private again(id: string): void { if (this.slots.isShown(id)) this.place(id, this.slots.boundsFor(this.saved.spaceOf(id))); }
  /** The window is on screen again: a shown tab a watcher woke on the host while it was minimized or hidden comes back, and so does a lent one. */
  private backFromHost(): void { this.lent.clear(); for (const id of [...this.tabs.keys()]) if (this.slots.isShown(id) && this.host.has(id)) this.again(id); }

  /** A restored or discarded tab is loaded the first time it is shown or used. */
  private wake(id: string): Tab | undefined {
    const live = this.tabs.get(id);
    if (live) return live;
    const url = this.saved.restoredUrl(id);
    if (!url) return undefined;
    const tab = this.create(id);
    void tab.view.webContents.loadURL(url).catch(() => {}); // did-fail-load publishes the visible failure
    return tab;
  }

  private command(command: WorkspaceBrowserCommand, selfClosedUrl?: string): WorkspaceBrowserPage[] {
    if (this.getWindow()) this.attachWindow();
    if (command.action === 'list') return this.list();
    if (command.action === 'layout') { this.saved.setLayout(command.spaces); this.saved.save(this.addresses()); return this.list(); }
    if (command.action === 'show') { if (this.wake(command.id)) this.place(command.id, command.bounds); return this.list(); }
    if (command.action === 'hide') { this.hide(command.id); return this.list(); }
    if (command.action === 'keep') { this.sideKeep(command.id); return this.list(); }
    if (command.action === 'reveal') { this.rules.reveal(command.id); return this.list(); }
    if (command.action === 'open') {
      const url = new URL(browserUrl(command.url)).href;
      if (this.saved.ids().includes(command.id)) { this.marks.keep(command.id); this.saved.use(command.id); } // the person's own address in a preview tab: it stays
      this.load(command.id, url, command.space ?? this.saved.spaceOf(command.id));
      return this.list();
    }
    if (command.action === 'reopen') {
      const last = this.closedTabs.pop(command.space);
      if (last) this.command({ action: 'open', id: `web-${crypto.randomUUID()}`, url: last.url, space: last.space }); // a new tab that takes the selection
      return this.list();
    }
    if (command.action === 'close') {
      const live = this.tabs.get(command.id)?.view.webContents;
      const address = live && !live.isDestroyed() ? live.getURL() : selfClosedUrl ?? this.saved.restoredUrl(command.id);
      if (address) this.closedTabs.push({ url: address, space: this.saved.spaceOf(command.id) });
      if (live && !live.isDestroyed() && live.isFocused()) this.focusNext = this.saved.spaceOf(command.id); // the tab shown next there gets the keyboard
      this.parked.delete(command.id); this.marks.closed(command.id);
      this.discards.shown(command.id); this.chrome.closed(command.id); this.rules.closed(command.id);
      const tab = this.tabs.get(command.id);
      if (tab) this.drop(command.id, tab);
      this.saved.closed(command.id);
      this.slots.hide(command.id);
      this.publish();
      return this.list();
    }
    const tab = this.wake(command.id);
    const contents = livePage(tab);
    if (!tab || !contents) return this.list();
    if (command.action === 'back' || command.action === 'forward' || command.action === 'reload') this.sideKeep(command.id); // the person's own step in it: theirs now
    if (command.action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
    else if (command.action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
    else if (command.action === 'reload') {
      tab.error = undefined;
      contents.reload();
      this.again(command.id);
    } else if (command.action === 'stop') contents.stop();
    else if (CHROME_ACTIONS.has(command.action)) this.chrome.command(command.id, contents, command as ChromeCommand);
    this.publish();
    return this.list();
  }

  // Agents reach these tabs only through main/side-driver (driver.ts SideTabsLike): the tab list with the space's shown
  // tab now (`active`) and the one side-tabs.json names (`last`), a tab's page (a restored one loads; an agent's use
  // restarts the memory saver's time), a page opened as an agent's tab in a space (in the background unless `show`; its
  // preview tab there unless `newTab`), the person's use of a tab (it stays), closing.
  sideTabs(space: string = GLOBAL_SPACE): { pages: WorkspaceBrowserPage[]; active: string | null; last: string | null } { return { pages: this.list(), active: this.slots.shownIn(space), last: this.saved.shownOf(space) ?? null }; }
  sideContents(id: string, watcher = false): WebContents | undefined {
    if (this.ended) return undefined;
    const tab = this.wake(id), page = livePage(tab); if (!tab || !page) return undefined;
    if (!this.slots.painted(id, this.owner)) { this.discards.shown(id); this.discards.hidden(id); this.host.take(id, tab.view); } // place() brings it back
    if (!watcher) this.host.touch(id); // an agent's use; a watcher's page goes back when the watch ends (sideRelease)
    this.live.used(id);
    return page;
  }
  /** B-076: nobody watches `id` from another PC or a phone any more: off the host, unless an agent used it lately. */
  sideRelease(id: string): void { this.lent.lend(id, false); if (this.host.has(id) && !this.host.usedLately(id)) this.fromHost(id); }
  sideSize(id: string, box?: { width: number; height: number }): boolean { return this.host.size(id, box); } // B-081: the watcher's box
  sideLend(id: string, on: boolean): boolean { return !this.ended && this.lent.lend(id, on); }
  sideOpen(url: string, opener: PageOpener, show = false, space: string = GLOBAL_SPACE, newTab = false): string {
    const preview = newTab ? undefined : this.marks.previewOf(opener.agentId, (id) => this.saved.spaceOf(id) === space);
    if (preview && (!show || this.slots.shownIn(space) === preview)) { this.load(preview, new URL(browserUrl(url)).href, space); return preview; }
    const id = this.openTab(url, space, show, opener, !newTab);
    if (preview) { if (this.watched?.(preview)) this.marks.keep(preview); else this.command({ action: 'close', id: preview }); } // shown at once: the new tab replaces the preview, unless someone watches that one
    return id;
  }
  sideShown(id: string, orWatched?: boolean): boolean { return this.slots.painted(id, this.owner) || Boolean(orWatched && this.watched?.(id)); }
  sideKeep(id: string, theirs?: false): void { const kept = this.marks.keep(id), used = theirs !== false && this.saved.use(id); if (kept || used) this.publish(); }
  sideClose(id: string): void { this.command({ action: 'close', id }); }
  sidePicked(id: string, pick: Parameters<TabChrome['picked']>[2]): void { this.chrome.picked(id, livePage(this.tabs.get(id)), pick); } // B-081: a pin, or the picker ended

  /** A new tab of `space` at `url`, its id: in the background unless `show` (the tabs shown stay shown), with the agent that opened it. */
  private openTab(url: string, space: string, show: boolean, opener?: PageOpener, preview = false): string {
    const id = `web-${crypto.randomUUID()}`;
    this.marks.opened(id, show, opener, preview);
    try { this.command({ action: 'open', id, url, space }); } catch (error) { this.marks.closed(id); throw error; }
    return id;
  }

  /** Loads `url` (a checked address) in tab `id` of `space`; a tab without a page gets one. */
  private load(id: string, url: string, space: string): void {
    const tab = this.tabs.get(id) ?? this.create(id, space, this.marks.opener(id)?.agentId);
    tab.error = undefined;
    this.guard.load(id, tab.view.webContents, url, (why) => { tab.error = why; this.publish(); }); // Secure mode's guard first; did-fail-load publishes a failure
    this.publish();
  }

  /** The page menu's Open link in new tab: a background tab (it takes no selection). */
  private openLink(url: string, space: string): void { try { this.openTab(url, space, false); } catch { /* the space is full */ } }

  /** The app quits: every page closes, so no host window keeps the quit from ending; the file keeps what it holds. */
  dispose(): void {
    this.ended = true;
    this.chrome.history.flush();
    this.saved.save(this.addresses());
    for (const [id, tab] of [...this.tabs]) { this.discards.shown(id); this.chrome.closed(id); this.rules.closed(id); this.drop(id, tab); }
  }

  /** The window went: the pages agents use stay on the host; the others wait as entries (a new window shows them, they load when shown or used). */
  private windowGone(): void {
    const working = new Set([...this.tabs.keys()].filter((id) => this.host.working(id) || Boolean(this.watched?.(id)))); // a watched page keeps its state
    this.saved.park(this.addresses(), working);
    this.owner = null; this.slots.clear(); this.lent.clear();
    for (const [id, tab] of [...this.tabs]) {
      if (working.has(id) && livePage(tab)) {
        this.host.take(id, tab.view); // the tab the person looked at, too, when an agent was using it
        this.discards.hidden(id); // out of sight now: the memory saver's time runs
        continue;
      }
      this.rules.closed(id); this.chrome.closed(id); this.discards.shown(id);
      this.drop(id, tab);
    }
  }
}
