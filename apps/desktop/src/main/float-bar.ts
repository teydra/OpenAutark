// The floating to-do button over the whole desktop (owner 18.11.2026): one always-on-top window, three looks – the dot
// (drag anywhere, tap: panel, hold: quick task – the screen at the hold's start, the words posted at the release), the panel
// (details, shot, dictate, call, send, close; one text field; shots as thumbnails; the first opening of a draft takes one shot,
// the window itself is out of every capture) and the tab (glued to an edge). Send uploads the shots and posts through the one
// task door (tasks.addLine from 'float', a kept clientId so a retry never makes a second task); Call also starts the call in
// the app's page (deps.call). While the page holds a call the dot is the call pill. Unheard recordings are kept and heard
// again (float-held.ts). Place, look and hidden live in float-bar.json (float-bar-kept.ts). Hidden (the dot's ×, a drop on its app icon – CEO
// 15.12.2026, it snaps there within HOME_SNAP – or the tray): nothing shows; FLOAT_KEYS brings it back with the panel open.
// 18.12.2026: nothing it waits for lasts forever (SHOT_MS), and it stands on a screen that is there (settle).
// Owns: the button's state, its actions and their RPC calls. Never: imports electron (the window comes from
// float-bar-window.ts), keeps a shot after the post, runs the call (the app's page does) or decides who does the task.

import { randomUUID } from 'node:crypto';
import type { BubbleCall } from '../shared/api/desktop.ts';
import { newId } from '../shared/ids.ts';
import { LINE_TEXT_MAX } from '../shared/model/task-center.ts';
import { HeldAudio, KEPT_NOTE } from './float-held.ts';
import { SpokenTakes } from './float-spoken.ts';
import type { FloatAction, FloatDeps, FloatShot, FloatView, FloatWindow } from './float-bar-types.ts';
import { HOME_SNAP } from '../shared/brand/autark-mark.ts';
import { QUICK_WORDS, quickLines, quickTarget, type QuickLine } from './float-quick.ts';
import { DOT, dotAt, dotFromTab, dotOfPanel, inside, panelAt, sizeOf, snapHome, tabAt, type FloatLook, type Rect } from './float-bar-place.ts';

export const MAX_SHOTS = 6;
/** How long the pill says "Calling…" before the page reports the call; a call that never starts drops it then. */
export const CALL_START_MS = 45_000;
/** The longest wait for a screenshot: a capture that never answers holds up neither the panel nor a hold's words. */
export const SHOT_MS = 10_000;
const UPLOAD_MS = 60_000; // one file, all of its pieces
const PIECE = 4 * 1024 * 1024; // files.uploadChunk takes no more at once; files.upload ends at 25 MB
const SLACK = 2; // DIP a scaled window may report beside the place it was given

/** The timer of FloatDeps.after when none is given. */
export const realAfter = (ms: number, fn: () => void): (() => void) => { const timer = setTimeout(fn, ms); timer.unref?.(); return () => clearTimeout(timer); };

const near = (a: Rect, b: Rect) => (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(a[key] - b[key]) <= SLACK);

