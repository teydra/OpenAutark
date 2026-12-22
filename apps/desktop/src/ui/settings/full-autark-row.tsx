// Settings › Security: the Full Autark row under the mode, in Trust AI mode (owner 19.12.2026). Off: "Sign to switch on"
// opens the words the person signs with a field to draw in (mouse, finger or pen). On: since when, the drawing, and
// "Switch off", which needs no signature.
// Owns: the row, the drawing field and its unsent strokes. Never: the words (shared/model/full-autark.ts), the stored
// state or who may sign (runtime).

import { useState } from 'preact/hooks';
import { drawnEnough, FULL_AUTARK_WORDS, MAX_POINTS, MAX_STROKES, type Stroke } from '../../shared/model/full-autark.ts';
import { rpc } from '../lib/rpc.ts';
import { Button } from '../lib/ui.tsx';
import { Row, useAsync, useBusy } from './controls.tsx';

const WIDTH = 300;
const HEIGHT = 100;
const share = (n: number): number => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
const pathOf = (line: Stroke): string => line.reduce((path, n, i) => path + (i % 2 ? ` ${n * HEIGHT}` : `${i ? ' L' : 'M'}${n * WIDTH}`), '');

function Lines(props: { strokes: readonly Stroke[] }) {
  return <>{props.strokes.map((line, i) => <path key={i} d={pathOf(line)} vector-effect="non-scaling-stroke" />)}</>;
}

/** The field to sign in: each press starts a line, moving draws it. */
function SignatureField(props: { strokes: readonly Stroke[]; onChange: (change: (strokes: Stroke[]) => Stroke[]) => void }) {
  const at = (event: PointerEvent & { currentTarget: SVGSVGElement }): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [share((event.clientX - box.left) / box.width), share((event.clientY - box.top) / box.height)];
  };
  return (
    <svg class="sec-sign-field" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Signature field"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = at(event);
        props.onChange((strokes) => (strokes.length < MAX_STROKES ? [...strokes, point] : strokes));
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const point = at(event);
        props.onChange((strokes) => {
          const points = strokes.reduce((sum, line) => sum + line.length / 2, 0);
          return strokes.length && points < MAX_POINTS ? [...strokes.slice(0, -1), [...strokes[strokes.length - 1], ...point]] : strokes;
        });
      }}>
      <Lines strokes={props.strokes} />
    </svg>
  );
}

export function FullAutarkRow(props: { editable: boolean }) {
  const loaded = useAsync(() => rpc.call('security.fullAutark', undefined), []);
  const [open, setOpen] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [busy, run] = useBusy();
  const state = loaded.data;
  if (!state) return null;
  const close = () => { setOpen(false); setStrokes([]); };
  const sign = () => void run(() => rpc.call('security.signFullAutark', { signature: strokes }), 'Could not switch on Full Autark')
    .then((next) => { if (next) { loaded.set(next); close(); } });
  const end = () => void run(() => rpc.call('security.endFullAutark', undefined), 'Could not switch off Full Autark')
    .then((next) => { if (next) loaded.set(next); });
  const since = state.on && state.signedAt ? `On – signed ${new Date(state.signedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. ` : '';
  return (
    <div class="sec-full">
      <Row label="Full Autark" hint={`${since}Managers keep working by themselves until they decide to stop or you stop them. It works best with the strongest model, such as the newest Fable or Astra.`} reserve={2}>
        {state.on && state.signature && (
          <svg class="sec-signed" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Your signature"><Lines strokes={state.signature} /></svg>
        )}
        {props.editable && (state.on
          ? <Button variant="secondary" class="small" busy={busy} onClick={end}>Switch off</Button>
          : !open && <Button variant="secondary" class="small" onClick={() => setOpen(true)}>Sign to switch on</Button>)}
      </Row>
      {open && !state.on && (
        <div class="sec-sign">
          <p class="sec-sign-words">{FULL_AUTARK_WORDS}</p>
          <SignatureField strokes={strokes} onChange={setStrokes} />
          <div class="sec-sign-actions">
            <span class="sec-sign-hint">Draw your signature. It stays on this PC.</span>
            <Button variant="ghost" class="small" disabled={busy} onClick={close}>Cancel</Button>
            <Button variant="ghost" class="small" disabled={busy || !strokes.length} onClick={() => setStrokes([])}>Clear</Button>
            <Button variant="primary" class="small" busy={busy} disabled={!drawnEnough(strokes)} onClick={sign}>Sign and switch on</Button>
          </div>
        </div>
      )}
    </div>
  );
}
