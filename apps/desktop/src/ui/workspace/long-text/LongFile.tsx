// A text too large to edit, in the file tab (the owner, 25.12.2026): read straight from its path, on this PC or a linked
// one, so nothing is copied first. It stays as it was opened: a file that changes meanwhile (a log a program still writes)
// says so, and Reload shows it as it is now, at the place the person was – at the end when they were there.
// Owns: which state of the file is shown. Never: looks at the disk (file-doc.ts does) or draws the text (LongText.tsx).

import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { piecePathAt } from '../../lib/file-piece.ts';
import { LongText, type LongTextProps } from './LongText.tsx';
import type { Spot } from './scroll.ts';

/** `stamp`: the file's state on disk as last seen. Another file gets another `key`. */
export function LongFile(props: { path: string; device?: string; stamp: string; children?: ComponentChildren } & Pick<LongTextProps, 'notText' | 'menu'>) {
  const { path, device, stamp } = props;
  const [shown, setShown] = useState<{ stamp: string; from: Spot }>({ stamp, from: 'start' });
  const at = useRef<Spot>('start');
  return (
    <LongText key={shown.stamp} name={path} ask={(offset, wanted) => piecePathAt({ path, device }, offset, wanted)} from={shown.from} at={at}
      reload={stamp === shown.stamp ? undefined : () => setShown({ stamp, from: at.current })} note="Read only" notText={props.notText} menu={props.menu}>
      {props.children}
    </LongText>
  );
}
