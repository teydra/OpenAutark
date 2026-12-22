// Owns: what a dictation take records when "Include phone audio" is on (task_ce8270pp, Konrad 26.11.2026 way a: one
// source for the dictation) – the microphone (Mic, the clock) with the phone's sound (PhoneAudio over this take's
// projection) mixed in by PhoneMix, handed on in Mic's blocks as one source; the bubble's Dictation records from it and
// the app's page gets its blocks through NativePort ('mix.pcm'). Without a projection, or when the phone's sound does not
// start or stops, the microphone alone goes on and `note` hears the reason once (PhoneAudioText).
// Never: a second microphone, a block out of the microphone's order, or the projection kept after stop().
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.media.projection.MediaProjection;

public final class MixedMic implements MicSource {
    /** Why the take hears the microphone alone from now on (PhoneAudioText's reasons; any thread, at most once). */
    public interface Note { void alone(String why); }

    private final Mic mic;
    private final PhoneMix mix = new PhoneMix();
    private final Note note;
    private PhoneAudio phone;
    private volatile boolean phoneOn;
    private short[] mixed = new short[0];

    /** `projection`: this take's (PhoneAudioAsk), or null for the microphone alone; it is this MixedMic's from now on. */
    public MixedMic(Context context, MediaProjection projection, Note note) {
        this.mic = new Mic(context);
        this.note = note;
        this.phone = projection == null ? null : new PhoneAudio(context, projection);
    }

    @Override public String name() { return mic.name(); }

    /** Whether the phone's sound is in the mix now. */
    public boolean phoneOn() { return phoneOn; }

    @Override public synchronized boolean start(Mic.Sink sink, Runnable lost) {
        boolean opened = mic.start((block, count) -> {
            if (!phoneOn) { sink.heard(block, count); return; }
            if (mixed.length < count) mixed = new short[count];
            mix.mix(block, count, mixed);
            sink.heard(mixed, count);
        }, lost);
        if (!opened) { stopPhone(); return false; }
        PhoneAudio capture = phone;
        if (capture == null) return true;
        phoneOn = capture.start(mix::phone, () -> { phoneOn = false; note.alone(PhoneAudioText.STOPPED); });
        if (!phoneOn) { phone = null; note.alone(PhoneAudioText.FAILED); }
        return true;
    }

    @Override public void stop() {
        mic.stop();
        stopPhone();
    }

    private synchronized void stopPhone() {
        phoneOn = false;
        PhoneAudio capture = phone;
        phone = null;
        if (capture != null) capture.stop();
    }
}
