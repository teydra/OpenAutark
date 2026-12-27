// The dashboards in the bar: on the PC above the app's own destinations, on the phone left of them, each with its own icon.
// With more than fit, they scroll (PC) or swipe (phone) in a stretch of their own, so Tasks, Chats and Calls never move
// away; a soft edge that cuts through the next one shows that there are more. A right click or a long press, and the name
// above an open dashboard, open its menu: a step to either side, and the list of all with ticks – a tick puts one into this
// device's bar, no tick takes it out.
// While there is none, a plus explains the idea once.
// Owns: these buttons, their stretch and their menu. Never: decides what stands in the bar (plugins.ts,
// shared/model/plugins.ts), how entries are moved (shell/arrange.ts) or draws the page (DashboardView.tsx).

import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { firstRunActive } from '../onboarding/first-run.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { go, navigate } from '../lib/router.ts';
import { route } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { arrange } from '../shell/arrange.ts';
import { entrySize, hiddenEdges, PEEK } from '../shell/quota-stack.ts';
import { navOrder } from '../shell/rail-order.ts';
import { PluginIcon } from './PluginIcon.tsx';
import { bar, choicesOf, mayChange, moveDashboard, opened, plus, pluginsLoad, tickDashboard } from './plugins.ts';

const PLUS_LABEL = 'Your own dashboard';

/** While somebody sets Autark up, the plus waits: one new thing at a time. */
const plusShows = (): boolean => plus.value && !firstRunActive();

const isOpen = (id: string): boolean => route.value.view === 'dashboard' && opened.value?.id === id;

/** The one that was just moved, until its stretch has brought it into view. */
let moved: string | undefined;

const by = arrange<string>({
  order: () => bar.value.map(({ id }) => id),
  move: (id, to) => { moved = id; moveDashboard(id, to).catch((error: unknown) => toastError(error, 'Could not save the order')); },
  allowed: mayChange,
  button: (id) => `.rail [data-dashboard="${CSS.escape(id)}"] button`,
});

/** The open one was taken out of the bar: the first that is left, or the app's own first page. */
function tick(id: string, on: boolean): void {
  const leaves = !on && isOpen(id);
  tickDashboard(id, on).catch((error: unknown) => toastError(error, 'Could not change the bar'));
  if (!leaves) return;
  const next = bar.peek()[0];
  navigate(next ? { view: 'dashboard', id: next.id } : { view: navOrder.peek()[0]! }, { replace: true });
}

/** The menu of an entry, and of the open dashboard's name above the page (DashboardView.tsx). */
export function barMenu(id: string, sideways: boolean): MenuSection[] {
  const settings = () => go.settings('plugins');
  if (!mayChange()) return [{ items: [{ label: 'Plugins…', icon: 'gear-six', onSelect: settings }] }];
  const here = new Set(bar.peek().map((plugin) => plugin.id));
  const own = bar.peek().find((plugin) => plugin.id === id);
  return [
    // Its own moves first, under its name: below many ticks nobody finds them on the phone, nor knows what they would move.
    ...(own && here.size > 1 ? [{ title: own.title, items: by.moves(id, sideways) }] : []),
    // The second line, because people who saw this list took no tick for deleting or switching off (25.12.2026).
    { title: 'Tick what you want in the bar', above: <div class="menu-title">What you untick keeps working.</div>, items: choicesOf().map((plugin) => ({
      label: plugin.title, lead: <PluginIcon plugin={plugin} size={18} />, checked: here.has(plugin.id), onSelect: () => tick(plugin.id, !here.has(plugin.id)),
    })) },
    { items: [{ label: 'More dashboards…', icon: 'plus', onSelect: () => navigate({ view: 'settings', section: 'plugins', entry: 'discover' }) }] }, // the ways to one
  ];
}

/** A stretch that scrolls by itself: how big its entries are, which of its edges hide some, and the open entry and one that is
 *  moved kept in view. The entries' least size is the stylesheet's; the stretch's own size never depends on theirs. */
function useStretch(sideways: boolean, list: readonly PluginInfo[]) {
  const count = list.length;
  const open = list.find(({ id }) => isOpen(id))?.id;
  const box = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const measure = () => {
      const next = sideways ? hiddenEdges(element.scrollLeft, element.clientWidth, element.scrollWidth) : hiddenEdges(element.scrollTop, element.clientHeight, element.scrollHeight);
      setEdges((last) => (last.above === next.above && last.below === next.below ? last : next));
    };
    const fit = () => {
      const entry = element.firstElementChild;
      if (entry) {
        const least = parseFloat(getComputedStyle(entry)[sideways ? 'minWidth' : 'minHeight']);
        const size = entrySize(sideways ? element.clientWidth : element.clientHeight - 2, count, least); // 2: the rail's padding
        element.style.setProperty('--entry', size === undefined ? '' : `${size}px`); // at once: `show` below measures with it
      }
      measure();
    };
    fit();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : undefined;
    observer?.observe(element);
    return () => { element.removeEventListener('scroll', measure); observer?.disconnect(); };
  }, [sideways, count]);
  // Only this stretch scrolls (scrollIntoView would move the page too), and far enough that a neighbour peeks out beside it.
  const show = (id: string | undefined): void => {
    const element = box.current;
    const entry = id === undefined ? null : element?.querySelector<HTMLElement>(`[data-dashboard="${CSS.escape(id)}"]`);
    if (!element || !entry) return;
    const [outer, inner] = [element.getBoundingClientRect(), entry.getBoundingClientRect()];
    const [start, end, size, room] = sideways
      ? [inner.left - outer.left, inner.right - outer.right, inner.width, outer.width]
      : [inner.top - outer.top, inner.bottom - outer.bottom, inner.height, outer.height];
    // The room is whole entries and PEEK, shared by the two edges. With one whole entry half a PEEK would show no icon, as those
    // stand in the middle of their entries: there it stays at one edge, and a neighbour shows at the other.
    const peek = room < size * 2 ? 0 : Math.min(size * (1 + PEEK), room - size) / 2;
    const shift = start < peek ? start - peek : end > -peek ? end + peek : 0;
    if (shift) element[sideways ? 'scrollLeft' : 'scrollTop'] += shift;
  };
  useLayoutEffect(() => show(open), [sideways, count, open]);
  useLayoutEffect(() => { show(moved); moved = undefined; }, [list.map(({ id }) => id).join()]);
  return { box, fade: `${edges.above ? ' more-above' : ''}${edges.below ? ' more-below' : ''}` };
}

