// The meeting's AI voice on a phone app call: the voice joins the meeting's call over the Audio Port's own connection logic
// (in-process: no server, no token, the port's setting stays off), then the phone's sound (line.ts) is joined to it. The voice
// comes first, so the owner goes on talking until the AI is really there. A call the AI answers itself is
// answered only once both stand: an app's fast audio (AAudio) passes the line by when the app opened it before the line. One at a time.
// An ordinary phone call (sim) is answered by its helper itself, which comes first there: it knows at once where a phone cannot do it.
// An app's helper whose link went comes back: the voice stays on the meeting's call and takes the line up again (AWAY_MS).
// The owner comes in by the meeting (owner-on-call.ts); when the AI leaves, that call is over for them too.
// How each of the two ended, on whose side, and how much sound went through stands in the log.
// Owns: the pair of connections and their end. Never: whether the AI may talk, or the meeting's lines (meetings.ts).

import type { RuntimeServices } from '../../contracts.ts';
import type { CommandPipe } from '../../phone/adb-pipe.ts';
import { isPrivatePhoneCall } from '../../../shared/text/chat-names.ts';
import { portLink, type AudioPortDeps, type PortSocket } from '../audio-port/server.ts';
import { TRANSPORT } from '../voice/engine-choice.ts';
import type { VoiceCalls } from '../voice/voice-calls.ts';
import { ownerOnCall, type OwnerOnCall } from './owner-on-call.ts';
import { callAudio, callLineCommand, endHelper, HANG_UP_MS, simLineCommand, type CallAudio, type Told } from './line.ts';

export interface TalkTarget {
  meetingId: string; deviceId: string; agentId: string; app: string; label: string;
  /** The call still rings: answers it, and resolves when it is on. `go`: the helper of an ordinary phone call does it. */
  answer?: (go: () => Promise<void>) => Promise<void>;
  /** An ordinary phone call. `deaf`: the Android build on which this phone let no sound of a call through; `heard` keeps the
   *  build it was so on, or undefined once a caller was heard. */
  sim?: { deaf: string | undefined; heard(deaf: string | undefined): void };
  /** The app's sound: true at its first sample that is not digital silence, false once when none came for UNHEARD_MS. */
  sound?: (heard: boolean) => void;
}
/** 'talking', 'stopped' (ended while it started) or the one sentence that says what is missing; `ended`: an ordinary phone call
 *  was answered before that showed, and is hung up again. */
export type TalkStart = 'talking' | 'stopped' | { why: string; ended?: true };
/** `left`: an ordinary phone call ended, or the person took another one; nothing had to be hung up. `why`: a sentence for the meeting. */
export type Lost = (left?: true, why?: string) => void;

export type TalkDeps = Pick<AudioPortDeps, 'services' | 'log' | 'realtime' | 'voice' | 'leg'> & {
  /** Brings the agent into the call: only the posts of an agent that is in are said (live/voice-events.ts). */
  seat?(callId: string, agentId: string): void;
  /** How long a ready helper may send nothing (line.ts). */
  quietMs?: number;
  unheardMs?: number;
  firstWordMs?: number;
  awayMs?: number;
};

/** An app whose sound Android keeps back gives nothing but zeros, from the first second on. */
const UNHEARD_MS = 20_000;
/** From the moment the call is really on: who picks up says something after about this long when the other side does not. */
const FIRST_WORD_MS = 1_500;
const SPEAK_FIRST = 'The call is on, and nobody has said anything yet. I speak first now.';
/** Without its helper the app has the phone's own microphone. This long the voice waits for the phone to be back, asking each AGAIN_MS. */
const AWAY_MS = 20_000;
const AGAIN_MS = 1_000;

const CANNOT = 'Your AI cannot talk on this call';
const NO_VOICE = `${CANNOT}: it needs ChatGPT Live or GPT-Live, and neither is free now.`;
const DEAF = `${CANNOT}: this phone kept the sound of an ordinary call to itself. To let it try again, choose the agent for them again in the settings, under Calls from your phone.`;
const NO_ACCESS = `${CANNOT}: turn on Full access in Autark on the phone (Settings, Meetings).`;

