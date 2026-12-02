// Owns: one automatic launch attempt for an Android installer dialog, deferred until Autark has focus.
// Never: treats an attempted launch as a confirmed install; the same dialog stays available to the UpdateBar.
package com.teydralab.autark.android;

/** Main-thread state. Generic so the focus/attempt rules can be tested without an Android runtime. */
final class UpdateConfirmation<T> {
    private T dialog;
    private boolean attempted;

    void await(T newDialog) {
        dialog = newDialog;
        attempted = false;
    }

    T pending() { return dialog; }

    T takeWhenFocused(boolean focused) {
        if (!focused || attempted || dialog == null) return null;
        attempted = true;
        return dialog;
    }

    void clear() { await(null); }
}
