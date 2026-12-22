// The live view of one agent's own browser, used by Team's agent browser view (team/AgentBrowser.tsx) and
// inline in a browser agent's confirm to-do (tasks/BrowserTodo.tsx): the agent's active tab (frames at most
// twice a second, only while this view is shown and the window is not hidden), the tab list, back / forward /
// reload, an address field and – on the PC – Show window / Hide window for the real window. The picture is an input
// surface wherever the person may use the browser (BrowserSurface.tsx): 2.1.93 (owner 21.12.2026) using it is taking
// it over – the first click, tap, wheel turn or key takes the browser over and reaches the page; Take over does it
// without an input; until then the status line says that a click (a tap) pauses the agent. Hand back returns it and
// wakes the agent. Inline in a to-do (`inList`) the card sits in a list that scrolls: there a wheel turn or swipe over the
// picture scrolls the list until the person has the browser, and Zoom waits for the takeover (review of PR 918). Where
// a switch keeps the person from using it, the status line says so in one line. With `openAt` a closed browser offers Open browser again, taken over at that
// address. Phones pull frames (browser.pull); on a touch screen the view offers Type (BrowserKeys.tsx) and Zoom / Fit.
// Named cursors lie over the picture (PointerLayer.tsx).
// Owns: the shared feed subscription per view, the toolbar, the takeover controls and the view.
// 21.11.2026: an agent that runs on another of the person's PCs is pulled through this PC from there (the runtime sends
// the pulls on – devices/browser-view.ts); its real window stays on that PC.
// Never: runs a feed of its own (browser-feed.ts), keeps watching while nothing is shown, or
// keeps what the person types.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PULL_DEFAULT_BYTES, PULL_WAIT_MAX_MS, type BrowserSteer, type BrowserViewState } from '../../shared/model/browser.ts';
import { fullDate, time } from '../lib/format.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { HTTPS_NOTE, blockedNote, can, isOwner } from '../lib/session.ts';
import { agentName, agents } from '../lib/store.ts';
import { useDevices } from '../lib/devices.ts';
import { runsOn } from '../team/runs-on.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Icon, IconButton, Menu, Spinner } from '../lib/ui.tsx';
import { createBrowserFeed } from './browser-feed.ts';
import type { BrowserFeedView } from './browser-feed.ts';
import { BrowserSurface } from './BrowserSurface.tsx';
import { PointerLayer } from './PointerLayer.tsx';
import { addressFocus } from './pages.ts';

const PULL = { maxBytes: PULL_DEFAULT_BYTES, waitMs: PULL_WAIT_MAX_MS };

const feed = createBrowserFeed({
  subscribe: (agentId) => rpc.call('browser.subscribe', { agentId }),
  unsubscribe: (agentId) => rpc.call('browser.unsubscribe', { agentId }),
  onState: (listener) => rpc.on('browser.view', listener),
  onFrame: (listener) => rpc.on('browser.frame', listener),
  onOpen: (listener) => rpc.onOpen(listener),
  errorText,
  pulls: (agentId) => !isOwner() || elsewhere(agentId),
  pull: (agentId, after) => rpc.call('browser.pull', { agentId, after, ...PULL }),
  pullPart: (agentId, at, index) => rpc.call('browser.pullPart', { agentId, at, index }),
});

/** The agent runs on another of my PCs: its browser is there, this view pulls it through this PC. */
function elsewhere(agentId: string): boolean {
  const agent = agents.value.find((entry) => entry.id === agentId);
  return Boolean(agent && runsOn(agent)?.here === false);
}

/** A touch screen (the takeover then offers Type and Zoom). */
export function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(pointer: coarse)');
    const update = () => setCoarse(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return coarse;
}

export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

/** The shared feed of the agent's browser, subscribed while `watching`; the last frame stays (as paused) while not. */
function useBrowserView(agentId: string, watching: boolean): BrowserFeedView {
  const [view, setView] = useState<BrowserFeedView>({ state: null, frame: null, error: null });
  useDevices();
  const away = elsewhere(agentId); // a move to or from another PC subscribes again, the other way
  useEffect(() => { setView({ state: null, frame: null, error: null }); }, [agentId]);
  useEffect(() => {
    if (!watching) return;
    return feed.subscribe(agentId, setView);
  }, [agentId, watching, away]);
  return view;
}

export function Address(props: { url: string; disabled: boolean; onGo: (url: string) => void; focusSpace?: string }) {
  const [draft, setDraft] = useState(props.url);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!editing) setDraft(props.url); }, [props.url, editing]);
  // Ctrl+L in a remote website tab (pane-shortcuts.ts): this row's field takes the keyboard, its text selected.
  const asked = addressFocus.value;
  const seen = useRef(asked.ask);
  useEffect(() => {
    if (props.focusSpace === undefined || asked.space !== props.focusSpace || asked.ask === seen.current) return;
    seen.current = asked.ask;
    input.current?.focus();
    input.current?.select();
  }, [asked, props.focusSpace]);
  const submit = (event: Event) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    props.onGo(value);
    setEditing(false);
    (event.currentTarget as HTMLFormElement).querySelector('input')?.blur();
  };
  // the field and Go (display: contents – both are cells of the toolbar row)
  return (
    <form class="browser-live-address" onSubmit={submit}>
      <span class="browser-live-field">
        <input ref={input} class="browser-live-input" type="text" aria-label="Address" placeholder={props.disabled ? '' : 'Enter URL'} spellcheck={false} autocomplete="off"
          value={draft} disabled={props.disabled}
          onFocus={() => setEditing(true)} onBlur={() => setEditing(false)}
          onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)} />
      </span>
      <IconButton type="submit" icon="arrow-right" label="Go to website" size="small" disabled={props.disabled} />
    </form>
  );
}

