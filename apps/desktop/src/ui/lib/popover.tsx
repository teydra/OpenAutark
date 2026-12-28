// Popover and Menu primitives. A menu floats at its anchor element (portalled to <body>, clamped to the viewport –
// again whenever its content changes size); it closes on outside press and Escape. Every other popover – a picker, a
// card – is no pop-up: it shows in the window's one fixed area (lib/panel.tsx), except inside that area or a floating
// sheet, where it floats like a dropdown (the profile sheet's plan details lie over the sheet, not under it).
// Feedback 16.11.2026 (F11: "dann kann man von allem Feedback machen"): a press on an element marked
// data-keeps-popovers (the feedback cell) leaves a floating one open.
// 30.11.2026 (S9: the phone's Back with the profile menu open put the app in the background): every open popover is a
// layer of the phone's Back (back-layers.ts), which closes it first.
// FCMX3SKZ (phone: closing the plan details took the profile menu with it, Settings out of reach): a popover whose
// anchor sits inside another one lies over it; while it is open, a press outside, Escape and Back are its alone.
// task_saz6j2ds (phone: a tap beside the profile sheet also switched the company or opened the chat beneath): a touch or
// pen press outside closes the top popover and its tap ends there (endTapHere); a mouse's press outside works as before.
// 20.11.2026: a menu row may carry its own ⋯ (MenuItem.more) in a reserved slot at its end – shown on hover or keyboard
// focus, always on touch; the arrows keep moving between the rows, Tab reaches it.
// Stanislaus 23.12.2026: a menu can show a view in the place of its rows (Menu.view: the profile menu's account settings) – Escape
// and the phone's Back then take one step back to the rows (onBack), a press outside still closes the whole. A part inside
// can take a smaller step first (useBackStep: an open question closes, a half-typed name goes back to the saved one).
// Owns: placement, dismissal, menu keyboard navigation. Never: holds business logic.
import { createContext, type ComponentChildren, type JSX, type RefObject } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';
import { Panel } from './panel.tsx';
import { addBackLayer } from './back-layers.ts';

export type Placement = 'top-start' | 'top-end' | 'bottom-start' | 'bottom-end' | 'right-end' | 'right-start';

export interface PopoverProps {
  anchor: HTMLElement | null;
  /** Lines the popover up sideways with this element instead of the anchor (a call line's menu ends under the
   *  call cell); the anchor stays the toggle, the vertical place and where Escape returns focus. */
  align?: HTMLElement | null;
  /** Escape focus target: defaults to the anchor; null leaves focus alone. */
  returnFocusTo?: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  /** One step back inside it: while set, Escape and the phone's Back call this instead of closing; it places the focus itself. */
  onBack?: () => void;
  placement?: Placement;
  class?: string;
  width?: number;
  children: ComponentChildren;
  /** 'menu' floats at the anchor; anything else shows in the panel, unless `floats`. */
  role?: string;
  floats?: boolean;
  label?: string;
}

/** The anchors of the open popovers. */
const openAnchors: HTMLElement[] = [];

/** How long after the press that closed a popover its tap may still send its click. */
const TAP_END_MS = 800;
const TAP_EVENTS = ['mousedown', 'mouseup', 'click'] as const;

/**
 * task_saz6j2ds (phone): a tap beside an open sheet closes the top one and ends there – its emulated mouse events and its
 * click never reach what lies beneath (a company row, a chat). A mouse's press is left as it was (the PC). The next press,
 * the click or TAP_END_MS end it.
 */
function endTapHere(): void {
  const since = Date.now();
  const swallow = (event: Event) => {
    if (Date.now() - since > TAP_END_MS) { done(); return; } // a late event belongs to something else (no timer: no polling here)
    event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.();
    if (event.type === 'click') done();
  };
  const done = () => {
    for (const type of TAP_EVENTS) document.removeEventListener(type, swallow, true);
    document.removeEventListener('pointerdown', done, true);
  };
  for (const type of TAP_EVENTS) document.addEventListener(type, swallow, true);
  document.addEventListener('pointerdown', done, true); // added while this press runs: only the next one ends it
}

/**
 * A finger's long press opened a menu and still rests. On the phone that menu is a sheet at the bottom, so it may lie right under
 * the finger: a tap that lifting it still sends ends there, else it picks the row that came to lie beneath (25.12.2026, seen in a
 * window test of the phone's bar). Chromium sends none after a long press it saw itself, but it may see one later than we do, and
 * sees none in the touches that test injects. A press the browser takes over, or the next one, ends the wait.
 */
