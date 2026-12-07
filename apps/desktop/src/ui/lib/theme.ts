// Applies appearance preferences to <html>: data-color-theme (light|dark), data-theme (legacy system|light|dark for theme.css; reduced motion follows the
// OS media query in the CSS, the person's look is <data>/theme.css – main.tsx) and the platform/os classes the CSS uses for window-bar
// spacing. B-044 visual pass (desktop): data-focus-quiet from the start and whenever the window loses
// focus until a key is pressed in it – a window that gains focus (at start, or when the person comes
// back to it) may have its first control focused by the native focus traversal (the window holds
// several web views: the person's website tabs), which Chromium marks :focus-visible as if Tab had
// been pressed; base.css hides that ring while quiet. Tab (any key) brings the keyboard ring back.
// Feedback 16.11.2026 F15: the theme setting is the PCs' (it syncs between them); a phone or a browser shows the PC's
// UI but follows its own light/dark, so a change on the PC no longer flips the phone.
// Owns: document-level attributes. Never: defines colors (styles/tokens.css does).

import { effect } from '@preact/signals';
import type { Preferences } from '../../shared/model/system.ts';
import { os, platform, type PlatformKind } from './platform.ts';
import { preferences } from './store.ts';

/** The theme this window shows: the setting on the PC's own window, the device's own light/dark everywhere else. */
export function shownTheme(setting: Preferences['theme'], kind: PlatformKind = platform): Preferences['theme'] {
  return kind === 'desktop' ? setting : 'system';
}

/** Resolve the user's setting before matching the single shared palette. */
export function effectiveTheme(shown: Preferences['theme'], systemDark: boolean): 'light' | 'dark' {
  return shown === 'system' ? (systemDark ? 'dark' : 'light') : shown;
}

export function applyTheme(): void {
  const root = document.documentElement;
  root.dataset.platform = platform;
  root.dataset.os = os;
  if (platform === 'desktop') {
    root.dataset.focusQuiet = '';
    window.addEventListener('blur', () => { root.dataset.focusQuiet = ''; });
    window.addEventListener('keydown', () => { delete root.dataset.focusQuiet; }, true);
  }
  const system = matchMedia('(prefers-color-scheme: dark)');
  const paint = (shown: Preferences['theme']) => {
    root.dataset.colorTheme = effectiveTheme(shown, system.matches);
    // Keep this separate: shared, synced theme.css files can target [data-theme=system].
    root.dataset.theme = shown;
    const meta = document.querySelector<HTMLMetaElement>('meta[name=color-scheme]');
    if (meta) meta.content = root.dataset.colorTheme;
  };
  effect(() => paint(shownTheme(preferences.value.theme)));
  system.addEventListener('change', () => paint(shownTheme(preferences.value.theme)));
}
