// The one fixed area of the window where everything that used to pop up shows: a form, a confirm, a picker, a card.
// Any view renders <Panel open onClose title> where it keeps its state; the content shows in the host the shell
// mounted (PanelHost) – beside the chat on a wide window (a `width` of 640 or more takes the whole main zone), full
// screen on a phone. The newest one shows, the ones under it wait with their state. Nothing is modal: the rest of the
// window stays usable. PanelActions puts a form's buttons into the panel's fixed foot, beside one reserved line for an
// error or a note, so Save never moves. Without a host (the repair screen) a panel renders in place.
// Owns: the area, its stack, focus, Escape and the phone's Back. Never: what a panel shows.

import { createContext, type ComponentChildren, type JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { computed, signal } from '@preact/signals';
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addBackLayer } from './back-layers.ts';
import { Icon } from './icons.tsx';

/** From this width on a panel takes the whole main zone. */
const WIDE = 640;

/** `openers`: who gets the focus back, the nearest first; the ones behind it are for when that one is gone by then. */
interface Entry { wide: boolean; openers: HTMLElement[]; holds(at: Element): boolean; close(): void }
const stack = signal<Entry[]>([]);
/** The openers of the panel that closes right now, until one of them has the focus or the next panel took them over. */
let returning: HTMLElement[] | undefined;
const host = signal<HTMLElement | null>(null);

/** True while any panel is open: the shell keeps room for the area; a restart or update waits. */
export const panelOpen = computed(() => stack.value.length > 0);

const closeTop = (): void => stack.peek().at(-1)?.close();

addBackLayer({ open: () => stack.peek().length > 0, close: closeTop }); // the phone's Back

if (typeof document !== 'undefined') {
  // Escape closes the top panel when the keyboard is in the area or nowhere (a composer's Escape stays its own).
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !stack.peek().length) return;
    const at = document.activeElement;
    if (at && at !== document.body && !host.peek()?.contains(at)) return;
    event.preventDefault();
    closeTop();
  });
}

/** The area itself; the shell mounts one per layout. */
export function PanelHost() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    host.value = element;
    return () => { if (host.peek() === element) host.value = null; };
  }, []);
  return <div ref={ref} class={`panel-host${stack.value.at(-1)?.wide ? ' wide' : ''}`} />;
}

/** The open panel's foot PanelActions renders into (undefined: no Panel around it). */
const FooterSlot = createContext<HTMLElement | null | undefined>(undefined);

export interface PanelProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  class?: string;
  width?: number;
  /** A fresh request to see this panel again brings it above the others without losing their drafts. */
  raiseOn?: object;
  children: ComponentChildren;
}

/** Who a panel opening now gives the focus back to. Search closes in the same step in which its entry opens a panel, so its
 *  field is no place to go back to: behind it stands whoever search itself would have given the focus back to. */
function openersNow(): HTMLElement[] {
  const at = document.activeElement as HTMLElement | null;
  if (at && at !== document.body) return [at, ...(stack.peek().find((entry) => entry.holds(at))?.openers ?? [])];
  const taken = returning ?? [];
  returning = undefined;
  return taken;
}

function OpenPanel(props: PanelProps) {
  const ref = useRef<HTMLElement>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const close = useRef(props.onClose); // Escape and Back call the newest one
  close.current = props.onClose;
  const wide = (props.width ?? 0) >= WIDE;
  const focus = () => queueMicrotask(() => {
    const panel = ref.current;
    if (!panel || panel.contains(document.activeElement)) return;
    (panel.querySelector<HTMLElement>('[autofocus]') ?? panel.querySelector<HTMLElement>('.dialog-content :is(input:not([type=hidden]), textarea)') ?? panel).focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const entry: Entry = { wide, openers: openersNow(), holds: (at) => !!ref.current?.contains(at), close: () => close.current() };
    stack.value = [...stack.peek(), entry];
    focus();
    return () => {
      const { openers } = entry;
      const panel = ref.current;
      const held = !panel || panel.contains(document.activeElement) || document.activeElement === document.body;
      stack.value = stack.peek().filter((other) => other !== entry);
      if (!held) return;
      returning = openers;
      queueMicrotask(() => {
        if (returning !== openers) return; // a panel that opened in the same step has them now
        returning = undefined;
        const at = document.activeElement;
        if (!at || at === document.body) openers.find((opener) => opener.isConnected)?.focus({ preventScroll: true });
      });
    };
  }, []);
  useLayoutEffect(() => {
    if (!props.raiseOn) return;
    const panel = ref.current, area = host.peek();
    if (!panel || !area || panel.parentNode !== area) return;
    const entries = stack.peek(), entry = entries.find((one) => one.holds(panel));
    if (!entry || entry === entries.at(-1)) return;
    entry.openers = openersNow();
    area.appendChild(panel); // panel.css shows the last child; Escape and Back need the same order
    stack.value = [...entries.filter((one) => one !== entry), entry];
    focus();
  }, [props.raiseOn]);
  const panel = (
    <section ref={ref} class={`panel-view dialog${props.class ? ` ${props.class}` : ''}`} role="dialog" aria-label={props.title} tabIndex={-1}>
      <div class="dialog-body">
        <header class="dialog-header">
          <h2>{props.title}</h2>
          <button type="button" class="icon-button small" aria-label="Close" onClick={props.onClose}><Icon name="x" size={18} /></button>
        </header>
        <FooterSlot.Provider value={footer}>
          <div class="dialog-content">{props.children}</div>
        </FooterSlot.Provider>
        <div class="dialog-footer" ref={setFooter} />
      </div>
    </section>
  );
  return host.value ? createPortal(panel, host.value) : panel;
}

export function Panel(props: PanelProps) {
  return props.open ? <OpenPanel {...props} /> : null;
}

/** A form's buttons with the message line beside them – always there (empty = blank). A form that never passes
 *  `message` marks the line `unused`. Outside a Panel both render in place, in a foot of their own. */
export function PanelActions(props: { message?: string | JSX.Element; tone?: 'error' | 'ok' | 'muted'; children: ComponentChildren }) {
  const slot = useContext(FooterSlot);
  const text = props.message ?? '';
  const parts = (
    <>
      <p class={`dialog-message${text ? ` ${props.tone ?? 'error'}` : ''}${'message' in props ? '' : ' unused'}`} role="status" title={typeof text === 'string' && text ? text : undefined}>{text}</p>
      <div class="dialog-actions">{props.children}</div>
    </>
  );
  if (slot === undefined) return <div class="dialog-footer">{parts}</div>;
  return slot ? createPortal(parts, slot) : null;
}
