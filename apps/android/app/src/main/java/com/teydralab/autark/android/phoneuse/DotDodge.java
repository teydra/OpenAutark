// Owns: when the resting to-do button hides. Until 20.12.2026 it hid while the Autark app was in front (task_k8nekw1z);
// Stanislaus wants it visible there too now, so only another app's popup (the copy menu, a dropdown) over the place where
// it rests hides it (S9 16.12.2026: it covered the copy menu's ⋮, a tap there opened Autark), and it is back at once when
// the popup goes or anything wakes it: a drag, a hold, a call, a shot, a send, the AI at work or its question. The place
// the person moved it to stays stored; nothing is written. Pure Java, so a host test pins it; TodoButton hides it.
// Never: stores a place, writes a preference, or hides a button that is doing something.
package com.teydralab.autark.android.phoneuse;

final class DotDodge {
    /** After the app left the front the dot waits this long before it returns: a quick pause (a dialog, the next screen
     *  of the app) never makes it blink. */
    static final long LEAVE_MS = 250;
    /** While the app is in front the state is looked at this often (the AI starts, a question comes). */
    static final long POLL_MS = 400;

    private DotDodge() {}

    /**
     * Whether the button is hidden now. The open Autark app no longer hides it (Stanislaus, 20.12.2026: the bubble stays
     * visible while the app itself is in front); only a popup over its resting place does.
     * @param atRest        the button shows as the dot or the tab (or is hidden already) – not the panel
     * @param engaged       something goes on at the dot: a drag, a hold, a call, a shot, a send, the AI at work or its question
     * @param popup         a popup window lies over the resting place
     */
    static boolean docks(boolean atRest, boolean engaged, boolean popup) {
        return atRest && !engaged && popup;
    }
}
