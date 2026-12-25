// A text or a web page too large to edit, in the file tab (the owner, 25.12.2026): read straight from its path, on this PC or
// a linked one, so nothing is copied first. It stays as it was opened: a file that changes meanwhile (a log a program still
// writes) says so, and Reload shows it as it is now, a text at the place the person was – at the end when they were there.
// Owns: which state of the file is shown. Never: looks at the disk (file-doc.ts does) or draws it (LongText.tsx, LongPage.tsx).

import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { piecePathAt } from '../../lib/file-piece.ts';
import { LongPage } from './LongPage.tsx';
import { LongText, type LongTextProps } from './LongText.tsx';
import type { Spot } from './scroll.ts';

/** `stamp`: the file's state on disk as last seen. `page`: a web page, drawn as one; `open`: the button that opens it elsewhere. Another file gets another `key`. */
export function LongFile(props: { path: string; device?: string; stamp: string; page?: boolean; open?: ComponentChildren; children?: ComponentChildren } & Pick<LongTextProps, 'notText' | 'menu'>) {
  const { path, device, stamp } = props;
  const [shown, setShown] = useState<{ stamp: string; from: Spot }>({ stamp, from: 'start' });
  const at = useRef<Spot>('start');
  const same = {
    name: path, note: 'Read only', notText: props.notText, menu: props.menu, children: props.children,
    ask: (offset: number, wanted: () => boolean) => piecePathAt({ path, device }, offset, wanted),
    reload: stamp === shown.stamp ? undefined : () => setShown({ stamp, from: at.current }),
  };
  return props.page ? <LongPage key={shown.stamp} open={props.open} {...same} /> : <LongText key={shown.stamp} {...same} from={shown.from} at={at} />;
}
