// Small shared UI primitives. Other areas import everything from here:
//   Button, IconButton, Chip, Spinner, Ring, EmptyState + re-exports of
//   Avatar*, Popover, Menu, Select (popover listbox), Dialog (+ DialogActions), confirm, askText, Icon.
// Header rows are lib/header.tsx (B-044: one header for every zone).
// Owns: look and accessibility of the primitives. Never: data access or app logic.

import type { ComponentChildren, JSX } from 'preact';
import { loaderMarkup } from '../../shared/brand/loader.ts';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';

export { Icon } from './icons.tsx';
export type { IconName } from './icons.tsx';
export { Avatar, AgentAvatar, HumanAvatar, paletteIndex } from './avatar.tsx';
export { Popover, Menu, MenuRows } from './popover.tsx';
export type { MenuItem, MenuSection } from './popover.tsx';
export { Select } from './select.tsx';
export { Dialog, DialogActions, askText, confirm } from './dialog.tsx';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

/**
 * `busy` keeps the button's box (B-044 §2): icon and label turn transparent under a spinner centred
 * over them (base.css), so a working button never changes its width or moves a neighbour.
 */
export function Button(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; icon?: IconName; busy?: boolean }) {
  const { variant = 'secondary', icon, busy, class: className, children, ...rest } = props;
  return (
    <button type="button" {...rest} class={`button ${variant}${className ? ` ${className}` : ''}`} disabled={rest.disabled || busy} aria-busy={busy || undefined}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
      {busy && <span class="button-spin"><Spinner size={14} /></span>}
    </button>
  );
}

/** `busy` puts the loader in the icon's place, at its size; the button stays pressable (Reload while a page loads). */
export function IconButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: 'small' | 'normal'; pressed?: boolean; iconSize?: number; busy?: boolean }) {
  const { icon, label, size = 'normal', pressed, iconSize = size === 'small' ? 16 : 20, busy, class: className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      class={`icon-button${size === 'small' ? ' small' : ''}${pressed ? ' selected' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={rest.title ?? label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      aria-busy={busy || undefined}
    >
      {busy ? <Spinner size={iconSize} label="" /> : <Icon name={icon} size={iconSize} />}
    </button>
  );
}

/** Small rounded pill used for model/permission/tasks chips and attachment chips. */
export function Chip(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; tone?: 'default' | 'warn' | 'accent'; caret?: boolean }) {
  const { icon, tone = 'default', caret, class: className, children, ...rest } = props;
  return (
    <button type="button" {...rest} class={`chip tone-${tone}${className ? ` ${className}` : ''}`}>
      {icon && <Icon name={icon} size={15} />}
      <span class="chip-label">{children}</span>
      {caret && <Icon name="caret-down" size={12} class="chip-caret" />}
    </button>
  );
}

/**
 * The one sign for "this is loading", at every size: the Autark A drawn by its own dot (owner 24.12.2026). Without a size
 * it is a page's own loader; `inline` stands in a line of text and leaves the line's height alone. Shapes and markup are
 * shared/brand/loader.ts, the movement styles/loader.css. `label` is what a screen reader says; '' where the text beside it
 * already says it.
 */
export function Spinner(props: { size?: number; label?: string; inline?: boolean }) {
  const size = props.size ?? (props.inline ? 14 : 28);
  const label = props.label ?? 'Loading';
  return (
    <span class={`spinner${props.inline ? ' in-line' : ''}`} style={{ width: `${size}px`, height: `${size}px` }}
      {...(label ? { role: 'status', 'aria-label': label } : { 'aria-hidden': true })}
      dangerouslySetInnerHTML={{ __html: loaderMarkup(size) }} />
  );
}

/** Value-bound progress ring (0..100) – used by the update control and task progress. */
export function Ring(props: { value: number; size?: number; stroke?: number; class?: string; children?: ComponentChildren }) {
  const size = props.size ?? 36;
  const stroke = props.stroke ?? 3;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const value = Math.max(0, Math.min(100, props.value));
  return (
    <span class={`ring${props.class ? ` ${props.class}` : ''}`} style={{ width: `${size}px`, height: `${size}px` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} class="ring-track" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} class="ring-value"
          stroke-dasharray={c} stroke-dashoffset={c * (1 - value / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      {props.children && <span class="ring-content">{props.children}</span>}
    </span>
  );
}

/** One short line for empty states. */
export function EmptyState(props: { children: ComponentChildren }) {
  return <p class="empty-state">{props.children}</p>;
}
