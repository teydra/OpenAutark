// Owns: whether what the page asks for now was pressed by the person – a finger on this phone's glass a moment ago, or a key of the keyboard
// after such a finger – and not by an agent that uses the phone, by another program or by the page itself.
// - One press, one step: what is taken is used up.
// - What an agent did last takes every press before it away; right after it nothing counts.
// - All times are milliseconds since the phone started, of one clock.
// Never: what a touch is made of (MyIdScreen), what needs a press (PersonPage). No Android, so host tests run it.
package com.teydralab.autark.android.person;

public final class OwnPress {
    public enum Is { OWN, AGENT, NONE }

    /** From the finger to the page's word. */
    static final long PRESS_MS = 4_000;
    /** The keyboard is not this app's: its keys count for so long after a finger in this window. */
    static final long TYPE_MS = 2 * 60_000;
    /** An agent's step goes on for a moment after it, as in the phone's settings with the shell (ShellTwoSteps). */
    static final long AGENT_MS = 2_000;

    // 0: none
    private long hand;
    private long pressed;

    /** A touch or key that reached this window. `byHand`: it came from the phone's own glass or keys. */
    public synchronized void touched(boolean byHand, long now) { hand = pressed = byHand ? now : 0; }

    /** The keyboard wrote something into the page. */
    public synchronized void typed(long now) { if (hand != 0 && now - hand <= TYPE_MS) pressed = now; }

    /** The window is not in front any more. */
    public synchronized void away() { hand = pressed = 0; }

    /** `acted`: when an agent last did something on this phone, 0 never. `aside`: the window stands on another screen than the phone's own. */
    public synchronized Is take(long now, long acted, boolean aside) {
        long press = pressed;
        pressed = 0;
        if (acted != 0 && acted >= hand) hand = press = 0;
        if (agent(now, acted, aside)) return Is.AGENT;
        return press != 0 && now - press <= PRESS_MS ? Is.OWN : Is.NONE;
    }

    /** An agent works here now. */
    static boolean agent(long now, long acted, boolean aside) { return aside || acted != 0 && now - acted < AGENT_MS; }
}
