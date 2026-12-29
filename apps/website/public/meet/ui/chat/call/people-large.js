// When this window's camera goes out in 720p to the one PC at the other end: only while the line carries it.
// Owns: that rule, from the browser's own estimate of the line, and the looking. Never: who is at the other end and what their window takes (people-audio.ts), nor the sizes (people-media.ts).
// A picture that fills the line holds up the sound behind it: on 1 Mbit/s, 720p brought the sound 50 to 70 ms later (five
// meetings per line, 26 Dec 2026). So a camera starts small, as in every larger call. Small, the estimate of that line never
// passed 1.16 Mbit/s and that of a good one was at 1.36 or more from the first second: from LINE_TRY on, the large picture is tried.
// Raising the cap makes the browser probe the line, so a good one shows LINE_HOLDS within a second or two and one that loses
// packets some seconds later; a line in between never does and goes back. Every try costs such a line some seconds of late
// sound, so the next one waits twice as long.

/** How often the line is looked at while the large picture may go out; everything below counts in these looks. */
export const LOOK_MS = 1_000;
/** The estimate, with the small picture on the line, from which the large one is tried (bits per second). */
export const LINE_TRY = 1_250_000;
/** The estimate a line has to show with the large picture on it: 1.7 Mbit/s, the sound, the packets' headers and a little room. */
export const LINE_HOLDS = 2_000_000;
/** How many looks a try may take to show it. */
export const TRY_LOOKS = 10;
/** With how many looks in a row under it a line that held is given up. */
export const LOW_LOOKS = 3;
/** The looks before the next try: twice as many each time, up to the last; from the first again once a picture stayed for that long. */
export const PAUSE_LOOKS = { first: 30, last: 300 };

/** The part of RTCPeerConnection the estimate comes from. */
                           
                                                                                                                                                          
 

/** What the way to the other end carries now, as the browser estimates it, in bits per second (undefined: it does not say, as Firefox). */
export async function lineOf(pc          )                              {
  let line                    ;
  (await pc.getStats?.().catch(() => undefined))?.forEach((one) => {
    if (one.type === 'candidate-pair' && one.nominated && one.state === 'succeeded') line = one.availableOutgoingBitrate ?? line;
  });
  return line;
}

export class LargePicture {
          on = false;
          held = false;
          from = 0;
          looks = 0;
          low = 0;
          wait = 0;
          pause = PAUSE_LOOKS.first;
          watching = false;

  /** Whether the camera goes out large until the next look. */
  look(line                    )          {
    if (!this.on) {
      if (this.wait > 0) this.wait--;
      if (line === undefined || line < LINE_TRY || this.wait > 0) return false;
      [this.on, this.held, this.from, this.looks, this.low] = [true, false, line, 0, 0];
      return true;
    }
    this.looks++;
    if (line !== undefined && line >= LINE_HOLDS) { this.held = true; this.low = 0; return true; }
    this.low++;
    if (line !== undefined && (this.held ? this.low < LOW_LOOKS : line >= this.from && this.looks < TRY_LOOKS)) return true;
    if (this.looks >= PAUSE_LOOKS.last) this.pause = PAUSE_LOOKS.first;
    this.wait = this.pause;
    this.pause = Math.min(this.pause * 2, PAUSE_LOOKS.last);
    return this.on = false;
  }

  /** The camera went off, or a second person came: no failed try, but what the line showed before counts no more. */
  stop()       { this.on = false; }

  /** Looks at the line of `pc` for as long as `may` holds and says what size goes out; asked again meanwhile, it goes on as it is. */
  async watch(pc          , may               , wait                     , enlarge                       )                {
    if (this.watching) return;
    this.watching = true;
    while (may()) {
      const line = await lineOf(pc);
      if (!may()) break;
      enlarge(this.look(line));
      await wait();
    }
    this.watching = false;
    this.stop();
  }
}
