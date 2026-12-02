// Owns: what a dictation take records from (28.11.2026, task_ce8270pp) – the microphone (Mic) or it with the phone's
// sound mixed in (MixedMic; the app's page takes MixedMic's blocks through NativePort). 16 kHz mono PCM16 blocks to the
// sink on the source's own thread; `lost` once when it stops answering. Never: keeps audio or asks Android for anything.
package com.teydralab.autark.android.phoneuse;

public interface MicSource {
    /** False when it could not start (no microphone right, no microphone). */
    boolean start(Mic.Sink sink, Runnable lost);
    void stop();
}
