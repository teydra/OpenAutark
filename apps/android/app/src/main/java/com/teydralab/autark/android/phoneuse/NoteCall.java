// Owns: when an audio note needs a new part because an Autark call started or ended.
// Never: cuts for Android mode changes alone, or touches the recorder (AudioNote).
package com.teydralab.autark.android.phoneuse;

import java.util.function.BooleanSupplier;

final class NoteCall {
    private static final long HOLD_MS = 1_000;
    private boolean speech; // the source actually chosen for this part
    private boolean besideCall; // the speech source was used with an Autark call
    private long changedAt = -1;

    /** At every part boundary Android's mode still counts, as it did before. */
    boolean open(boolean live, boolean callMode) {
        speech = live || callMode;
        besideCall = live || (speech && besideCall);
        changedAt = -1;
        return speech;
    }

    /** Ignore a brief gap at handover. Ask Android only when about to go back to the plain microphone:
     *  it can still be in call mode after Autark hung up. */
    boolean turn(boolean live, long now, BooleanSupplier callMode) {
        if (live && speech) besideCall = true; // Android may have announced it first
        if (live == speech || (!live && !besideCall)) {
            changedAt = -1;
            return false;
        }
        if (changedAt < 0) changedAt = now;
        return now - changedAt >= HOLD_MS && (live || !callMode.getAsBoolean());
    }
}
