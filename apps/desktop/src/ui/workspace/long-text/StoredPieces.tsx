// How a view reads a long stored file (25.12.2026). On a PC the view stands at once and asks for its pieces itself. In a
// phone app the first piece comes before the view: from the phone when it holds the file, else over its link – so a file
// that is only on the PC says so there in the same words as every other one, comes by itself with the connection, and a
// text that stands stays when the connection goes.
// Owns: that first piece, and what stands until it is here. Never: draws the file, or decides where bytes come from (lib/file-piece.ts).

import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { MediaNote } from '../../blocks/ui/media-link.tsx';
import { pieceAt, piecesAfter, type Piece } from '../../lib/file-piece.ts';
import { errorText } from '../../lib/rpc.ts';
import { Spinner } from '../../lib/ui.tsx';
import { ON_PC, usePhoneWait } from '../../pwa/away.ts';
import { onPhoneLink } from '../../pwa/phone-link.ts';
import type { LongTextProps } from './LongText.tsx';

type Ask = LongTextProps['ask'];

/** Another file is another view: give it a `key`. */
export function StoredPieces({ id, children }: { id: string; children: (ask: Ask) => ComponentChildren }) {
  if (onPhoneLink()) return <FirstPiece id={id}>{children}</FirstPiece>;
  return <>{children((offset, wanted) => pieceAt(id, offset, wanted))}</>;
}

/** The first piece before the view, also on a PC: for a file whose first bytes say which view it gets. */
export function FirstPiece({ id, children }: { id: string; children: (ask: Ask, first: Piece) => ComponentChildren }) {
  const [first, setFirst] = useState<Piece | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { away, late, again } = usePhoneWait(!first, failed ? undefined : id);
  const life = useMemo(() => ({ over: false }), []);
  useEffect(() => () => { life.over = true; }, []);
  const ask = useMemo(() => first && piecesAfter(id, first, () => !life.over), [first]);
  useEffect(() => {
    let alive = true;
    setFailed('');
    pieceAt(id, 0, () => alive).then((piece) => { if (alive) setFirst(piece); }, (error: unknown) => { if (alive) setFailed(errorText(error)); });
    return () => { alive = false; };
  }, [attempt, again]);
  if (first && ask) return <>{children(ask, first)}</>;
  if (away) return <p class="pane-note">{ON_PC}</p>;
  if (failed) return <MediaNote text={`Couldn't load this file. ${failed}`}><button type="button" class="button secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</button></MediaNote>;
  return late ? <Spinner label="Loading file" /> : null;
}
