// Owns: R26 (owner, request #83: the screen-share question for "Phone audio on" every time – make it last) – the person's yes to Android's screen-capture
// question kept between dictation takes with the phone's sound. When a take ends while "Include phone audio" is on, its
// MediaProjection is not ended but parked here; the next take (PhoneAudioAsk.ask) takes it back without asking again.
// The yes stays the person's: Android shows its own sharing sign the whole time, "Stop sharing" or the notice's End drop
// the parked one, the switch going off drops it, and HOLD_MS after the last take it ends by itself.
// Only sound takes reuse one (AudioPlaybackCapture); a shared screen (ScreenShare) always asks fresh, since Android 14+
// allows one virtual display per projection. Main thread throughout.
// Never: makes a projection without the person's tap, parks one that was lost or never recorded, or holds one past HOLD_MS.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.media.projection.MediaProjection;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.KeepAlive;

public final class ProjectionKeep {
    /** How long a parked yes lasts after the last take (ProjectionHold, the rule). */
    static final long HOLD_MS = ProjectionHold.HOLD_MS;

    private static Handler main; // made on the first park
    private static MediaProjection kept;
    private static MediaProjection.Callback watch;
    private static Runnable expiry;

    private ProjectionKeep() {}

    /** A take ended with `projection` (recorded: it captured; lost: Android or the person ended it). True when it is parked now. */
    static boolean park(Context context, MediaProjection projection, boolean recorded, boolean lost) {
        if (projection == null) return false;
        Context app = context.getApplicationContext();
        if (!ProjectionHold.mayPark(PhoneAudio.on(app), recorded, lost, PhoneAudioAsk.newest(projection))) return false;
        if (kept != null && kept != projection) drop(app);
        kept = projection;
        watch = new MediaProjection.Callback() {
            @Override public void onStop() { // "Stop sharing", the lock screen, or a newer projection
                if (kept != projection) return;
                clear();
                if (PhoneAudioAsk.newest(projection)) KeepAlive.phoneAudio(app, null);
            }
        };
        if (main == null) main = new Handler(Looper.getMainLooper());
        try { projection.registerCallback(watch, main); }
        catch (RuntimeException gone) { clear(); return false; }
        // The service already holds the mediaProjection type for it; its notice's End now drops the parked yes.
        KeepAlive.phoneAudio(app, () -> drop(app));
        expiry = () -> drop(app);
        main.postDelayed(expiry, HOLD_MS);
        return true;
    }

    /** The parked projection for a new sound take, or null (then Android asks). It is no longer parked afterwards. */
    static MediaProjection take() {
        MediaProjection again = kept;
        clear();
        return again;
    }

    /** Whether a yes is parked now. */
    public static boolean parked() { return kept != null; }

    /** Ends the parked projection (the switch went off, End, the hold ran out). */
    public static void drop(Context context) {
        MediaProjection gone = take();
        if (gone != null) PhoneAudio.release(context.getApplicationContext(), gone);
    }

    private static void clear() {
        MediaProjection was = kept;
        MediaProjection.Callback callback = watch;
        kept = null;
        watch = null;
        if (expiry != null && main != null) main.removeCallbacks(expiry);
        expiry = null;
        if (was != null && callback != null) { try { was.unregisterCallback(callback); } catch (RuntimeException ignored) { /* gone */ } }
    }
}