export function endPressHere(): void {
  const lifted = () => { done(); endTapHere(); };
  const done = () => {
    document.removeEventListener('pointerup', lifted, true);
    document.removeEventListener('pointercancel', done, true);
    document.removeEventListener('pointerdown', done, true);
  };
  document.addEventListener('pointerup', lifted, true);
  document.addEventListener('pointercancel', done, true);
  document.addEventListener('pointerdown', done, true);
}

/** Whether another popover is open over `element`: its anchor sits inside it. */
const covered = (element: Node | null): boolean => openAnchors.some((anchor) => element?.contains(anchor));

interface BackStep { escapeOnly: boolean; run: () => boolean }
const BackSteps = createContext<BackStep[] | null>(null);

/**
 * A step back of a part inside a popover, taken before the popover's own (onBack, or closing): Escape and the phone's Back
 * call the newest one first; `step` answers whether there was something to take back. `escapeOnly`: the phone's Back passes
 * it by. Outside a popover it does nothing.
 */
export function useBackStep(step: () => boolean, escapeOnly = false): void {
  const steps = useContext(BackSteps);
  const newest = useRef(step);
  newest.current = step;
  useEffect(() => {
    if (!steps) return undefined;
    const mine: BackStep = { escapeOnly, run: () => newest.current() };
    steps.push(mine);
    return () => { steps.splice(steps.indexOf(mine), 1); };
  }, [steps, escapeOnly]);
}

export function Popover(props: PopoverProps) {
  if (props.role !== 'menu' && !props.floats && !props.anchor?.closest('.panel-view, .popover')) {
    return <Panel open={props.open} onClose={props.onClose} title={props.label}><div class={props.class}>{props.children}</div></Panel>;
  }
  return <Floating {...props} />;
}

function Floating(props: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [size, setSize] = useState(''); // the rendered size; a change places the popover again

  useLayoutEffect(() => {
    if (!props.open || !props.anchor || !ref.current) return;
    const a = props.anchor.getBoundingClientRect();
    const side = (props.align ?? props.anchor).getBoundingClientRect();
    const el = ref.current.getBoundingClientRect();
    const gap = 8;
    const placement = props.placement ?? 'bottom-start';
    let left = side.left;
    let top = a.bottom + gap;
    if (placement.startsWith('top')) top = a.top - el.height - gap;
    if (placement.endsWith('end') && !placement.startsWith('right')) left = side.right - el.width;
    if (placement.startsWith('right')) {
      left = a.right + gap;
      top = placement === 'right-end' ? a.bottom - el.height : a.top;
    }
    // Flip vertically when there is no room, then clamp into the viewport.
    if (placement.startsWith('top') && top < 8) top = a.bottom + gap;
    if (placement.startsWith('bottom') && top + el.height > innerHeight - 8 && a.top - el.height - gap > 8) top = a.top - el.height - gap;
    left = Math.max(8, Math.min(left, innerWidth - el.width - 8));
    top = Math.max(8, Math.min(top, innerHeight - el.height - 8));
    setPos({ left, top });
  }, [props.open, props.anchor, props.align, props.placement, size]);

  useEffect(() => {
    const el = ref.current;
    if (!props.open || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setSize(`${el.offsetWidth}x${el.offsetHeight}`));
    observer.observe(el);
    return () => observer.disconnect();
  }, [props.open]);

  const close = useRef(props.onClose); // Back calls the newest one
  close.current = props.onClose;
  const back = useRef(props.onBack);
  back.current = props.onBack;
  const steps = useRef<BackStep[]>([]);
  const stepInside = (escape: boolean): boolean => [...steps.current].reverse().some((step) => (escape || !step.escapeOnly) && step.run());
  useEffect(() => (props.open ? addBackLayer({ open: () => !covered(ref.current), close: () => close.current(), back: () => { if (!stepInside(false)) (back.current ?? close.current)(); }, floating: true }) : undefined), [props.open]);

  useEffect(() => {
    const anchor = props.anchor;
    if (!props.open || !anchor) return;
    openAnchors.push(anchor);
    return () => { openAnchors.splice(openAnchors.indexOf(anchor), 1); };
  }, [props.open, props.anchor]);

  useEffect(() => {
    if (!props.open) { setPos(null); return; }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!ref.current || ref.current.contains(target) || props.anchor?.contains(target)) return; // closed, but still listening until the next frame
      if ((target as Partial<Element>).closest?.('[data-keeps-popovers]') || covered(ref.current)) return;
      if (event.pointerType !== 'mouse') endTapHere();
      close.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !ref.current || covered(ref.current)) return; // closed: the key belongs to what its row opened
      // preventDefault: Escape closes only the popover, never the panel around it (like lib/select.tsx).
      event.preventDefault(); event.stopPropagation();
      if (stepInside(true)) return;
      if (back.current) { back.current(); return; }
      close.current();
      const target = props.returnFocusTo === undefined ? props.anchor : props.returnFocusTo;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [props.open, props.anchor, props.returnFocusTo]);

  if (!props.open) return null;
  return createPortal(
    <div
      ref={ref}
      class={`popover${props.class ? ` ${props.class}` : ''}`}
      role={(props.role ?? 'dialog') as JSX.AriaRole}
      aria-label={props.label}
      style={{ left: `${pos?.left ?? -9999}px`, top: `${pos?.top ?? -9999}px`, width: props.width ? `${props.width}px` : undefined }}
    >
      <BackSteps.Provider value={steps.current}>{props.children}</BackSteps.Provider>
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  /** Drawn in the icon's place (a company's picture in the phone's profile sheet); wins over `icon`. */
  lead?: ComponentChildren;
  hint?: string; // small grey text right/below
  description?: string; // one line under the label
  title?: string; // what the row says when pointed at
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  /** 20.11.2026: the row's own ⋯ at its end (a company in the profile menu) – its slot always reserved, so nothing shifts. */
  more?: { label: string; onSelect: () => void };
}

