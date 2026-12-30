// The settings of the own camera's picture, one small card: the picture as it goes out, dragged to move the section, with Zoom,
// Turn, Mirror and Reset; where the caller can take another camera (`choose`) and there is more than one, their names too.
// It opens from the camera button of a meeting, the strip of a call and a video recorder that is ready.
// With the camera off it opens the camera for this card alone (`open`), so a person sets the picture before anyone sees it.
// Owns: the button, the card and that private camera. Never: what a look means or where it is kept (camera-look.ts, camera-picture.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import { friendlyError, openIfWanted, stopStream } from '../blocks/ui/recorder.ts';
import { chosenAudio } from '../chat/call/audio-devices.ts';
import { deviceChoices, devices as listDevices, type DeviceLists } from '../chat/call/device-list.ts';
import { Popover } from '../lib/popover.tsx';
import { Icon } from '../lib/ui.tsx';
import { dragged, isPlain, lookOf, MOST_ZOOM, setLook, type Turn } from './camera-look.ts';
import { cameraOf, canSetPicture, pictureTurns } from './camera-picture.ts';
import { DeviceRows } from '../meeting/device-rows.ts';

interface PictureProps {
  /** The camera that is on. */
  stream?: MediaStream | null;
  /** Opens the same camera while it is off. */
  open?: () => Promise<MediaStream>;
  /** What the picture is, in a few words. */
  says: string;
  /** Takes another camera (undefined: the standard one), here and in what is already on. */
  choose?: (camera: string | undefined) => unknown;
}

/** `caret`: a small arrow on another button, else a button of its own. */
export function CameraPicture(props: PictureProps & { caret?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!canSetPicture() || (!props.stream && !props.open)) return null;
  return (
    <>
      <button ref={anchor} type="button" class={props.caret ? 'call-audio-line compact' : 'button secondary small'} title={props.choose ? 'Choose the camera; turn, mirror or zoom its picture' : 'Turn, mirror or zoom the camera picture'}
        aria-haspopup="dialog" aria-expanded={open} aria-label="Camera picture" onClick={() => setOpen(!open)}>
        <Icon name="camera" size={16} />
        {props.caret ? <Icon name="caret-down" size={12} /> : 'Adjust'}
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="top-start" label="Camera picture" width={300} class="camera-picture" floats>
        {open && <Card stream={props.stream} open={props.open} says={props.says} choose={props.choose} />}
      </Popover>
    </>
  );
}

function Card(props: PictureProps) {
  const [own, setOwn] = useState<MediaStream | null>(null);
  const [error, setError] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const on = !!props.stream;
  const stream = props.stream ?? own;
  const chosen = props.choose ? chosenAudio.value.camera : undefined;
  const [lists, setLists] = useState<Partial<DeviceLists>>({});
  void pictureTurns.value; // another camera in the same stream has another look: draw the card again

  useEffect(() => {
    if (!props.choose) return undefined;
    const list = () => void listDevices().then(setLists);
    list(); // names come once a camera was allowed, so again when one is open
    navigator.mediaDevices?.addEventListener?.('devicechange', list);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', list);
  }, [!!stream]);

  useEffect(() => {
    if (on || !props.open) return undefined;
    let wanted = true;
    let mine: MediaStream | undefined;
    setError('');
    openIfWanted(props.open(), () => wanted, stopStream).then((next) => { mine = next; if (next) setOwn(next); }, (reason: unknown) => { if (wanted) setError(friendlyError(reason)); });
    return () => { wanted = false; setOwn(null); if (mine) stopStream(mine); };
  }, [on, chosen]);
  useEffect(() => {
    if (!video.current) return;
    video.current.srcObject = stream;
    if (stream) void video.current.play().catch(() => undefined);
  }, [stream]);

  const camera = stream ? cameraOf(stream) : undefined;
  const look = lookOf(camera ?? '');
  const set = (patch: Parameters<typeof setLook>[1]) => { if (camera) setLook(camera, patch); };
  const move = (right: number, down: number) => set(dragged(lookOf(camera ?? ''), right, down)); // the look of now: moves come faster than the card is drawn again
  const drag = (event: PointerEvent) => {
    const { width, height } = video.current!.getBoundingClientRect();
    if (from.current && width && height) move((event.clientX - from.current.x) / width, (event.clientY - from.current.y) / height);
    if (from.current) from.current = { x: event.clientX, y: event.clientY };
  };
  const arrows = (event: KeyboardEvent) => {
    const step = ({ ArrowLeft: [0.05, 0], ArrowRight: [-0.05, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] } as Record<string, [number, number]>)[event.key];
    if (step && look.zoom > 1) { event.preventDefault(); move(...step); }
  };
  return (
    <>
      <div class="camera-picture-view">
        <video ref={video} class={look.zoom > 1 ? 'moves' : undefined} muted playsInline autoplay hidden={!stream} tabIndex={look.zoom > 1 ? 0 : -1}
          aria-label={look.zoom > 1 ? 'Your camera picture. Drag it or use the arrow keys to move the section.' : 'Your camera picture'}
          onPointerDown={(event) => { from.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={drag} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} onKeyDown={arrows} />
        {!stream && <Icon name="camera" size={24} />}
      </div>
      <p class={error ? 'camera-picture-error' : 'muted'} role={error ? 'alert' : undefined}>
        {error || (look.zoom > 1 ? 'Drag the picture to move the section.' : on ? props.says : 'Only you see this. Your camera is off for the others.')}
      </p>
      {props.choose && <DeviceRows sections={deviceChoices(lists, chosenAudio.value, ['camera'], (_, id) => void props.choose!(id || undefined))} />}
      <label class="camera-picture-zoom">
        <span>Zoom</span>
        <input type="range" min={1} max={MOST_ZOOM} step={0.05} value={look.zoom} disabled={!camera} onInput={(event) => set({ zoom: Number(event.currentTarget.value) })} />
      </label>
      <div class="camera-picture-actions">
        <button type="button" class="button secondary" disabled={!camera} onClick={() => set({ turn: ((look.turn + 90) % 360) as Turn })}><Icon name="arrow-clockwise" size={16} />Turn</button>
        <button type="button" class={`button secondary${look.mirror ? ' on' : ''}`} disabled={!camera} aria-pressed={look.mirror} onClick={() => set({ mirror: !look.mirror })}>Mirror</button>
        <button type="button" class="button ghost" disabled={!camera || isPlain(look)} onClick={() => set({ turn: 0, mirror: false, zoom: 1, x: 0.5, y: 0.5 })}>Reset</button>
      </div>
    </>
  );
}
