// Choosing a device where the meeting's screen is the same in the app and in the browser: the rows (device-list.ts) under
// their titles, and the small caret beside Mute or Camera that opens them on the website. The app's camera card draws the
// same rows. Written with h(), as stage.ts is, and shipped by apps/website/build.mjs.
// Owns: that markup and where the list floats. Never: lists, opens or remembers a device (device-list.ts and the pages).

import { h, type ComponentChild } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { DeviceSection } from '../chat/call/device-list.ts';
import type { Look } from './stage.ts';

const WIDTH = 300;

export function DeviceRows(props: { sections: DeviceSection[]; picked?(): void }): ComponentChild {
  return h('div', { class: 'device-rows' }, props.sections.map((section) => h('div', { key: section.title, role: 'group', 'aria-label': section.title },
    h('p', null, section.title),
    section.items.map((item, at) => h('button', { key: at, type: 'button', 'aria-pressed': item.checked, onClick: () => { item.onSelect(); props.picked?.(); } }, item.label)))));
}

/** The caret on a round button, with its list; nothing where there is nothing to choose. */
export function DeviceCaret<I extends string>(props: { label: string; look: Pick<Look<I | 'caret-down'>, 'icon'>; sections: DeviceSection[] }): ComponentChild {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Record<string, string> | null>(null);
  const open = !!place && props.sections.length > 0;
  useEffect(() => {
    if (!open) return;
    const close = () => setPlace(null);
    const outside = (event: Event) => { if (!panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) close(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { close(); button.current?.focus(); } };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key);
    addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key); removeEventListener('resize', close); };
  }, [open]);
  if (!props.sections.length) return null;
  /** Above the caret, as in the app; below it where there is little room above. */
  const toggle = () => {
    if (open) { setPlace(null); return; }
    const at = button.current!.getBoundingClientRect();
    const left = `${Math.max(8, Math.min(at.left - 8, innerWidth - WIDTH - 8))}px`;
    setPlace(at.top > innerHeight - at.bottom
      ? { left, bottom: `${innerHeight - at.top + 6}px`, maxHeight: `${at.top - 14}px` }
      : { left, top: `${at.bottom + 6}px`, maxHeight: `${innerHeight - at.bottom - 14}px` });
  };
  return [
    h('button', { key: 'caret', ref: button, type: 'button', class: 'call-audio-line compact', title: props.label, 'aria-label': props.label, 'aria-haspopup': 'true', 'aria-expanded': open, onClick: toggle },
      h(props.look.icon, { name: 'caret-down', size: 12 })),
    open && h('div', { key: 'list', ref: panel, class: 'device-panel', role: 'dialog', 'aria-label': props.label, style: place },
      h(DeviceRows, { sections: props.sections, picked: () => { setPlace(null); button.current?.focus(); } })),
  ];
}