export interface MenuSection {
  title?: string;
  /** Drawn above its rows, no row itself (the plan badges above Settings in the phone's profile sheet). */
  above?: ComponentChildren;
  items: MenuItem[];
  /** Drawn after its rows (the tiles under the profile menu's companies); its buttons with role="menuitem" are reached by the arrows too. */
  below?: ComponentChildren;
}

const ROWS = 'button[role^=menuitem]:not(:disabled)';

/** A menu's rows with their arrow keys: inside a popover (Menu), or standing in a page (label names it there), where a pressed row closes nothing. */
export function MenuRows(props: { sections: MenuSection[]; onClose?: () => void; list?: RefObject<HTMLDivElement>; label?: string }) {
  const own = useRef<HTMLDivElement>(null);
  const listRef = props.list ?? own;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>(ROWS) ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };
  return (
    <div ref={listRef} onKeyDown={onKeyDown} {...(props.label ? { role: 'menu', 'aria-label': props.label } : {})}>
      {props.sections.map((section, sectionIndex) => (
        <div class="menu-section" key={sectionIndex}>
          {section.title && <div class="menu-title">{section.title}</div>}
          {section.above}
          {section.items.map((item, index) => {
            const key = `${sectionIndex}:${index}`; // by place, not label: two rows can read the same (two companies of one name)
            const row = (
              <button
                type="button"
                role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} // a row with a tick says whether it is ticked
                aria-checked={item.checked}
                class={`menu-item${item.danger ? ' danger' : ''}`}
                disabled={item.disabled}
                title={item.title}
                key={key}
                onClick={() => { props.onClose?.(); item.onSelect(); }}
              >
                {item.lead ?? (item.icon && <Icon name={item.icon} size={18} />)}
                <span class="menu-label">
                  <span>{item.label}</span>
                  {item.description && <small>{item.description}</small>}
                </span>
                {item.hint && <span class="menu-hint">{item.hint}</span>}
                {item.checked && <Icon name="check" size={16} class="menu-check" />}
              </button>
            );
            const more = item.more;
            return more ? (
              <div class="menu-row" key={key}>
                {row}
                <button type="button" class="icon-button small menu-more" aria-label={more.label} title={more.label} aria-haspopup="menu" onClick={() => { props.onClose?.(); more.onSelect(); }}>
                  <Icon name="dots-three" size={16} />
                </button>
              </div>
            ) : row;
          })}
          {section.below}
        </div>
      ))}
    </div>
  );
}

/** Keyboard-navigable menu inside a popover. `view`, while given, stands in the place of the rows, at least as tall as they
 *  were: the header above it moves only where the view needs more room. */
export function Menu(props: Omit<PopoverProps, 'children'> & { sections: MenuSection[]; header?: ComponentChildren; footer?: ComponentChildren; view?: ComponentChildren }) {
  const listRef = useRef<HTMLDivElement>(null);
  const rowsHeight = useRef(0);
  useLayoutEffect(() => { if (listRef.current) rowsHeight.current = listRef.current.offsetHeight; });
  useEffect(() => {
    if (!props.open) return;
    const first = listRef.current?.querySelector<HTMLButtonElement>(ROWS);
    requestAnimationFrame(() => first?.focus({ preventScroll: true }));
  }, [props.open]);

  return (
    <Popover {...props} floats role={props.view ? 'dialog' : 'menu'} class={`menu${props.class ? ` ${props.class}` : ''}`}>
      {props.header}
      {props.view ? <div key="view" style={{ minHeight: `${rowsHeight.current}px` }}>{props.view}</div> : <MenuRows key="rows" list={listRef} sections={props.sections} onClose={props.onClose} />}
      {props.footer}
    </Popover>
  );
}
