// Serialize the start of a phone-use worker with the silent hand-off to Android. No Android dependency.
package com.teydralab.autark.android;

public final class UpdatePhoneGate {
    private static int steps;
    private static boolean installing;

    private UpdatePhoneGate() {}

    public static synchronized boolean beginStep() {
        if (installing) return false;
        steps++;
        return true;
    }

    public static synchronized void endStep() { steps--; }

    static synchronized boolean beginInstall() {
        if (installing || steps != 0) return false;
        installing = true;
        return true;
    }

    static synchronized void finishInstall() { installing = false; }
}