function RailButton(props: { label: string; current: boolean; onClick: () => void; onKeyDown?: (event: KeyboardEvent) => void; children: ComponentChildren }) {
  const { label, current } = props;
  return (
    <button type="button" class={`icon-button${current ? ' selected' : ''}`} aria-label={label} title={label} aria-pressed={current}
      aria-current={current ? 'page' : undefined} aria-keyshortcuts={props.onKeyDown && 'Alt+ArrowUp Alt+ArrowDown'} onClick={props.onClick} onKeyDown={props.onKeyDown}>{props.children}</button>
  );
}

function RailEntry(props: { plugin: PluginInfo }) {
  const { id, title } = props.plugin;
  const menu = useContextMenu(() => barMenu(id, false));
  const side = by.dropSide(id);
  return (
    <div class={`rail-item${side ? ` drop-${side}` : ''}${by.isDragged(id) ? ' dragging' : ''}`} data-dashboard={id} {...menu} {...by.drag(id)}>
      <RailButton label={title} current={isOpen(id)} onClick={() => navigate({ view: 'dashboard', id })} onKeyDown={(event) => by.onKey(id, event)}>
        <PluginIcon plugin={props.plugin} size={20} />
      </RailButton>
    </div>
  );
}

function RailStretch(props: { list: readonly PluginInfo[] }) {
  const { list } = props;
  const { box, fade } = useStretch(false, list);
  return (
    <div class={`rail-dashboards${fade}`} role="group" aria-label="Dashboards" style={{ '--dashboards': String(list.length) }} ref={box}>
      {list.map((plugin) => <RailEntry key={plugin.id} plugin={plugin} />)}
    </div>
  );
}

export function RailDashboards() {
  pluginsLoad.use();
  if (bar.value.length) return <RailStretch list={bar.value} />;
  if (!plusShows()) return null;
  return (
    <div class="rail-dashboards" style={{ '--dashboards': '1' }}>
      <div class="rail-item">
        <RailButton label={PLUS_LABEL} current={route.value.view === 'dashboard'} onClick={() => navigate({ view: 'dashboard' })}><Icon name="plus" size={20} /></RailButton>
      </div>
    </div>
  );
}

function TabEntry(props: { plugin: PluginInfo }) {
  const { id, title } = props.plugin;
  const current = isOpen(id);
  const menu = useContextMenu(() => barMenu(id, true));
  return (
    <button type="button" class={`tab tab-dashboard${current ? ' active' : ''}`} data-dashboard={id} aria-current={current ? 'page' : undefined} {...menu} onClick={() => navigate({ view: 'dashboard', id })}>
      <span class="tab-icon"><PluginIcon plugin={props.plugin} size={22} /></span>
      <span class="tab-label">{title}</span>
    </button>
  );
}

function TabStretch(props: { list: readonly PluginInfo[] }) {
  const { list } = props;
  const { box, fade } = useStretch(true, list);
  /** A mouse wheel turns downwards, and this bar has only sideways to go (a narrow window on the PC). */
  const onWheel = (event: WheelEvent) => { if (box.current && Math.abs(event.deltaY) > Math.abs(event.deltaX)) box.current.scrollLeft += event.deltaY; };
  return (
    <div class={`tab-dashboards no-swipe${fade}`} role="group" aria-label="Dashboards" style={{ '--dashboards': String(list.length) }} ref={box} onWheel={onWheel}>
      {list.map((plugin) => <TabEntry key={plugin.id} plugin={plugin} />)}
    </div>
  );
}

export function TabDashboards() {
  pluginsLoad.use();
  if (bar.value.length) return <TabStretch list={bar.value} />;
  if (!plusShows()) return null;
  const current = route.value.view === 'dashboard';
  return (
    <button type="button" class={`tab tab-dashboard${current ? ' active' : ''}`} aria-label={PLUS_LABEL} aria-current={current ? 'page' : undefined} onClick={() => navigate({ view: 'dashboard' })}>
      <span class="tab-icon"><Icon name="plus" size={22} /></span>
    </button>
  );
}
