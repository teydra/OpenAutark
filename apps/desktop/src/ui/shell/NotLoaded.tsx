// What an empty list says: its own empty words (the children) once data was shown; before that the loader, or whom it waits
// for (connection-line.ts notLoaded) – an empty list then would claim an empty company.
// Owns: that choice. Never: decides when the connection is away.

import type { ComponentChildren } from 'preact';
import { Spinner } from '../lib/ui.tsx';
import { notLoaded } from './connection-line.ts';

export function NotLoaded(props: { children: ComponentChildren }) {
  const waiting = notLoaded.value;
  return <>{waiting === null ? props.children : waiting || <Spinner inline />}</>;
}
