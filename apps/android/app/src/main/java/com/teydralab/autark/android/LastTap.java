// Owns: whose press the page's next call may come from (26.12.2026): a finger or pen on the phone's own glass, a program, or
// nobody the window saw. NativePort tells it every press of the app's window and puts its word (`tap`) on the page's calls, and
// the PC asks for the person's own hand where only that counts (desktop: runtime/security/person-click.ts).
// It speaks on what an agent did, never on a missing finger: TalkBack, Switch Access and Voice Access press without any touch,
// and a mouse or a mirrored phone is the person's as well.
// Times are the clock's since the phone started, in ms; 0 for never. Never: blocks a press, keeps where it was, or asks the page.
package com.teydralab.autark.android;

final class LastTap {
    /** Where a press came from; OTHER is a real device beside the phone, such as a mouse or a keyboard. */
    enum From { GLASS, PROGRAM, OTHER }

    /** The word for a call that may come from an agent's press, and for one after a program's press this phone cannot name. */
    static final String AGENT = "agent", SENT = "sent";
    /** So long after it a call may still come from that press: without a link the page holds a call up to 8 s (ui/lib/rpc-queue.ts). */
    static final long NEAR_MS = 10_000;
    /** Android's numbers, the same for touches and keys. */
    static final int DOWN = 0, UP = 1, CANCEL = 3;

    /** The finger on the glass now, the last finger that was lifted (both as the time it came down), and a program's last press. */
    private long down, hand, sent;

    /** What a program sends has no real device: Android gives it an id of 0 or below. */
    static From from(int device, boolean glass, boolean external) {
        if (device <= 0) return From.PROGRAM;
        return glass && !external ? From.GLASS : From.OTHER;
    }

    void touched(From from, int action, long now) {
        if (from == From.OTHER || (action != DOWN && action != UP && action != CANCEL)) return;
        if (from == From.PROGRAM) {
            if (action != CANCEL) sent = now;
            down = 0; // whatever finger was down, the press after it is not only the person's
            return;
        }
        if (action == UP && down > 0) hand = down;
        down = action == DOWN ? now : 0;
    }

    /**
     * The word for a call the page makes now, or null. `acted`: when an agent last used the phone through the app, now while it does
     * (UseService.acted). `shell`: the same for Full access, which says that commands ran, not that they pressed; so it counts with a
     * program's press only. A finger that came down on the glass after all of it is the person's, at once.
     */
    String by(long acted, long shell, long now) {
        long agent = sent > 0 && shell > 0 && sent - shell < NEAR_MS ? Math.max(acted, sent) : acted;
        if (near(agent, now) && hand <= agent) return AGENT;
        return near(sent, now) && hand <= sent ? SENT : null;
    }

    private static boolean near(long then, long now) { return then > 0 && now - then < NEAR_MS; }
}