/** The client end of a link that lives in this process. */
class Loop implements PortSocket {
  readyState = 1;
  audio: ((pcm: Uint8Array) => void) | undefined;
  private readonly frame: (frame: { t: string; callId?: string; message?: string; reason?: string }) => void;
  private readonly listeners: Array<(data: unknown, binary: boolean) => void> = [];

  constructor(frame: Loop['frame']) { this.frame = frame; }
  on(event: string, listener: (data: unknown, binary: boolean) => void): void { if (event === 'message') this.listeners.push(listener); }
  send(data: string | Uint8Array): void {
    if (typeof data === 'string') this.frame(JSON.parse(data));
    else this.audio?.(data);
  }
  close(): void { this.readyState = 3; }
  /** From this end into the link. */
  say(frame: object): void { for (const listener of this.listeners) listener(JSON.stringify(frame), false); }
  hear(pcm: Uint8Array): void { for (const listener of this.listeners) listener(Buffer.from(pcm), true); }
}

/** `why`: for the log. */
interface Run { meetingId: string; over: boolean; end: (why: string, keep?: boolean) => void }

export class AppCallTalk {
  private readonly deps: TalkDeps;
  private run: Run | undefined;
  /** The helper that last answered an ordinary phone call, until its last act: it may outlive its run by a moment. */
  private line: { meetingId: string; told: Told } | undefined;

  constructor(deps: TalkDeps) { this.deps = deps; }

  talking(meetingId: string): boolean { return this.run?.meetingId === meetingId; }

  /** An ordinary phone call the helper on the phone answered and still holds: only that helper knows when it is over. */
  holds(meetingId: string): boolean {
    return this.line?.meetingId === meetingId && !!this.line.told.gone && !this.line.told.last;
  }

