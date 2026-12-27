// Owns: what a dictation take records from (28.11.2026, task_ce8270pp) – the microphone (Mic) or it with the phone's
// sound mixed in (MixedMic; the app's page takes MixedMic's blocks through NativePort). 16 kHz mono PCM16 blocks to the
// sink on the source's own thread; `lost` once when it stops answering. Never: keeps audio or asks Android for anything.
package com.teydralab.autark.android.phoneuse;

public interface MicSource {
    /** Gets every block the microphone heard (the microphone's own thread). */
    interface Sink { void heard(short[] block, int count); }

    /** False when it could not start (no microphone right, no microphone). */
    boolean start(Sink sink, Runnable lost);
    void stop();

    /** A listener's microphone, read seldom to spare the battery, hands its sound on at once from now on (the words were heard). */
    default void quick() { }

    /** The phone itself speaks from now on, or no longer: that much of its sound is not the person (Lift). */
    default void own(boolean on) { }

    /** Why it could not start or was lost, a few words for the log; null: not known. */
    default String why() { return null; }

    /** How many of its first samples lie before the moment "Hey Autark" was heard in them (WakeEar.take); -1: it began without the words. */
    default int words() { return -1; }

    /** So many samples after that moment the phone answers the words: hearing them out took that long (WakeEar.take). */
    default int late() { return 0; }

    /** What a look at the words found before the take began (WakeProof); null: nobody looked, or nobody could say it. */
    default WakeProof.Answer proved() { return null; }

    /** The microphone it hears, in words a hearing model can use ("Bluetooth headset (Buds2)"); null: not known. */
    default String name() { return null; }
}
