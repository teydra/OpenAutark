// Owns: what Android gives to finding other devices over the public relays (relay/Finding, 29.12.2026): the list of relays from the
// app's assets (the desktop's own file, copied by the build), a clock that goes on in sleep, and what is kept over a restart (which
// pairs heard each other there, and the numbers of this app's last runs) – and the one alarm for a phone that lies asleep: its
// processor sleeps, so every half hour Android wakes it for a few seconds to look at its lines and to knock at a device it misses.
// KeepAlive holds the alarm, so it rings only while this phone belongs to a company or to a My ID.
// Never: rings exactly or more often, says what is said there, or keeps a key.
package com.teydralab.autark.android;

import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.Finding;
import com.teydralab.autark.android.relay.PcPassage;
import com.teydralab.autark.android.relay.find.Due;
import com.teydralab.autark.android.relay.find.Relays;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

final class FindSetup {
    /** A little more than the knock's own half hour (find/Pair), so that one is due when it rings. */
    private static final long BEAT_MS = 30 * 60_000, AWAKE_MS = 20_000;
    private static final String BEAT = "com.teydralab.autark.android.FIND_BEAT";

    private FindSetup() {}

    /** Once, at the start of the process; nothing is read or dialed before a device is looked for. */
    static void use(Context context) {
        Context app = context.getApplicationContext() == null ? context : context.getApplicationContext();
        Finding.use(() -> new Finding(relays(app), host -> "wss://" + host, Finding::date, new Due.Time() {
            @Override public long elapsed() { return SystemClock.elapsedRealtime(); }
            @Override public long wall() { return System.currentTimeMillis(); }
        }, new Kept(app.getSharedPreferences("find", Context.MODE_PRIVATE))));
        Finding.passages(then -> PcPassage.get(FindSetup::askPc, then));
    }

    /** One call to the PC of the company this phone is in now. */
    private static void askPc(Map<String, Object> params, Consumer<Object> answer) {
        UseLink link = UseLink.linked();
        if (link == null) { answer.accept(null); return; }
        link.callAsync(PcPassage.METHOD, params, new UseLink.Answer() {
            @Override public void result(Object result) { answer.accept(result); }
            @Override public void error(String message) { answer.accept(null); } // no PC there, or one from before this
        });
    }

    private static List<String> relays(Context app) {
        try (InputStream in = app.getAssets().open(Relays.ASSET)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] part = new byte[4096];
            for (int count = in.read(part); count >= 0; count = in.read(part)) out.write(part, 0, count);
            return Relays.read(out.toByteArray());
        } catch (IOException missing) {
            throw new IllegalStateException("The list of relays is missing.", missing);
        }
    }

    private static final class Kept implements Finding.Memory {
        private static final String HEARD = "heard", RUNS = "runs";
        /** Longer than a message can be played back (two minutes), on a clock that may have been set since. */
        private static final long RUN_MS = 10 * 60_000;
        private static final int MOST_RUNS = 32;
        private final SharedPreferences prefs;

        Kept(SharedPreferences prefs) { this.prefs = prefs; }

        @Override public synchronized boolean has(String pair) { return prefs.getStringSet(HEARD, Collections.emptySet()).contains(pair); }

        @Override public synchronized void add(String pair) {
            Set<String> all = new HashSet<>(prefs.getStringSet(HEARD, Collections.emptySet()));
            if (all.add(pair)) prefs.edit().putStringSet(HEARD, all).apply();
        }

        /** Each as `<when it began>:<number>`. */
        @Override public synchronized Collection<String> runs(String run) {
            long now = System.currentTimeMillis();
            List<String> kept = new ArrayList<>(prefs.getStringSet(RUNS, Collections.emptySet()));
            Collections.sort(kept);
            List<String> before = new ArrayList<>();
            for (String one : kept) before.add(one.substring(one.indexOf(':') + 1));
            kept.add(now + ":" + run);
            while (kept.size() > MOST_RUNS) kept.remove(0);
            prefs.edit().putStringSet(RUNS, new HashSet<>(kept)).apply();
            return before;
        }
    }

    /** The alarm, from its making until close(). Main thread. */
    static final class Beat {
        private final Context context;
        private final AlarmManager alarms;
        private final PowerManager.WakeLock awake;
        private final PendingIntent ring;
        private final BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context from, Intent intent) {
                next();
                if (awake != null) awake.acquire(AWAKE_MS); // Android itself holds the processor only until this returns
                Finding.beat();
            }
        };

        @SuppressLint("UnspecifiedRegisterReceiverFlag") // before Android 13 there is no such flag: another app that sends it only makes the phone look once
        Beat(Context context) {
            this.context = context;
            alarms = context.getSystemService(AlarmManager.class);
            PowerManager power = context.getSystemService(PowerManager.class);
            awake = power == null ? null : power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:find");
            if (awake != null) awake.setReferenceCounted(false);
            IntentFilter filter = new IntentFilter(BEAT);
            if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
            else context.registerReceiver(receiver, filter);
            ring = PendingIntent.getBroadcast(context, 0, new Intent(BEAT).setPackage(context.getPackageName()), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            next();
        }

        private void next() {
            if (alarms != null) alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + BEAT_MS, ring);
        }

        void close() {
            if (alarms != null) alarms.cancel(ring);
            context.unregisterReceiver(receiver);
        }
    }
}