export class FloatBar {
  private look: FloatLook = 'dot';
  private dot: Rect;
  private shots: FloatShot[] = [];
  private text = '';
  private note: string | undefined;
  private done = false;
  private clientId = randomUUID();
  private busy = false; private posting = Promise.resolve();
  private details: QuickLine[] | null = null; private detailsRound = 0; // the quick area: open with its lines, or closed
  private holdShot: FloatShot | null = null; // the screen at a hold's start (until the release)
  /** Recordings nobody could hear yet, in order; heard again by itself, or sent along as audio. */
  private readonly spoken = new SpokenTakes();
  private readonly held = new HeldAudio({
    later: (ms, fn) => this.later(ms, fn), hear: async (wav) => (await this.transcribe(wav)).trim(), busy: () => this.busy,
    heard: (words) => this.addWords(words), log: (line) => this.deps.log(line),
    settled: (left) => { if (!left) this.note = undefined; if (!this.hidden) this.window.redraw(); },
  });
  /** This draft had its automatic screenshot (the first opening); a sent draft starts again. */
  private autoShot = false;
  private hidden = false;
  /** The rail icon holds the bubble under the pointer (handle). */
  private pulling = false;
  /** The dot's place before the running drag (the icon's pull or its own): let go at home, it goes back there, hidden. */
  private from: Rect | null = null;
  /** Counts the panel's cancels of a take being heard: a take heard across one drops its words. */
  private hearing = 0;
  /** What only the page has: a take main has not heard yet (act 'take'), and a drag it runs. */
  private recording = false;
  private dragging = false;
  /** Only while pointOut draws: the page pulses once. */
  private here = false;
  /** The call the app's page reports, and the one asked for until the page reports it (with its expiry). */
  private call: BubbleCall | null = null;
  private calling: { conversationId: string; cancel(): void } | null = null;

  private readonly deps: FloatDeps;
  private readonly window: FloatWindow;

  constructor(deps: FloatDeps, window: FloatWindow) {
    this.deps = deps;
    this.window = window;
    const kept = deps.load();
    const area = deps.primaryArea();
    const start: Rect = kept ? { x: kept.x, y: kept.y, width: DOT, height: DOT } : { x: area.x + area.width - DOT - 16, y: area.y + Math.round(area.height * 0.6), width: DOT, height: DOT };
    this.dot = inside(start, window.workArea(start));
    this.hidden = kept?.hidden === true;
    if (kept?.look === 'tab') this.place('tab', false);
    else this.place('dot', false);
    deps.shownChanged?.(!this.hidden);
  }

  view(): FloatView {
    const call = this.call ? { title: this.call.title } : this.calling ? { title: 'Calling…' } : undefined;
    return {
      look: this.look, shots: this.shots.map((shot) => shot.thumb), text: this.text,
      ...(this.note ? { note: this.note } : {}), ...(this.done ? { done: true } : {}), ...(this.busy ? { sending: true as const } : {}), ...(this.here ? { here: true } : {}), ...(call ? { call } : {}), ...(this.details && this.look === 'panel' ? { quick: this.details } : {}),
    };
  }

  /** The bar closes for good: no timer stays behind. */
  dispose(): void { this.held.dispose(); this.stopCalling(); }

  /** Whether the bubble shows (the tray's Show/Hide entry). */
  get shown(): boolean { return !this.hidden; }

  /** The page has a recording or a drag that would be lost with it (float-bar-watch.ts). */
  get inHand(): boolean { return this.recording || this.dragging; }

  /** The shortcut: a hidden bubble comes back with the panel open; otherwise the panel opens or closes. */
  async toggle(): Promise<FloatView> {
    return this.look === 'panel' && !this.hidden ? this.act({ act: 'close' }) : this.act({ act: 'open' });
  }

  /** The tray's Show/Hide bubble: hidden keeps the draft and the place; shown comes back as the dot (or the tab, the pill). */
  setHidden(hidden: boolean): FloatView {
    if (hidden === this.hidden) return this.view();
    this.pulling = false;
    this.hidden = hidden;
    this.place(this.look === 'tab' ? 'tab' : 'dot', false);
    this.deps.shownChanged?.(!hidden);
    return this.view();
  }

