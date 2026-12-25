// Owns: whether the page counts as seen although the app is out of sight – from the bubble's call that woke it
// (MainActivity.callBehind) until that call stands, is over, or never came. Review of PR 938 (22.12.2026): the page answers
// every "visible again" with its voice state, "off" while no call runs yet, and the app took that "off" for the end of a call
// and paused the page before its call had begun. Never: touches the WebView (MainActivity does, on the main thread).
package com.teydralab.autark.android;

final class PageAwake {
    private boolean awake;

    void woken() { awake = true; }

    /** True once per wake: it was awake until now. */
    boolean asleep() { boolean was = awake; awake = false; return was; }

    /** Its call is on its way (the page's voice is on) and does not stand yet: it stays seen. */
    boolean waits(boolean voice) { return awake && voice; }

    /** The page says its voice is on or off: whether it pauses now. An "off" from a page woken for a call is its answer to
     *  being seen again; any other "off" with the app in the background ends the reason it still ran. */
    boolean pauses(boolean voice, boolean paused) { return !voice && paused && !awake; }
}
