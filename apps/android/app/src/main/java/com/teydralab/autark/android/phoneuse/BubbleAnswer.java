// Whether the app below answered a touch beside the bubble's open panel: a button, a link, a row or a scroll keeps the panel
// open, a touch on empty space folds it (Stanislaus, 20.12.2026). Android tells another app's window of a touch, never what it
// hit, so the app's own next events say it. Buttons of Android's views report a click; apps drawn another way (Compose,
// Flutter) mostly report only that their content changed, which counts when they stood still before the touch.
// Owns: the rule and its one waiting touch. Pure Java; TodoButton reads the events and holds the clock.
// Never: sees what was tapped or written – event types, package names and times only – and keeps nothing once the panel closed.
package com.teydralab.autark.android.phoneuse;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

final class BubbleAnswer {
    // AccessibilityEvent's numbers, so the rule runs without Android
    static final int CLICKED = 0x1, LONG_CLICKED = 0x2, TEXT_CHANGED = 0x10, WINDOW_CAME = 0x20, CONTENT_CHANGED = 0x800,
            SCROLLED = 0x1000, SELECTION_CHANGED = 0x2000;
    /** What UseService listens to while the panel is open, and only then. */
    static final int TYPES = CLICKED | LONG_CLICKED | TEXT_CHANGED | CONTENT_CHANGED | SCROLLED | SELECTION_CHANGED;
    /** AccessibilityEvent.CONTENT_CHANGE_TYPE_SUBTREE: something moved or was laid out again, no word of what. */
    static final int SUBTREE = 0x1;
    /** A slow tap, Android's 100 ms event delay and the app's own work fit in; the panel then folds without seeming stuck. */
    static final long WAIT_MS = 600;
    /** An app that changed within this time before the touch moves by itself (a video, a spinner): its changes say nothing. */
    static final long QUIET_MS = 500;

    private final String self;
    private final String home;
    private final Set<String> never = new HashSet<>();
    private final Map<String, Long> moved = new HashMap<>();
    private boolean waiting;
    private long since;
    private boolean keyboard;

    /** `home`: the home screen's app or null; `never`: windows that are no app (the system's bars, the keyboard). */
    BubbleAnswer(String self, String home, String... never) {
        this.self = self;
        this.home = home;
        for (String pkg : never) if (pkg != null) this.never.add(pkg);
    }

    /** A touch went beside the panel. `keyboardUp`: it closes with the touch, and the app then lays itself out again. */
    void touched(long now, boolean keyboardUp) {
        waiting = true;
        since = now;
        keyboard = keyboardUp;
    }

    boolean waiting() { return waiting; }

    void done() { waiting = false; }

    /** An app's event; true once: it answers the waiting touch. `button`: the thing clicked, or one around it, takes clicks. */
    boolean heard(int type, String pkg, long time, boolean button, int changes) {
        if (pkg == null || never.contains(pkg)) return false;
        boolean after = waiting && time >= since;
        if (after && counts(type, pkg, button, changes)) {
            waiting = false;
            return true;
        }
        if (type == CONTENT_CHANGED && !after) moved.put(pkg, time);
        return false;
    }

    private boolean counts(int type, String pkg, boolean button, int changes) {
        if (type == CLICKED || type == LONG_CLICKED) return button;
        if (pkg.equals(self)) return false; // the panel itself is this app: only a click can be the page's below
        if (type == SCROLLED) return true;
        if (pkg.equals(home)) return false; // it also comes up by the Home gesture, which leaves the panel behind
        if (type == CONTENT_CHANGED) {
            Long last = moved.get(pkg);
            return (last == null || since - last > QUIET_MS) && (!keyboard || (changes & ~SUBTREE) != 0);
        }
        return type == TEXT_CHANGED || type == SELECTION_CHANGED || type == WINDOW_CAME;
    }
}