function tabLabel(tab: BrowserViewState['tabs'][number]): string {
  if (tab.title) return tab.title;
  try { return new URL(tab.url).hostname || tab.url; } catch { return tab.url || 'New tab'; }
}

function Placeholder(props: { state: BrowserViewState | null; name: string; reopen: boolean }) {
  const { state, name } = props;
  if (state && !state.open) {
    return <div class="browser-live-empty"><Icon name="globe" size={24} /><p>{name}'s browser is not open. {props.reopen ? 'Open it again to use it here.' : `It opens when ${name} starts browsing.`}</p></div>;
  }
  return <Spinner size={18} />;
}

/** The agent's own tabs: a menu cell in the toolbar; choosing one steers the browser to it. */
function AgentTabs(props: { tabs: BrowserViewState['tabs']; onChoose: (tab: string) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { tabs } = props;
  return (
    <span class="browser-live-tabs">
      <IconButton icon="caret-down" label={tabs.length ? `Tabs, ${tabs.length} open` : 'Tabs'} title="Tabs" size="small" disabled={!tabs.length}
        pressed={anchor !== null} aria-haspopup="menu" aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget as HTMLElement)} />
      {tabs.length > 0 && <span class="browser-live-tabs-count tabular" aria-hidden="true">{tabs.length}</span>}
      <Menu anchor={anchor} open={anchor !== null && tabs.length > 0} onClose={() => setAnchor(null)} placement="bottom-end" label="Tabs"
        sections={[{ items: tabs.map((tab) => ({ label: tabLabel(tab), checked: tab.active, onSelect: () => { if (!tab.active) props.onChoose(tab.tab); } })) }]} />
    </span>
  );
}

/** Take over / Hand back (browser.takeover); the agent is woken on Hand back. */
export function setTakeover(agentId: string, on: boolean, extra: { url?: string; wake?: boolean } = {}): Promise<BrowserViewState> {
  return rpc.call('browser.takeover', { agentId, on, ...extra });
}

/** Both labels of a two-state button in one cell (workspace-chrome.css .workspace-swap): the box never changes; only the shown one is named. */
function SwapLabel(props: { on: boolean; off: string; onLabel: string }) {
  return <span class="workspace-swap"><span aria-hidden={props.on ? 'true' : undefined}>{props.off}</span><span aria-hidden={props.on ? undefined : 'true'}>{props.onLabel}</span></span>;
}

/** `openAt`: a closed browser offers Open browser (taken over) at it; `trail`: a cell at the toolbar's end (the side pane's
 *  menu); `inList`: the view sits in a list that scrolls (a to-do card) – scrolling over the picture is the list's until
 *  the person has the browser, a click or tap still takes it over (review of PR 918). */