  /**
   * 0.3.20 (owner 24.11.2026): the round icon in the app's left rail. `pull` brings the bubble out as the dot under the
   * pointer (also a hidden one), `move` keeps it under the pointer, `drop` leaves it where it is and keeps that place;
   * `park` (the drag ends on the icon's own place) hides it again; `press` (a click without a drag) brings a hidden bubble back to its last place and points out
   * one that is out. Main reads the pointer itself (`at`: where a pull was let go before the bubble was here).
   */
  handle(step: 'pull' | 'move' | 'drop' | 'park' | 'press', at = this.window.cursor()): void {
    if (step === 'park') { if (this.pulling) this.goHome(); return; } // lifted on the icon's own place (owner 26.11.2026): it clicks in, the bubble is off like with Hide
    if (step === 'press') { if (this.hidden) this.setHidden(false); else this.pointOut(); return; }
    if (step === 'pull') {
      if (this.hidden) { this.hidden = false; this.deps.shownChanged?.(true); }
      this.from = this.dot;
      this.dot = dotAt(at);
      this.pulling = true;
      this.place('dot', false);
      return;
    }
    if (!this.pulling) return;
    const under = inside(dotAt(at), this.window.workArea(at));
    const home = snapHome(under, this.home(), HOME_SNAP); // near the icon it sits on it
    if (step === 'drop' && home) { this.goHome(); return; }
    this.dot = home ?? under;
    const area = this.area();
    this.window.setBounds(this.look === 'call' || this.look === 'panel' ? panelAt(this.dot, area, this.look) : this.dot);
    if (step === 'drop') { this.pulling = false; this.from = null; this.keep(); }
  }

  /** It is out already (the icon is grey): to the front, on a place that can be seen, and the page lets it pulse. */
  private pointOut(): void {
    this.settle();
    this.here = true;
    this.window.show(this.look, false);
    this.here = false;
  }

  /**
   * The app's page holds this call now, or none (IPC bubbleCall). The pill shows it in place of the dot; an open panel
   * or a folded tab stays and only redraws (the tab takes the call's colour).
   */
  setCall(call: BubbleCall | null): void {
    if (call && this.calling?.conversationId === call.conversationId) this.stopCalling();
    if (JSON.stringify(call) === JSON.stringify(this.call)) return;
    this.call = call;
    this.restyle();
  }

  /** The app's page is gone (window closed, renderer died): its call – and one still starting – ended with it. */
  pageGone(): void {
    if (this.pulling) { this.pulling = false; this.keep(); }
    if (!this.call && !this.calling) return;
    this.stopCalling();
    this.call = null;
    this.restyle();
  }

  /** The bubble's own page died and a new one is there: a drag or a hold the old one held ends as it stands. */
  renewed(): void {
    this.holdShot = null;
    this.recording = this.dragging = false;
    if (!this.from || this.pulling) return;
    this.dot = { ...this.window.bounds(), ...sizeOf('dot') };
    this.from = null;
    this.keep();
  }

  /**
   * The screens changed or the PC woke up: the bubble stands in a work area that is there, in its own size. Its place is
   * kept, so it goes back when its screen does. In the hand, or opened and moved, it only comes in from outside.
   */
  settle(): void {
    if (this.pulling) return;
    const now = this.window.bounds();
    const seen = inside({ ...now, ...sizeOf(this.look) }, this.window.workArea(now));
    const free = this.from !== null || this.look === 'panel' || this.look === 'call';
    const rect = free && near(now, seen) ? now : this.spot();
    if (near(now, rect)) return;
    this.deps.log(`float bar moved from ${now.x},${now.y} to ${rect.x},${rect.y}: the screens changed`);
    this.window.setBounds(rect);
  }

