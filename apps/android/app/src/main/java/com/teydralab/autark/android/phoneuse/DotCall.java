// Owns: the call the to-do bubble asked the page for (owner 19.11.2026: a call from the bubble runs without the app coming
// up). The call is the page's – the same as the app's call button (PhoneRoutes.call); this only follows what the page says
// about it ('voice.live' {on, kind, connected}, MainActivity.voiceLive): when the app steps back (once, as soon as the voice
// is connected, only when the tap came from outside the app), what the dot shows, whether a tap on the dot has a call to
// end, and when a call that never started or that ended is over. 22.12.2026: a page that is alive behind the other app takes
// the call there (askQuiet) – nothing comes up, nothing steps back; one that does not take it gets the way through the app
// (Over.APP). Main thread only. Pure Java, so a host test pins it.
// Never: starts, stops or hears any audio, or knows Android.
package com.teydralab.autark.android.phoneuse;

public final class DotCall {
    /** One phone, one bubble: the activity tells it, the bubble asks it. */
    public static final DotCall PHONE = new DotCall();
    /** The page has this long after the tap to start the call. */
    public static final long START_MS = 20_000;
    /** A page behind the other app has this long to take the call; then the app comes up for it. Its voice says so as soon as
     *  it starts (well under a second), so this is the wait of a page that Android has put to sleep. */
    public static final long QUIET_MS = 5_000;
    /** The page's voice may be off this long inside one call (the live voice hands over to the free one). */
    public static final long GAP_MS = 3_000;
    /** End and Call are the same button of the panel. A tap on Call this soon after the call ended was meant to end it: on
     *  29.12.2026 a new call began 1.4 s after the one before. The same on the page: call-origin.ts AGAIN_MS. */
    static final long AGAIN_MS = 2_000;

    /** What the dot shows: no call, a call on its way (or between two voices), a connected call. */
    public enum Dot { NONE, CONNECTING, LIVE }
    /** What the app does after the page's report: nothing, step back behind the app the person was in, end the page's call. */
    public enum Step { NOTHING, BACK, STOP }
    /** Whether the bubble's call is over by itself: not, it ran and ended, it never connected, the page behind did not take it
     *  and the app has to come up. */
    public enum Over { NO, ENDED, FAILED, APP }

    private String chat; // the bubble’s target: End on the page may belong to a different chat
    private boolean hungUp; // the page is stopping on purpose: do not retry a quiet start or report a failure
    private boolean asked;    // a call of the bubble's is on its way or runs
    private boolean live;     // it was connected
    private boolean pageCall; // the page holds a call now
    private boolean back;     // the app still owes the step back
    private boolean home;     // hung up on the dot while that step was owed: it is taken once the page has let the call go
    private boolean quiet;    // handed to the page behind the other app
    private boolean unwanted; // ended on the dot while the page held no call (not started yet, or between two voices)
    private long unwantedUntil; // a call the page brings until then is that one
    private long askedAt;
    private long goneAt = -1; // when the page's call went off (-1: not)
    private long endedAt = -1; // when the last call ended (-1: none yet)
    private Runnable watcher;

    /** The bubble's own look follows (null: nobody watches). */
    void watch(Runnable changed) { watcher = changed; }

    /**
     * The tap on Call. `fromOutside`: another app (or the home screen) was in front, so the person is brought back there
     * once the voice is connected. While the page already holds a call the app stays: the page swaps one call for the other,
     * and from the background the new one would not get the microphone.
     */
    void ask(String target, boolean fromOutside, long now) {
        chat = target;
        hungUp = false;
        asked = true;
        live = false;
        back = fromOutside && !pageCall;
        home = false;
        quiet = false;
        unwanted = false;
        askedAt = now;
        goneAt = -1;
        changed();
    }

    /** The tap on Call, with the page alive behind the app the person is in: it takes the call there. */
    void askQuiet(String target, long now) {
        ask(target, false, now);
        quiet = true;
        changed();
    }

    /** The person ended the call on the page or in the notice. This arrives just before the page says its voice is off.
     *  Unlike End on the dot, it needs no stop sent back to the page. */
    public void hungUp(String target) {
        if (asked && pageCall && target != null && target.equals(chat)) hungUp = true;
    }

    /** The page's voice now: `call` while it holds a call, `connected` once that call's voice is up. */
    public Step heard(boolean call, boolean connected, long now) {
        boolean had = pageCall;
        pageCall = call;
        if (unwanted && call) {
            unwanted = false;
            if (now <= unwantedUntil) return Step.STOP;
        }
        if (!asked) return Step.NOTHING;
        Step step = Step.NOTHING;
        if (call) {
            goneAt = -1;
            if (connected) {
                live = true;
                if (back && now - askedAt <= START_MS) step = Step.BACK;
                back = false;
            }
        } else if (had) goneAt = now;
        changed();
        return step;
    }

    /** The app left the screen by itself or by the person: nothing is stepped back later. */
    public void left() { back = false; home = false; }

    /** Once: the app came up only for the call that was just hung up on the dot, so it steps back behind the app the person
     *  was in. Asked when the page has the End (or its late call was stopped), never before: a page put to sleep with the
     *  call still to come would start it the next time the app opens. */
    public boolean goesHome() {
        boolean goes = home && !unwanted;
        if (goes) home = false;
        return goes;
    }

    /** The app did not open: no call. */
    void drop() {
        asked = false;
        back = false;
        changed();
    }

    /** The dot's tap. True: the page holds the call, End goes to it now; else it is ended as soon as the page has it. */
    boolean end() {
        if (!asked) return false;
        unwanted = !pageCall;
        unwantedUntil = goneAt >= 0 ? goneAt + GAP_MS : askedAt + START_MS;
        asked = false;
        home = back;
        back = false;
        changed();
        return pageCall;
    }

    /** How long the page may still start the call of `target`, counted from the tap; 0 once the bubble gave it up, -1 when it
     *  asked for no call there. A call ended on the dot counts on: the page's late start is stopped then (heard). */
    public long startLeft(String target, long now) {
        if (target == null || !target.equals(chat)) return -1;
        return asked || unwanted ? Math.max(0, askedAt + START_MS - now) : 0;
    }

    boolean active() { return asked; }

    /** A call ended, by the person or by itself. */
    void ended(long now) { endedAt = now; }

    /** It ended only a moment ago, and none has begun since. */
    boolean justEnded(long now) { return !asked && endedAt >= 0 && now - endedAt < AGAIN_MS; }

    Dot dot() {
        if (!asked) return Dot.NONE;
        return live && pageCall ? Dot.LIVE : Dot.CONNECTING;
    }

    /** How long until due() may say the call is over; -1 while the page holds it (or none is asked). */
    long overIn(long now) {
        if (!asked || pageCall) return -1;
        if (hungUp) return 0;
        long until = goneAt >= 0 ? goneAt + GAP_MS : askedAt + (quiet ? QUIET_MS : START_MS);
        return Math.max(0, until - now);
    }

    /** Says once that the call is over: the page's voice stayed off, or never came. */
    Over due(long now) {
        if (overIn(now) != 0) return Over.NO;
        Over over = live || hungUp ? Over.ENDED : quiet ? Over.APP : Over.FAILED;
        asked = false;
        back = false;
        changed();
        return over;
    }

    /** The letter on the dot: the first of `name`, a phone when there is none. */
    static String initial(String name) {
        String plain = name == null ? "" : name.trim();
        if (plain.isEmpty()) return "☎";
        return new String(Character.toChars(Character.toUpperCase(plain.codePointAt(0))));
    }

    private void changed() {
        if (watcher != null) watcher.run();
    }
}
