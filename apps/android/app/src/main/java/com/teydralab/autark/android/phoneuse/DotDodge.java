// Owns: when the resting to-do button hides (task_k8nekw1z; S9 check 27.11.2026: in the open Autark app the dot sat on
// the Tasks input "Add anything"; S9 16.12.2026: the side tab that replaced it lay over the profile sheet and Settings'
// scrollbar) – while the app is in front and the dot or tab only rests, it is hidden (the app's header icon is its home and
// pulls it out; the place the person moved it to stays stored; nothing is written), and it is back at once when the app
// goes, the person pulls it out, or anything wakes it: a drag, a hold, a call, a shot, a send, the AI at work or its
// question. It also hides while another app's popup (the copy menu, a dropdown) lies where it rests (S9 16.12.2026: it
// covered the copy menu's ⋮, a tap there opened Autark). Pure Java, so a host test pins it; TodoButton hides it.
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
     * Whether the button is hidden now.
     * @param appFront      the Autark app (its main screen) is in front
     * @param atRest        the button shows as the dot or the tab (or is hidden already) – not the panel
     * @param engaged       something goes on at the dot: a drag, a hold, a call, a shot, a send, the AI at work or its question
     * @param touched       the person pulled it out in this visit of the app: it stays where they put it
     * @param popup         a popup window lies over the resting place
     */
    static boolean docks(boolean appFront, boolean atRest, boolean engaged, boolean touched, boolean popup) {
        return atRest && !engaged && (popup || appFront && !touched);
    }
}
