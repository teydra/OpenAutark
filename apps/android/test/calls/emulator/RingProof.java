package com.teydralab.autark.ringproof;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.ContextWrapper;
import android.media.MediaPlayer;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager.WakeLock;
import android.os.SystemClock;
import android.telecom.TelecomManager;
import android.util.Log;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/** Drive the installed release through the same notify event as DebugRing. No answer or end event. */
public final class RingProof extends Instrumentation implements Runnable {
    private static final String APP = "com.teydralab.autark.android.";
    private static final String ID = "synthetic-748";
    private final Handler main = new Handler(Looper.getMainLooper());
    private Field player, callId, playbackWake, limit;
    private Method owned;
    private MediaPlayer original;
    private WakeLock wake;
    private long start, activeBefore45, stopped;

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        main.post(this); // after Application.onCreate, on the same thread as both production timers
    }

    @Override public void run() {
        try {
            if (start == 0) inject();
            else observe();
        } catch (Throwable failure) {
            finish(Activity.RESULT_CANCELED, result(Log.getStackTraceString(failure)));
        }
    }

    private void inject() throws Exception {
        // Model a phone without Telecom. Never register a PhoneAccount or submit a system call.
        Context app = new ContextWrapper(getTargetContext().getApplicationContext()) {
            @Override public Context getApplicationContext() { return this; }
            @Override public Object getSystemService(String name) {
                return TELECOM_SERVICE.equals(name) ? null : super.getSystemService(name);
            }
        };
        require(app.getSystemService(TelecomManager.class) == null, "Telecom available");
        ClassLoader loader = app.getClassLoader();
        Class<?> ringer = loader.loadClass(APP + "CallRinger");
        player = field(ringer, "player");
        callId = field(ringer, "callId");
        playbackWake = field(ringer, "playbackWake");
        limit = field(ringer, "limit");
        owned = loader.loadClass(APP + "CallNotice").getDeclaredMethod("owned");
        owned.setAccessible(true);
        require(player.get(null) == null && callId.get(null) == null && !ownsCall(), "already ringing");
        Method event = loader.loadClass(APP + "AppNotices").getMethod("event", Context.class, Map.class);
        Map<String, Object> call = new HashMap<>();
        call.put("id", ID);
        call.put("alert", "sound");
        call.put("vibrate", false);
        call.put("until", (double) (System.currentTimeMillis() + 120_000));
        Map<String, Object> data = new HashMap<>();
        data.put("kind", "call");
        data.put("conversationId", "synthetic-chat");
        data.put("call", call);
        start = SystemClock.elapsedRealtime();
        event.invoke(null, app, data);
        main.post(this); // queued behind CallNotice.receive
    }

    private void observe() throws Exception {
        long ms = SystemClock.elapsedRealtime() - start;
        MediaPlayer current = (MediaPlayer) player.get(null);
        if (original == null) {
            NotificationChannel channel = getTargetContext().getSystemService(NotificationManager.class)
                    .getNotificationChannel("calls-silent-ring");
            require(channel != null && channel.getSound() == null && !channel.shouldVibrate(), "expected silent channel");
            require(ms < 5_000 && current != null, "no prompt local player at " + ms);
            original = current;
            wake = (WakeLock) playbackWake.get(null);
        }
        if (current != null) {
            require(stopped == 0 && ms < 48_000, "still or again playing at " + ms);
            require(ownsCall() && ID.equals(callId.get(null)) && limit.get(null) != null
                    && wake.isHeld() && current == original && current.isLooping() && current.isPlaying(),
                    "lost active local ring at " + ms);
            if (ms < 45_000) {
                if (activeBefore45 == 0 || (activeBefore45 < 43_000 && ms >= 43_000))
                    sendStatus(1, result("loop playing, silent channel, elapsedMs=" + ms));
                activeBefore45 = ms;
            }
        } else {
            // owned() includes expired entries until cancel actually removes them. active() alone checks a clock.
            require(!ownsCall() && callId.get(null) == null && limit.get(null) == null
                    && playbackWake.get(null) == null && !wake.isHeld(), "incomplete cleanup at " + ms);
            try {
                require(!original.isPlaying(), "detached player still running");
            } catch (IllegalStateException released) {
                // MediaPlayer.isPlaying throws after CallRinger.stopAll releases it.
            }
            if (stopped == 0) {
                stopped = ms;
                String evidence = "activeBefore45Ms=" + activeBefore45 + " stoppedMs=" + stopped;
                sendStatus(1, result(evidence));
                require(activeBefore45 >= 43_000 && stopped >= 45_000 && stopped <= 48_000, evidence);
            } else if (ms - stopped >= 2_000) {
                finish(Activity.RESULT_OK, result("PASS"));
                return;
            }
        }
        main.postDelayed(this, 250);
    }

    private boolean ownsCall() throws Exception {
        return ((Set<?>) owned.invoke(null)).contains(ID);
    }

    private static Field field(Class<?> owner, String name) throws Exception {
        Field field = owner.getDeclaredField(name);
        field.setAccessible(true);
        return field;
    }

    private static void require(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static Bundle result(String message) {
        Bundle bundle = new Bundle();
        bundle.putString("ring", message);
        return bundle;
    }
}