  /** `lost` is called once, when it ends without stop() after it was 'talking'. */
  async start(target: TalkTarget, lost: Lost): Promise<TalkStart> {
    if (this.run) return { why: `${CANNOT}: it is already talking on another one.` };
    const s: RuntimeServices = this.deps.services();
    const voice: VoiceCalls | undefined = this.deps.voice();
    // any free WebRTC voice does: a caller's voice is picked among those only (voice-calls.ts)
    if (!voice || !voice.candidates().some(({ offer }) => offer.available && TRANSPORT[offer.id] === 'webrtc')) return { why: NO_VOICE };
    const pipe = s.phones?.fullAccessPipe;
    if (!pipe) return { why: NO_ACCESS };

    const { sim } = target;
    const told: Told = {};
    if (sim) this.line = { meetingId: target.meetingId, told };
    const since = s.clock.now();
    let lease: CommandPipe | undefined;
    let early: string | undefined;
    let audio: CallAudio | undefined;
    let callId: string | undefined;
    let owner: OwnerOnCall | undefined;
    let live = false;
    let heard = false;
    let unheard: ReturnType<typeof setTimeout> | undefined;
    let silent: ReturnType<typeof setTimeout> | undefined;
    let away: ReturnType<typeof setTimeout> | undefined;
    let settle: (why: string | undefined) => void = () => undefined;
    const attached = new Promise<string | undefined>((resolve) => { settle = resolve; });
    const run: Run = { meetingId: target.meetingId, over: false, end: () => undefined };
    const unexpected = (why: string, detail?: string, left?: true, said?: string) => {
      if (run.over) return;
      if (!live) early = `${CANNOT}: ${why}.`; // nobody stopped it: the meeting says why
      run.end(detail ? `${why}: ${detail}` : why);
      if (live) lost(left, said);
    };
    /** Over before it was 'talking': by stop(), or by itself. */
    const gone = (): TalkStart => (early ? { why: early } : 'stopped');
    const loop = new Loop((frame) => {
      if (frame.t === 'attached') { callId = frame.callId; settle(undefined); }
      else if (frame.t === 'error') settle(frame.message ?? 'the voice did not start');
      else if (frame.t === 'ended') { settle(frame.reason ?? 'the voice closed'); unexpected('the voice closed', frame.reason); }
      else if (frame.t === 'transcript' || frame.t === 'speaking') clearTimeout(silent); // somebody has the word
    });
    // the meeting's title is the caller's name, or "WhatsApp call" where the phone knew none
    const name = s.chats.get(target.meetingId)?.title.replace(/ call$/i, '') || target.label;
    const link = portLink(loop, { ...this.deps, phoneAudio: { name } }, () => undefined);
    run.end = (why, keep) => {
      run.over = true;
      s.log.info('app call: the voice left', { meetingId: target.meetingId, callId, app: target.app, why, talked: live, seconds: Math.round((s.clock.now() - since) / 1000) });
      for (const timer of [unheard, silent, away]) clearTimeout(timer);
      if (this.run === run) this.run = undefined;
      settle(undefined); // first: the link's own 'ended' below is no refusal
      if (audio) audio.close(keep);
      else if (lease) endHelper(lease); // still starting: it must not outlive what stopped it
      loop.audio = undefined;
      owner?.close();
      if (callId && isPrivatePhoneCall(s.chats.get(target.meetingId)?.settings)) this.deps.log.end(callId);
      loop.say({ t: 'end' });
      link.close('ended');
    };
    this.run = run;
    const fail = (why: string): TalkStart => {
      if (run.over) return gone();
      run.end(why);
      return { why };
    };

    const label = target.label.replace(/[^\w .+()-]/g, '').trim().slice(0, 40) || 'app';
    /** Both answer with the end, where there is one. */
    const voiceOn = async (): Promise<TalkStart | undefined> => {
      // the error is settled before the link's own 'ended' can reach unexpected(): fail() then says why
      loop.say({ t: 'attach', chatId: target.meetingId, source: `caller:${label}` });
      const refused = await attached;
      if (refused !== undefined) return run.over ? { why: `${CANNOT}: ${refused}` } : fail(`${CANNOT}: ${refused}`);
      if (run.over) return gone();
      owner = ownerOnCall(s, this.deps.log, { conversationId: target.meetingId, callId: callId! }, { voice: (pcm) => loop.hear(pcm), phone: (pcm) => { if (live) audio?.write(pcm); } });
      return undefined;
    };
    const hear = (pcm: Uint8Array) => {
      if (!live) return;
      if (away) { clearTimeout(away); away = undefined; }
      if (!heard && pcm.some((byte) => byte !== 0)) { heard = true; clearTimeout(unheard); sim?.heard(undefined); target.sound?.(true); }
      owner?.caller(pcm);
    };
    /** The helper on the phone, ready; else why there is none. */
    const helperOn = async (): Promise<string | undefined> => {
      const opened = await pipe(target.deviceId, sim ? simLineCommand() : callLineCommand(target.app));
      if (run.over) { if (opened.lease) endHelper(opened.lease); return undefined; }
      if (!opened.lease) return opened.why ? `${CANNOT}: ${opened.why}` : NO_ACCESS;
      const mine = lease = opened.lease;
      let flow: CallAudio['flow'] | undefined;
      const ended = mine.exited.then((code) => {
        const by = told.quiet ? 'this PC, as no sound came any more' : run.over ? 'this PC' : code === null ? 'the connection' : 'the phone';
        s.log.info('app call: the helper on the phone ended', { meetingId: target.meetingId, app: target.app, by, code, error: told.error, ...flow });
        return code;
      });
      const started = await callAudio(mine, undefined, this.deps.quietMs, told);
      flow = started.flow;
      if (run.over) { started.close(); return undefined; }
      audio = started;
      audio.onAudio(hear);
      void audio.over.then(async () => {
        // no word of a fault: the link went, or the helper ended itself as nothing came from here any more
        if (!sim && live && !run.over && !told.error && !await ended) return back();
        const left = told.last === 'left' || undefined;
        if (told.gone && !told.last) await this.afterKill(pipe, target.deviceId, told);
        unexpected(told.error ?? 'the helper on the phone stopped', told.last, left);
      });
      return undefined;
    };
    const back = async (): Promise<void> => {
      audio = undefined;
      const awayMs = this.deps.awayMs ?? AWAY_MS;
      away ??= setTimeout(() => unexpected('the phone stayed away', told.error, undefined, `The connection to your phone was gone for more than ${Math.round(awayMs / 1000)} seconds.`), awayMs);
      for (;;) {
        delete told.quiet;
        delete told.error;
        const missing = await helperOn().catch((error) => String(error));
        if (run.over || !missing) return; // its first sound says that the phone is back (hear)
        await new Promise((resolve) => { setTimeout(resolve, Math.min(AGAIN_MS, awayMs / 4)); });
      }
    };
    const lineOn = async (): Promise<TalkStart | undefined> => {
      const missing = await helperOn();
      if (run.over) return gone();
      return missing ? fail(missing) : sim?.deaf && told.build === sim.deaf ? fail(DEAF) : undefined;
    };
    try {
      const end = sim ? await lineOn() ?? await voiceOn() : await voiceOn();
      if (end) return end;
      this.deps.seat?.(callId!, target.agentId); // before the phone's sound is joined: what the agent posts from here on is said
      const none = sim ? undefined : await lineOn();
      if (none) return none;
      if (target.answer) {
        await target.answer(() => audio!.go());
        if (run.over) return gone();
      }
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      const result = fail(`${CANNOT}: ${said.replace(/\.$/, '')}.`);
      if (told.deaf && told.build) sim?.heard(told.build);
      if (!told.gone || result === 'stopped') return result;
      await audio!.over; // its last act says what became of the call
      for (let i = 0; !told.last && i < 100; i++) await new Promise((resolve) => { setTimeout(resolve, 100); });
      return told.last === 'left' ? result : { ...(result as { why: string }), ended: true };
    }
    live = true;
    unheard = setTimeout(() => {
      if (heard || run.over) return;
      if (told.build) sim?.heard(told.build);
      target.sound?.(false);
    }, this.deps.unheardMs ?? UNHEARD_MS);
    unheard.unref();
    loop.audio = (pcm) => owner?.ai(pcm);
    silent = setTimeout(() => {
      try { voice.sessionOf(callId!)?.tell(SPEAK_FIRST); } catch { /* the call ends: its 'ended' frame says so */ }
    }, this.deps.firstWordMs ?? FIRST_WORD_MS);
    return 'talking';
  }

