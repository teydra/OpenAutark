// Owns: how long the app keeps the phone's shared screen when the call behind it is away (19.12.2026). One rule with the page
// (ui/chat/call/share-link.ts), which ends its own share first while it lives: a lost link to the PC gives LINK_MS, as long
// as the PC keeps the leg (DROP_GRACE_MS in shared/model/call-share.ts) – also when the voice ends with the link, and after the
// link is back, for the page still has to connect and talk again. Only a voice that goes while the link stands gives the short
// VOICE_GONE_MS: the page ends that share after 3 s, so this is for a page that does not run on in the background. A page that goes ends
// the share at once (NativePort.close) and its wait with it (gone). Pure; main thread.
// Never: ends a share itself – the timer it sets does.
package com.teydralab.autark.android.phoneuse;

import java.util.function.LongConsumer;
import java.util.function.LongSupplier;

public final class ShareWait {
    /** The page's and the PC's wait for a link that is down (DROP_GRACE_MS). */
    public static final long LINK_MS = 30_000;
    /** A little longer than the page waits for a voice that changes (SHARE_GONE_MS, 3 s). */
    public static final long VOICE_GONE_MS = 4_000;
    /** To the timer: nothing to wait for. */
    public static final long NONE = -1;
    private static final long NEVER = Long.MIN_VALUE / 2;

    private final LongSupplier clock;
    private final LongConsumer timer;
    private boolean up = true;
    private boolean voice;
    /** When the link last went or came back, and when the voice last went. */
    private long linkAt = NEVER;
    private long voiceAt = NEVER;

    /** `clock`: ms that only grow; `timer`: the share ends after this many ms, in place of the time set before (NONE: not at all). */
    public ShareWait(LongSupplier clock, LongConsumer timer) {
        this.clock = clock;
        this.timer = timer;
    }

    /** The page's link to its PC, as the page is told it ('link.state'). */
    public void link(boolean now) {
        if (now == up) return;
        up = now;
        linkAt = clock.getAsLong();
        set();
    }

    /** The page's voice ('voice.live'). */
    public void voice(boolean on) {
        if (on == voice) return;
        voice = on;
        if (!on) voiceAt = clock.getAsLong();
        set();
    }

    /** The page went: nothing of its call counts for the next one. */
    public void gone() {
        up = true;
        voice = false;
        linkAt = NEVER;
        voiceAt = NEVER;
        timer.accept(NONE);
    }

    private void set() {
        if (up && voice) { timer.accept(NONE); return; }
        long end = Math.max(linkAt + LINK_MS, voice ? NEVER : voiceAt + VOICE_GONE_MS);
        timer.accept(Math.max(0, end - clock.getAsLong()));
    }
}