  async act(action: FloatAction): Promise<FloatView> {
    this.done = false;
    switch (action.act) {
      case 'view': break;
      case 'open':
        if (this.hidden) { this.hidden = false; this.deps.shownChanged?.(true); }
        if (this.look === 'tab') this.dot = dotFromTab(this.window.bounds(), this.area());
        this.note = undefined;
        this.place('panel', true);
        if (!this.autoShot) { this.autoShot = true; await this.takeShot(); } // one automatic shot per draft
        break;
      case 'close': this.details = null; this.place('dot', false); break;
      case 'fold': this.place('tab', false); break;
      case 'unfold': this.dot = dotFromTab(this.window.bounds(), this.area()); this.place('dot', false); break;
      case 'hide': this.details = null; this.setHidden(true); break; // the dot's ×
      case 'app': this.deps.open(this.call ? { conversationId: this.call.conversationId } : {}); break;
      case 'hangup': this.hangUp(); break;
      case 'go': { const to = quickTarget(action.to); if (to) this.deps.open(to); break; }
      case 'details': { const round = ++this.detailsRound; this.details = this.details ? null : [{ text: QUICK_WORDS.loading, kind: 'wait' }]; // the head's arrow
        if (this.details) { this.window.redraw(); const lines = await quickLines(this.deps.rpc); if (round === this.detailsRound && this.details) this.details = lines; } break; }
      case 'shot': await this.takeShot(); break;
      case 'drop': this.shots.splice(action.index, 1); break;
      case 'move': { // always the look's own size: Windows grows a scaled window that is moved by setPosition alone
        const at = { x: Math.round(action.x), y: Math.round(action.y), ...sizeOf(this.look) };
        const rect = inside(at, this.window.workArea(at));
        this.dragging = true;
        if (this.look === 'dot') this.from ??= this.dot; // near its home spot the dot sits on it (the icon's pull's rule)
        this.window.setBounds(this.look === 'dot' ? snapHome(rect, this.home(), HOME_SNAP) ?? rect : rect);
        break;
      }
      case 'moved': {
        this.dragging = false;
        const now = { ...this.window.bounds(), ...sizeOf(this.look) };
        if (this.look === 'dot' && snapHome(now, this.home(), HOME_SNAP)) { this.goHome(); break; } // let go on the icon: home, like the ×
        this.from = null;
        if (this.look === 'dot') this.dot = now;
        else if (this.look === 'panel' || this.look === 'call') this.dot = dotOfPanel(now, this.window.workArea(now));
        if (this.look === 'tab') this.window.setBounds(tabAt(now, this.window.workArea(now)));
        this.keep();
        break;
      }
      case 'take': this.recording = action.on; break;
      case 'text': this.text = action.text.slice(0, LINE_TEXT_MAX); break;
      case 'hear': await this.hear(action.wav); break;
      case 'unhear': this.hearing++; this.note = undefined; break; // the panel's ×: the words still being heard go nowhere
      case 'send': await this.send(action.text, action.call === true, action.bare); break;
      case 'hold': await this.hold(); break;
      case 'quick': await this.quick(action.wav); break;
    }
    return this.view();
  }

  private home(): { x: number; y: number } | null { try { return this.deps.home?.() ?? null; } catch { return null; } }

  /** Let go at home: hidden (as with the ×) and back at its place from before the drag, ready for the next pull. */
  private goHome(): void { if (this.from) this.dot = this.from; this.from = null; this.pulling = false; this.setHidden(true); }

  private middle(): { x: number; y: number } { return { x: this.dot.x + DOT / 2, y: this.dot.y + DOT / 2 }; }

  private area(): Rect {
    return this.window.workArea(this.middle());
  }

  /** Where the look stands: the dot at its place, the others from there. */
  private spot(): Rect {
    const area = this.area();
    return this.look === 'panel' || this.look === 'call' ? panelAt(this.dot, area, this.look) : this.look === 'tab' ? tabAt(this.dot, area) : inside(this.dot, area);
  }

  /** Shows `look` – the dot is the call pill while a call runs; a hidden bubble only keeps the look for later. */
  private place(asked: FloatLook, focus: boolean): void {
    const look: FloatLook = asked === 'dot' && this.view().call ? 'call' : asked === 'call' && !this.view().call ? 'dot' : asked;
    this.look = this.hidden && look === 'panel' ? 'dot' : look;
    this.window.setBounds(this.spot());
    if (this.hidden) this.window.hide();
    else this.window.show(this.look, focus);
    this.keep();
  }

  /** The call came, changed or went: the dot and the pill swap; the panel and the tab only redraw. */
  private restyle(): void {
    if (this.look === 'dot' || this.look === 'call') this.place('dot', false);
    else if (!this.hidden) this.window.redraw();
  }