  /** A killed helper leaves the call on with the microphone off: a second one ends the call and gives the microphone back.
   *  Where the link is dead too, the first one was not killed and does both itself. */
  private async afterKill(pipe: NonNullable<NonNullable<RuntimeServices['phones']>['fullAccessPipe']>, deviceId: string, told: Told): Promise<void> {
    for (let i = 0; i < 2; i++) {
      try {
        const { lease } = await pipe(deviceId, simLineCommand(true));
        if (!lease) continue;
        lease.child.stdout?.on('data', () => undefined);
        lease.child.stderr?.on('data', () => undefined);
        endHelper(lease, false, HANG_UP_MS);
        if (await lease.exited === 0) break;
      } catch { /* once more */ }
    }
    told.last = 'hung up';
  }

  /** Ends the helper and the voice's call at once; an app's call goes on, and so does an ordinary one where the person has it
   *  now (`keep`). Without that the helper hangs up what it answered, so no caller stays with an open microphone. */
  stop(meetingId?: string, keep?: boolean): void {
    const run = this.run;
    if (!run || (meetingId !== undefined && run.meetingId !== meetingId)) return;
    run.end('stopped by Autark or the person', keep);
    this.line = undefined; // whoever stops it has decided: what the phone reports from here on counts again
  }
}
