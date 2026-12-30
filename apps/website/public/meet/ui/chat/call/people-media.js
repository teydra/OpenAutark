// Four fixed transceivers: microphone, agent voice (or a guest’s tab), camera and screen.
// Owns: the four send/receive slots of a peer connection and their track swaps. Never: negotiates (people-audio.ts) or decides what goes on a slot (people-call.ts).
                                                                         

                                                                                                                
                             
                                                               
                                     
                                                              
 
                           
                              
                    
                              
                                                
 
/** The part of RTCPeerConnection the slots use. */
                           
                                                                                                 
                                         
 

/** What this window sends beside its microphone, on one connection. */
                           
                                 
                                                                                                                  
                     
                                                                                                                              
                                                                                                                           
                                                                      
                                  
 

/** What one peer sends beside its microphone. `voiced`: it carries the agents' live voice now. */
                            
                      
                         
                  
                                                       
                                   
                                                               
               
                                                                        
                    
 

/** The most each person is sent: the picture's size (it is scaled down to fit), its rate and bits per second. */
                                                                                         
export const VIDEO_CAPS                                  = {
  camera: { width: 640, height: 360, fps: 15, bitrate: 600_000 },
  screen: { width: 1280, height: Infinity, fps: 8, bitrate: 1_500_000 },
};
/** A camera's caps while it goes to one other person alone, whose window takes it (people-audio.ts LARGE). */
export const CAMERA_LARGE           = { width: 1280, height: 720, fps: 30, bitrate: 1_700_000 };

/** Keep the screen readable; the camera alongside it is a thumbnail. */
const COMPANION           = { width: 320, height: 180, fps: 10, bitrate: 250_000 };

/** A phone or tablet, in the app or a browser: it neither sends nor takes the large picture, what that costs it is not measured. */
export function handheld(userAgent = globalThis.navigator?.userAgent ?? '', touch = globalThis.matchMedia?.('(pointer: coarse)').matches === true)          {
  return touch || /Android|iPhone|iPad|iPod/i.test(userAgent);
}

/** VP8 alone (with its retransmission): the SDP stays small enough for a signal. */
export const vp8Codecs = ()            => RTCRtpReceiver.getCapabilities?.('video')?.codecs.filter((codec) => /\/(vp8|rtx)$/i.test(codec.mimeType)) ?? [];

/** How far a `kind` picture of this size is scaled down before it is sent (1: as it is). A phone's upright camera gets the same cap, turned. */
export function scaleDown(kind               , size                                     , cap = VIDEO_CAPS[kind])         {
  const { width = 0, height = 0 } = size;
  const upright = kind === 'camera' && height > width;
  return Math.max(1, (upright ? height : width) / cap.width, (upright ? width : height) / cap.height);
}

export class PeerSlots {
                   pc          ;
                   codecs                 ;
                   sendOnly         ;
          voice           ;
          camera           ;
          screen           ;
          sent                                                                                                       = { voice: null, camera: null, screen: null };
          out           = { voice: null, video: null };
          queue                = Promise.resolve();
          voiceOn = false;
          tabOn = false;
          large = false;
          cameraCap                      ; // undefined: this track has not taken its size yet
          closed = false;
          retry                                ;
          selected                                       = 'off';
          heard                                                                      = {};

  constructor(pc          , codecs                  = () => [], sendOnly = false) {
    this.pc = pc;
    this.codecs = codecs;
    this.sendOnly = sendOnly;
  }

  /** The offerer's side: makes the three slots, after the microphone's, before the offer. */
  make()       {
    this.pc.addTransceiver('audio', { direction: 'sendrecv' });
    this.pc.addTransceiver('video', { direction: 'sendrecv' });
    this.pc.addTransceiver('video', { direction: 'sendrecv' });
    this.take();
  }

