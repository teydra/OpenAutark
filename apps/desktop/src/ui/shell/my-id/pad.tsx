// Owns: the place for the app's number keys. A fresh entry gets fresh keys. The matching call goes through door.ts like
// every other; the phone accepts it only for what the person just typed on its own keys. Never: a keyboard on a PC.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { canScan, fourHere, onNewPort, onPad, tellPad } from './door.ts';

let pads = 0;

interface Keys {
  mode: 'connect' | 'enter' | 'again';
  busy: boolean;
  waits?: boolean; // the retry key alone has to wait; a scanned code may go at once
  group?: string;
  places?: 2 | 4; // of the digits to enter
  instead?: boolean;
  newNumbers?: boolean; // label only; the call stays 'again'
  press: (call: string, value: string) => void;
}

export function PhonePad(props: Keys) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const { mode, group, instead, newNumbers, places } = props;
  const scan = mode !== 'enter' && canScan();
  const paste = mode === 'connect' && fourHere();
  useLayoutEffect(() => {
    const id = String(++pads);
    const off = onPad((message) => {
      if (message.id !== id || latest.current.busy || typeof message.call !== 'string') return;
      if (message.call === mode ? latest.current.waits : !(scan && message.call === 'scan')) return;
      latest.current.press(message.call, typeof message.value === 'string' ? message.value : '');
    });
    let frame = 0;
    let last = '';
    // Menus move while opening and when text, keyboard or scroll position changes. Only changed bounds cross the port.
    const place = () => {
      const field = box.current;
      if (!field) return;
      const { x, y, width, height } = field.getBoundingClientRect();
      let top = 0;
      let bottom = innerHeight;
      for (let parent = field.parentElement; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowY === 'visible') continue;
        const bounds = parent.getBoundingClientRect();
        top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom);
      }
      const where = { id, mode, group, instead, newNumbers, places, scan, paste, busy: latest.current.busy, waits: !!latest.current.waits, viewport: innerWidth, x, y, width, height, from: top - y, to: bottom - y };
      const next = JSON.stringify(where);
      if (last !== next && tellPad(where)) last = next;
      frame = requestAnimationFrame(place);
    };
    const offPort = onNewPort(() => { last = ''; });
    place();
    return () => { cancelAnimationFrame(frame); offPort(); off(); tellPad({ id }); };
  }, [mode, group, instead, newNumbers, places, scan, paste]);
  return <div data-first tabIndex={-1} ref={box} style={{ width: '100%', flexShrink: 0, height: mode === 'again' ? 52 : mode === 'enter' ? 260 : 312 }} />;
}