  private keep(): void {
    const look = this.look === 'tab' ? 'tab' : 'dot';
    try { this.deps.save({ x: this.dot.x, y: this.dot.y, look, ...(this.hidden ? { hidden: true } : {}) }); } catch { /* the place is a convenience */ }
  }

  /** Call: the page starts it in the chat; the pill says "Calling…" until the page reports it, at most CALL_START_MS. */
  private startCall(conversationId: string): void {
    this.stopCalling();
    const cancel = this.later(CALL_START_MS, () => { if (this.calling?.conversationId === conversationId) { this.calling = null; this.restyle(); } });
    this.calling = { conversationId, cancel };
    this.deps.call(conversationId);
  }

  private later(ms: number, fn: () => void): () => void {
    return (this.deps.after ?? realAfter)(ms, fn);
  }

  private addWords(words: string): void { this.text = this.text.trim() ? `${this.text.trimEnd()} ${words}` : words; }

  private stopCalling(): void {
    this.calling?.cancel();
    this.calling = null;
  }

  /** End: the page ends the call (and one still starting); the pill goes at once. */
  private hangUp(): void {
    const id = this.call?.conversationId ?? this.calling?.conversationId;
    this.stopCalling();
    this.call = null;
    if (id) this.deps.endCall(id);
    this.restyle();
  }

  private shoot(): Promise<FloatShot> {
    return new Promise((done, fail) => {
      const stop = this.later(SHOT_MS, () => fail(new Error('the screen did not answer.')));
      void this.deps.shot(this.middle()).then(done, fail).finally(stop);
    });
  }

  private async takeShot(): Promise<void> {
    if (this.shots.length >= MAX_SHOTS) { this.note = `${MAX_SHOTS} screenshots at most.`; return; }
    try {
      this.shots.push(await this.shoot());
    } catch (error) {
      this.note = 'No screenshot: ' + message(error);
    }
  }

  /** A hold on the dot began: the screen as it is now (the words follow at the release). */
  private async hold(): Promise<void> {
    this.holdShot = null; // never the one of a hold that became a drag
    try {
      this.holdShot = await this.shoot();
    } catch (error) {
      this.deps.log(`float bar hold shot failed: ${message(error)}`);
    }
  }

  /**
   * Owner 18.11.2026 ("drückt einfach nur drauf, spricht rein … und geht in den Task rein mit dem Bildschirm"): the
   * hold's words, heard and posted at once with the hold's shot. When nothing was heard or the post fails, the panel
   * opens with the shot and the words, so nothing is lost.
   */
  private async quick(wav: string): Promise<void> {
    const shot = this.holdShot;
    this.holdShot = null; await this.posting; // a send still running takes its words off the draft before it is set aside
    const before = { shots: this.shots, text: this.text, clientId: this.clientId, autoShot: this.autoShot };
    this.shots = shot ? [shot] : [];
    this.text = '';
    await this.hear(wav);
    if (this.text.trim() || this.held.list.length) { // words, or a recording that goes along as audio
      this.clientId = randomUUID();
      this.done = false; await this.send(this.text, false); // `done` of an earlier send does not count for this post
      if (this.done) { Object.assign(this, before); return; }
    } else {
      this.note ??= 'Nothing heard – say it again or type it.';
    }
    this.autoShot = before.autoShot || this.shots.length > 0; // the hold's shot is this draft's own
    this.shots = [...before.shots, ...this.shots].slice(0, MAX_SHOTS);
    this.text = [before.text.trim(), this.text.trim()].filter(Boolean).join(' ');
    this.place('panel', true);
  }

