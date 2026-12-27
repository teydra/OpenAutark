// Owns: autark.location: a position measured now, by every source the phone has switched on. A good one is taken at once; from a
// rough one on it waits a little for a better one.
// Android gives a position to an app the person allowed "While using the app" only while the app counts as in use. With Autark's
// accessibility service on it does, also with the screen dark; without it a small window of Autark's stands on the screen meanwhile.
// Never: an old position as if it were a new one, or a way around the person's choice in Android's question.
package com.teydralab.autark.android.code;

import android.Manifest;
import android.annotation.TargetApi;
import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.HandlerThread;
import android.os.Process;
import android.os.SystemClock;
import java.util.List;

final class CodeLocation {
    static final int SECONDS = 15;
    private static final float GOOD_METRES = 30;
    private static final long BETTER_MS = 8_000, WINDOW_MS = 10_000;

    private CodeLocation() { }

    static Location now(CodeContext context, CodeWire.Host host, int seconds) {
        if (!allowed(context, Manifest.permission.ACCESS_COARSE_LOCATION) && !allowed(context, Manifest.permission.ACCESS_FINE_LOCATION)) {
            String answer = host.ask(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION});
            // Only the rough position is an answer too; autark.ask calls that denied, because one of the two was.
            if (!allowed(context, Manifest.permission.ACCESS_COARSE_LOCATION)) throw new CodeScript.Problem("blocked".equals(answer)
                ? "Android no longer asks for the location on this phone. Its owner has to allow it: Android's settings, Apps, Autark, Permissions, Location."
                : "The person did not allow the location.");
        }
        LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        List<String> sources = manager.getProviders(true);
        sources.remove(LocationManager.PASSIVE_PROVIDER);
        if (sources.isEmpty()) throw new CodeScript.Problem("Location is switched off on this phone, so Android has no position.");
        boolean window = !usable(context);
        if (window) host.window(true);
        try {
            for (long end = SystemClock.elapsedRealtime() + WINDOW_MS; window && !usable(context); SystemClock.sleep(100))
                if (SystemClock.elapsedRealtime() > end) throw new CodeScript.Problem("Android gives the position only while Autark is open on the screen or its accessibility service is on. Neither was the case.");
            return measured(manager, sources, seconds);
        } finally { if (window) host.window(false); }
    }

    private static boolean allowed(Context context, String permission) { return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }

    /** Whether Android would give this app a position right now. */
    private static boolean usable(Context context) {
        if (Build.VERSION.SDK_INT >= 29) return op(context, AppOpsManager.OPSTR_FINE_LOCATION) || op(context, AppOpsManager.OPSTR_COARSE_LOCATION);
        // Android 8 and 9 know no "While using the app", but give an app in the background a position only a few times an hour.
        ActivityManager.RunningAppProcessInfo state = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(state);
        return state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE;
    }

    @TargetApi(29)
    private static boolean op(Context context, String op) {
        AppOpsManager ops = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
        return ops.unsafeCheckOpNoThrow(op, Process.myUid(), context.getPackageName()) == AppOpsManager.MODE_ALLOWED;
    }

    private static Location measured(LocationManager manager, List<String> sources, int seconds) {
        long start = SystemClock.elapsedRealtimeNanos();
        Best best = new Best(start);
        HandlerThread thread = new HandlerThread("agent-code-location");
        thread.start();
        SecurityException refused = null;
        int asked = 0;
        try {
            for (String source : sources) {
                try { manager.requestLocationUpdates(source, 0, 0, best, thread.getLooper()); asked++; }
                catch (SecurityException rough) { refused = rough; } // the person gave only the rough position; the next source may do
                catch (IllegalArgumentException gone) { /* switched off meanwhile */ }
            }
            if (asked == 0) throw new CodeScript.Problem(refused == null ? "This phone has no source for a position." : "Android did not give the position: " + refused.getMessage());
            Location place = best.by(start / 1_000_000 + seconds * 1000L);
            if (place == null) throw new CodeScript.Problem("No position came within " + seconds + " seconds. Inside a building it can take longer.");
            return place;
        } finally {
            manager.removeUpdates(best);
            thread.quit();
        }
    }

    /** Collects what the sources say. Older phones call the methods that are empty here, and an interface without them would break. */
    @SuppressWarnings("deprecation")
    private static final class Best implements LocationListener {
        private final long start;
        private Location best;
        private long first;

        Best(long start) { this.start = start; }

        @Override public synchronized void onLocationChanged(Location place) {
            if (place == null || place.getElapsedRealtimeNanos() < start) return;
            if (best == null) first = SystemClock.elapsedRealtime();
            if (best == null || !best.hasAccuracy() || place.hasAccuracy() && place.getAccuracy() <= best.getAccuracy()) best = place;
            notifyAll();
        }

        /** The best position there is by then, or null. */
        synchronized Location by(long end) {
            while (true) {
                long now = SystemClock.elapsedRealtime(), until = best == null ? end : Math.min(end, first + BETTER_MS);
                if (best != null && best.hasAccuracy() && best.getAccuracy() <= GOOD_METRES || now >= until) return best;
                try { wait(until - now); } catch (InterruptedException over) { return best; }
            }
        }

        @Override public void onStatusChanged(String source, int status, Bundle more) { }
        @Override public void onProviderEnabled(String source) { }
        @Override public void onProviderDisabled(String source) { }
    }
}