export function BrowserLive(props: { agentId: string; openAt?: string; trail?: ComponentChildren; inList?: boolean }) {
  const { agentId } = props;
  const visible = useDocumentVisible();
  const { state, frame, error } = useBrowserView(agentId, visible);
  const [inputError, setInputError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const keys = useRef<HTMLInputElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const touch = useCoarsePointer();
  const takeover = state?.takeover;
  useEffect(() => { setInputError(null); }, [Boolean(takeover), frame?.tab]);

  const name = agentName(agentId);
  const browser = `${name}'s browser`;
  const open = state?.open === true;
  // 2.1.93: the picture takes input wherever the person may use the browser – the first input takes it over
  const usable = open && can('browser.input');
  // Zoom changes what a finger drag does, so in a to-do card it waits until the person has the browser
  const zoomable = usable && (!props.inList || Boolean(takeover));
  useEffect(() => { if (!zoomable) setZoom(1); }, [zoomable]);
  const steer = (input: BrowserSteer) => {
    rpc.call('browser.navigate', { agentId, ...input }).catch((failure) => toastError(failure, 'The browser could not do that'));
  };
  const takeOver = async (on: boolean, url?: string) => {
    setBusy(true);
    try {
      await setTakeover(agentId, on, url ? { url } : {});
    } catch (failure) {
      toastError(failure, !on ? 'Could not hand the browser back' : url ? 'Could not open the browser' : 'Could not take the browser over');
    } finally { setBusy(false); }
  };
  const reopen = props.openAt !== undefined && state?.open === false && can('browser.takeover');
  const active = state?.tabs.find((tab) => tab.active);
  const windowAway = !isOwner() || elsewhere(agentId);
  const problem = error ?? state?.error ?? inputError;
  // never silent: a picture this session may only watch says why (plain http on a phone, or a person's role)
  const watchOnly = open && frame && !usable ? `You can watch ${browser} here but not use it: ${blockedNote('browser.input') === HTTPS_NOTE ? 'open the HTTPS address to use it' : 'only the owner can'}.` : '';
  const status = !takeover ? watchOnly
    : touch && usable && frame
      ? `You are using ${browser}: tap to click, drag to scroll. ${name} waits until you hand it back.`
      : `You are using ${browser}${usable && frame ? ' – Esc gives the keyboard back to the app' : ''}. ${takeover.waiting ? `${name} is waiting for you to hand it back.` : `${name} waits until you hand it back.`}`;

  const live = visible ? 'Live' : 'Paused';
  const at = frame ? `${live} · ${time(frame.at)}` : '';
  // before anyone has it: one click (a tap on a phone) takes the browser and the agent waits – say so (review of PR 918)
  const hint = usable && !takeover && frame ? ` · a ${touch ? 'tap' : 'click'} here pauses ${name}` : '';
  const line = problem ?? (status || `${at}${hint}`);

  return (
    <div class="workspace-screen">
      <div class="browser-live-toolbar" data-inert={open ? undefined : ''}>
        <IconButton icon="caret-left" label="Back" size="small" disabled={!open} onClick={() => steer({ action: 'back' })} />
        <IconButton icon="caret-right" label="Forward" size="small" disabled={!open} onClick={() => steer({ action: 'forward' })} />
        <IconButton icon="arrow-clockwise" label="Reload" size="small" disabled={!open} onClick={() => steer({ action: 'reload' })} />
        <Address url={active?.url ?? ''} disabled={!open} onGo={(url) => steer({ url })} />
        <AgentTabs tabs={open ? state?.tabs ?? [] : []} onChoose={(tab) => steer({ tab })} />
        {props.trail && <span class="browser-live-trail">{props.trail}</span>}
      </div>
      {/* the controls row: reserved while the view exists, so the picture below never moves when buttons come */}
      <div class="browser-live-bar">
        {/* one line of buttons (a phone scrolls it sideways); the status line beside it, on a phone below it */}
        <span class="browser-live-actions">
          {reopen && (
            <Button icon="app-window" busy={busy} onClick={() => void takeOver(true, props.openAt)} title={`Open ${browser} here – ${name} waits until you hand it back`}>Open browser</Button>
          )}
          {open && can('browser.takeover') && (
            <Button variant={takeover ? 'primary' : 'secondary'} icon={takeover ? 'check' : 'user'} busy={busy} onClick={() => void takeOver(!takeover)}
              title={takeover ? `Give the browser back to ${name} and let it continue` : `Use ${browser} yourself – ${name} waits meanwhile`}>
              <SwapLabel on={Boolean(takeover)} off="Take over" onLabel="Hand back" />
            </Button>
          )}
          {/* touch: before Show window, which is disabled on a phone, so the buttons in use come first */}
          {open && touch && usable && frame && (
            <>
              <Button variant="ghost" onClick={() => keys.current?.focus({ preventScroll: true })} title="Open the keyboard and type into the page">Type</Button>
              {zoomable && (
                <Button variant="ghost" aria-pressed={zoom > 1} onClick={() => setZoom(zoom > 1 ? 1 : 2)}
                  title={zoom > 1 ? 'Fit the page into the view' : 'Show the page at twice the size – drag to move around, pinch to zoom'}>
                  <SwapLabel on={zoom > 1} off="Zoom" onLabel="Fit" />
                </Button>
              )}
            </>
          )}
          {/* in its place on every agent tab; disabled where the window is not on this screen (a phone) */}
          {open && (
            <Button icon="app-window" disabled={windowAway} onClick={() => steer({ window: state?.shown ? 'hide' : 'show' })}
              title={windowAway ? 'The window is on the PC the agent runs on'
                : state?.shown ? 'Put the window back off-screen' : `Bring the window of ${browser} onto your screen to use it yourself`}>
              <SwapLabel on={Boolean(state?.shown)} off="Show window" onLabel="Hide window" />
            </Button>
          )}
        </span>
        <p class="workspace-screen-meta tabular" role="status" title={line || undefined}>
          {frame && !problem && !status ? <><time dateTime={new Date(frame.at).toISOString()} title={fullDate(frame.at)}>{at}</time>{hint}</> : line}
        </p>
      </div>
      <div class="workspace-screen-view" ref={viewRef}>
        {frame
          ? <BrowserSurface frame={frame} alt={`Browser of ${name}${active?.title ? `: ${active.title}` : ''}`} takeover={usable} taken={Boolean(takeover)} inList={props.inList} zoom={touch ? zoom : 1} onZoom={setZoom} keys={touch ? keys : undefined}
              send={(tab, input) => rpc.call('browser.input', { agentId, tab, input })} onError={(failure) => setInputError(errorText(failure))} />
          : <Placeholder state={state} name={name} reopen={reopen} />}
        {frame && <PointerLayer agentId={agentId} frame={frame} view={viewRef} />}
      </div>
    </div>
  );
}
