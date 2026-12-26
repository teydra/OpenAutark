// Owns: the pair link that came last, for as long as Android may still report that the app moved between the person's screen and
// an agents' (AgentScreen). MainActivity waits a moment for that; when it is reported later still, whose link it was shows only
// then: an agent's leaves nothing on the person's pairing screen, and the person's own opens there after all.
// Times are SystemClock.elapsedRealtime. Pure, so a host test pins it (LateLinkTest). Never: stores anything, or tells which screen it is.
package com.teydralab.autark.android;

final class LateLink {
    /** A move later than this has nothing to do with the link. */
    static final long MS = 3_000;
    private String opened, before, left;
    private long openedAt, leftAt;

    /** A link an agent may have opened stands in "Enter ID" on the person's screen since `came`, where `stood` was before (null: nothing). */
    void opened(String code, String stood, long came) { opened = code; before = stood; openedAt = came; }

    /** A link that came to an agents' screen opened nothing there. */
    void left(String code, long came) { left = code; leftAt = came; }

    /** Something else opened the app: a move from now on belongs to that. The app's icon does not count, a person taps it to get to their link. */
    void over() { left = null; }

    /** What of `held`, the code on the person's pairing screen, is the person's when the app leaves it now; null: nothing. */
    String own(String held, long now) { return held != null && held.equals(opened) && now - openedAt <= MS ? before : held; }

    /** The link to open now that the app is on the person's screen after all; null: none. */
    String back(long now) { return left != null && now - leftAt <= MS ? left : null; }
}