  /** Finds the three slots (the answerer: once the offer is set) and says they send too; an older app's offer has none. */
  take()       {
    const all = this.pc.getTransceivers();
    // before the first description the offerer's slots have no mid yet: they are the last three made
    const negotiated = all.filter((slot) => slot.mid !== null);
    [this.voice, this.camera, this.screen] = negotiated.length ? [negotiated[1], negotiated[2], negotiated[3]] : [all.at(-3), all.at(-2), all.at(-1)];
    if (this.sendOnly) for (const slot of all) slot.direction = 'sendonly'; // the microphone's too
    else for (const slot of [this.voice, this.camera, this.screen]) if (slot) slot.direction = 'sendrecv';
    const codecs = this.codecs();
    if (codecs.length) for (const slot of [this.camera, this.screen]) try { slot?.setCodecPreferences?.(codecs); } catch { /* use browser defaults */ }
  }

  /** Which of the connection's tracks this is (a `kind` track of that slot); null: a fifth m-line or a kind that does not fit the slot. */
  role(slot                      , kind                    )                                               {
    if (!slot) return 'mic';
    const at = this.pc.getTransceivers().filter((other) => other.mid !== null).indexOf(slot);
    if (at === 0) return 'mic';
    const role = at === 1 ? 'voice' : at === 2 ? 'camera' : at === 3 ? 'screen' : null;
    return role && (kind === 'audio') === (role === 'voice') && (kind === 'audio' || kind === 'video') ? role : null;
  }

          get outgoingCamera()                    {
    const { video, extraCamera } = this.out;
    if (video?.kind === 'camera') return video;
    return video?.kind === 'screen' && extraCamera?.kind === 'camera' ? extraCamera : null;
  }

  /** Advertise only tracks actually installed. A live, unwanted track means this link must be closed. */
  get installed() {
    const { voice, video } = this.out;
    const screen = video?.kind === 'screen' ? video.track : null;
    const camera = this.outgoingCamera?.track ?? null;
    const unwanted = (track                         , wanted                         ) =>
      !!track && track !== wanted && track.readyState !== 'ended';
    return {
      voice: !this.out.tabSound && !!voice && voice === this.sent.voice,
      tabSound: !!this.out.tabSound && !!voice && voice === this.sent.voice && !!screen && screen === this.sent.screen,
      screen: !!screen && screen === this.sent.screen,
      camera: !!camera && camera === this.sent.camera,
      unwanted: unwanted(this.sent.camera, camera) || unwanted(this.sent.screen, screen) || unwanted(this.sent.voice, voice),
    };
  }

  /** Puts `out` on the slots (null: that slot sends nothing); a refused change stays pending for the next send. */
  send(out          )                {
    this.out = out;
    this.queue = this.queue.then(async () => {
      const { voice, video } = this.out;
      const tracks = { voice, camera: this.outgoingCamera?.track ?? null, screen: video?.kind === 'screen' ? video.track : null };
      // Only attach a tab's sound after its screen is on this very link.
      const tab = this.out.tabSound;
      for (const kind of (tab ? ['screen', 'voice', 'camera']          : ['voice', 'camera', 'screen']         )) {
        const track = tab && kind === 'voice' && (!tracks.screen || this.sent.screen !== tracks.screen || this.out.voice !== voice) ? null : tracks[kind];
        const slot = this[kind];
        if (this.sent[kind] === track || !slot?.sender.replaceTrack) continue;
        // A refused swap must not skip a stop on another slot.
        try { await slot.sender.replaceTrack(track); }
        catch {
          // A still picture, or a stop on a legacy link while the same camera stays live elsewhere,
          // may be the last change we get. Retry once, only while this peer should send that track.
          const wanted = kind === 'voice' ? this.out.voice : kind === 'camera' ? this.outgoingCamera?.track ?? null
            : this.out.video?.kind === 'screen' ? this.out.video.track : null;
          if (this.closed || wanted !== track || track?.readyState === 'ended') continue;
          try { await slot.sender.replaceTrack(track); } catch { continue; }
        }
        this.sent[kind] = track;
        if (kind === 'camera') this.cameraCap = undefined; // even the same cap may need a different scale
      }
      await this.cap();
    }).catch(() => undefined); // a connection closed meanwhile
    return this.queue;
  }