  private async upload(name: string, mime: string, data: Uint8Array): Promise<string> {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (bytes.length <= PIECE) return (await this.deps.rpc.call('files.upload', { name, mime, dataBase64: bytes.toString('base64') }, UPLOAD_MS)).id;
    const uploadId = newId('up'), end = Date.now() + UPLOAD_MS;
    for (let index = 0; ; index++) {
      const final = (index + 1) * PIECE >= bytes.length;
      const dataBase64 = bytes.subarray(index * PIECE, (index + 1) * PIECE).toString('base64');
      const { file } = await this.deps.rpc.call('files.uploadChunk', { uploadId, index, dataBase64, final, name, mime }, Math.max(1, end - Date.now()));
      if (!final) continue;
      if (!file) throw new Error('the upload did not finish.');
      return file.id;
    }
  }

  async moonWords(wav: string): Promise<string> {
    const data = Buffer.from(wav, 'base64');
    const fileId = await this.upload('moonwalk.wav', 'audio/wav', data);
    return (await this.deps.rpc.call('voice.transcribe', { fileId }, 120_000)).text.trim();
  }

  private async transcribe(data: Uint8Array): Promise<string> {
    const fileId = await this.upload(`dictation-${Date.now()}.wav`, 'audio/wav', data);
    return this.spoken.add(fileId, (await this.deps.rpc.call('voice.transcribe', { fileId }, 120_000)).text);
  }

  private async hear(wav: string): Promise<void> {
    const take = this.hearing, data = Buffer.from(wav, 'base64');
    if (data.length < 1000) return; // a tap, not a take
    try {
      const words = (await this.transcribe(data)).trim();
      if (take !== this.hearing) return; // cancelled meanwhile
      if (words) this.addWords(words);
      this.note = undefined;
    } catch (error) {
      if (take !== this.hearing) return;
      this.deps.log(`float bar hear failed: ${message(error)}`);
      this.held.add(data); // kept: its words come as soon as it is heard
      this.note = KEPT_NOTE;
    }
  }

  private async send(text: string, call: boolean, bare = false): Promise<void> { // bare: shots and held recordings stay
    if (this.busy) return;
    const words = (this.text = text.slice(0, LINE_TEXT_MAX)).trim(), shots = bare ? [] : [...this.shots]; // what is added while the post runs stays
    if (!words && !shots.length && (bare || !this.held.list.length)) { this.note = 'Type or say what should be done.'; return; }
    this.busy = true; let posted = (): void => {}; this.posting = new Promise((done) => { posted = done; });
    const audio = bare ? [] : [...this.held.list]; // what goes along; a recording held while the post runs stays for the next send
    try {
      const attachments: Array<{ fileId: string; name: string }> = [];
      for (const [index, shot] of shots.entries()) {
        const name = `screen-${index + 1}.jpg`;
        attachments.push({ fileId: await this.upload(name, shot.mime, shot.data), name });
      }
      for (const [index, wav] of audio.entries()) {
        const name = `dictation-${index + 1}.wav`;
        attachments.push({ fileId: await this.upload(name, 'audio/wav', wav), name });
      }
      const { tasks: [task] } = await this.deps.rpc.call('tasks.addLine', { text: words, ...this.spoken.along(words, attachments, audio.length), clientId: this.clientId, from: 'float' }, 60_000);
      this.spoken.sent(words);
      if (call && task.assigneeKind === 'agent' && task.assigneeId) {
        const chat = await this.deps.rpc.call('chats.direct', { memberId: task.assigneeId });
        this.startCall(chat.id); // the window stays where it is: the pill shows the call
      } else if (call) {
        this.deps.open({ taskId: task.id });
      }
      this.shots = this.shots.filter((shot) => !shots.includes(shot));
      this.text = this.text.trim().startsWith(words) ? this.text.trim().slice(words.length).trim() : '';
      this.note = undefined;
      this.held.sent(audio); // cleared only now that the post succeeded
      this.clientId = randomUUID();
      this.autoShot = this.shots.length > 0;
      this.place('dot', false);
      this.done = true;
    } catch (error) {
      this.note = 'Not sent: ' + message(error);
      this.deps.log(`float bar post failed: ${message(error)}`);
    } finally {
      this.busy = false; posted();
    }
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'error';
}