  /** The video's caps; again once the descriptions are set (a sender takes them only then). */
  tune()                {
    this.queue = this.queue.then(() => this.cap()).catch(() => undefined);
    return this.queue;
  }

  /** Whether a solo camera goes out in CAMERA_LARGE from now on. */
  enlarge(on         )       {
    if (this.large === on) return;
    this.large = on;
    void this.tune();
  }

  /** No outstanding size change belongs to the next peer. */
  close()       {
    this.closed = true;
    clearTimeout(this.retry);
  }

          async cap()                {
    clearTimeout(this.retry);
    if (this.closed) return;
    const { video } = this.out;
    if (video?.kind === 'screen' && this.sent.screen === video.track) {
      await this.applyCap(video, video.cap ?? VIDEO_CAPS.screen).catch(() => undefined); // the camera still needs its own cap
    }
    const camera = this.outgoingCamera;
    if (!camera || this.sent.camera !== camera.track) return;
    const cap = this.out.video?.kind === 'screen' ? COMPANION : camera.cap ?? (this.large ? CAMERA_LARGE : VIDEO_CAPS.camera);
    try {
      await this.applyCap(camera, cap);
    } finally {
      // If the sender refused the new size, no later look or track change need come: a third device stops
      // the line watcher, and one that says large says so once. Try again on the same queue, with fresh parameters.
      if (!this.closed && !camera.cap && this.cameraCap !== cap) {
        this.retry = setTimeout(() => { void this.tune(); }, 1_000);
      }
    }
  }

          async applyCap(video                                , cap          )                {
    const sender = this[video.kind]?.sender;
    const parameters = sender?.getParameters?.();
    if (!parameters?.encodings?.length || !sender?.setParameters) return;
    // What the browser cut from a picture that was too much for the line (down to 320x180, 10 a second) it keeps through a new
    // size, and drops when the preference changes into or out of balanced mode: so a large camera that has to go back starts afresh.
    const degradationPreference = video.kind === 'screen' && !video.cap ? 'maintain-resolution' : cap === CAMERA_LARGE ? 'maintain-framerate' : 'balanced';
    const scaleResolutionDownBy = scaleDown(video.kind, video.size ?? video.track.getSettings?.() ?? {}, cap);
    await sender.setParameters({
      ...parameters,
      degradationPreference,
      encodings: parameters.encodings.map((encoding) => ({ ...encoding, maxBitrate: cap.bitrate, maxFramerate: cap.fps, scaleResolutionDownBy })),
    });
    if (video.kind === 'camera') this.cameraCap = cap;
  }

  /** The stream of a remote slot; what shows is what the peer's media-state message says (select), nothing else. */
  got(role                               , stream             )       { this.heard[role] = stream; }

  select(value                                      , voiceOn         , tabOn = false)       {
    this.tabOn = tabOn;
    this.selected = value;
    this.voiceOn = voiceOn;
  }

  media()            {
    const { camera, screen } = this.heard;
    const voice = this.voiceOn ? this.heard.voice : undefined;
    const kind = this.selected === 'both' ? 'screen' : this.selected === 'off' ? null : this.selected;
    const video = kind === 'screen' ? screen : camera;
    return {
      ...(voice ? { voice } : {}),
      voiced: !!voice,
      ...(this.tabOn && kind === 'screen' && this.heard.screen && this.heard.voice ? { tabSound: this.heard.voice } : {}),
      ...(video && kind ? { video: { kind, stream: video } } : {}),
      ...(this.selected === 'both' && camera ? { extraCamera: { kind: 'camera'         , stream: camera } } : {}),
    };
  }
}
