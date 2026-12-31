// Owns: the two read-only answers the phone gives over the Autark link for phone.status and phone.logcat (09.12.2026,
// quest 3.1.31 step 2, no new permission): the status from Android's plain APIs (Build, BatteryManager, display, power, keyguard,
// connectivity, free storage, the app's own version) and the tail of Autark's own log (`logcat -d --pid=<own pid>`: an
// app reads its own process's log without any log permission; never other apps' lines), redacted and bounded by LogTail.
// A value Android does not give is left out, never guessed.
// Never: changes anything on the phone, reads another app's log, runs a shell or any command but logcat with fixed arguments,
// or sends a line that did not pass LogTail.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.display.DisplayManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.StatFs;
import android.view.Display;
import com.teydralab.autark.android.relay.Json;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

final class PhoneReport {
    private PhoneReport() {}

    private static final Pattern TAG = Pattern.compile("[A-Za-z0-9_.][A-Za-z0-9_.-]{0,79}");
    /** logcat -t gives at most this many lines; reading stops after this many characters even then. */
    private static final int READ_CHARS = 2 * 1024 * 1024;

    /** The phone's own display is on (PhoneFacts.lit). */
    static boolean lit(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        DisplayManager displays = context.getSystemService(DisplayManager.class);
        Display own = displays == null ? null : displays.getDisplay(Display.DEFAULT_DISPLAY);
        android.media.AudioManager audio = context.getSystemService(android.media.AudioManager.class);
        int mode = audio == null ? android.media.AudioManager.MODE_NORMAL : audio.getMode();
        return PhoneFacts.lit(power != null && power.isInteractive(), own == null ? 0 : own.getState(),
                mode == android.media.AudioManager.MODE_IN_CALL || mode == android.media.AudioManager.MODE_IN_COMMUNICATION);
    }

    /** What `lit` went by, in Android's own two answers, for the log: a phone may call a display off that shows only black (1.9.12). */
    static String litBy(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        DisplayManager displays = context.getSystemService(DisplayManager.class);
        Display own = displays == null ? null : displays.getDisplay(Display.DEFAULT_DISPLAY);
        return "interactive " + (power != null && power.isInteractive()) + ", display state " + (own == null ? 0 : own.getState());
    }

    /** phone.status: only what Android answered. */
    static Map<String, Object> status(Context context) {
        Map<String, Object> out = Json.map("model", Build.MODEL, "androidVersion", Build.VERSION.RELEASE);
        try { out.put("appVersion", context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName); }
        catch (Exception unknown) { /* left out */ }
        try {
            Intent battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (battery != null) {
                int percent = PhoneFacts.percent(battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1));
                if (percent >= 0) out.put("batteryPercent", percent);
                int state = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                if (state >= 0) out.put("charging", state == BatteryManager.BATTERY_STATUS_CHARGING || state == BatteryManager.BATTERY_STATUS_FULL);
            }
        } catch (RuntimeException unknown) { /* left out */ }
        try {
            DisplayManager displays = context.getSystemService(DisplayManager.class);
            Display screen = displays == null ? null : displays.getDisplay(Display.DEFAULT_DISPLAY);
            String display = screen == null ? null : PhoneFacts.display(screen.getState());
            if (display != null) out.put("display", display);
            PowerManager power = context.getSystemService(PowerManager.class);
            if (power != null) out.put("interactive", lit(context));
            android.app.KeyguardManager keyguard = context.getSystemService(android.app.KeyguardManager.class);
            if (keyguard != null) out.put("locked", keyguard.isKeyguardLocked());
        } catch (RuntimeException unknown) { /* left out */ }
        try {
            ConnectivityManager connectivity = context.getSystemService(ConnectivityManager.class);
            Network active = connectivity == null ? null : connectivity.getActiveNetwork();
            NetworkCapabilities caps = active == null ? null : connectivity.getNetworkCapabilities(active);
            if (connectivity != null) out.put("network", PhoneFacts.network(caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
                    caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI), caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
                    caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)));
        } catch (RuntimeException unknown) { /* left out */ }
        try { out.put("freeStorageMb", PhoneFacts.megabytes(new StatFs(Environment.getDataDirectory().getPath()).getAvailableBytes())); }
        catch (RuntimeException unknown) { /* left out */ }
        return out;
    }

    /** phone.logcat: `count`, `tag`, `priority` (V D I W E F), `sinceMs` (epoch ms) as the PC sends them; Autark's own process only. */
    static Map<String, Object> logcat(Map<String, Object> args) throws UseService.UseError {
        int count = (int) Math.max(1, Math.min(LogTail.MAX_LINES, Json.num(args, "count", 100)));
        String priority = Json.str(args, "priority") == null ? "V" : Json.str(args, "priority");
        String tag = Json.str(args, "tag");
        if (!priority.matches("[VDIWEF]") || (tag != null && !TAG.matcher(tag).matches()))
            throw new UseService.UseError("bad_request", "Use priority V, D, I, W, E or F and an optional plain log tag.");
        List<String> command = new ArrayList<>(Arrays.asList("logcat", "-d", "-t", String.valueOf(count), "-v", "threadtime,epoch,usec", "--pid=" + android.os.Process.myPid()));
        command.add(tag == null ? "*:" + priority : tag + ":" + priority);
        if (tag != null) command.add("*:S");
        List<String> raw = new ArrayList<>();
        Process process = null;
        try {
            process = new ProcessBuilder(command).redirectErrorStream(true).start();
            try (BufferedReader in = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                int chars = 0;
                for (String line = in.readLine(); line != null && chars < READ_CHARS; line = in.readLine()) { raw.add(line); chars += line.length() + 1; }
            }
        } catch (IOException failed) {
            throw new UseService.UseError("unavailable", "Android did not let Autark read its own log: " + failed.getClass().getSimpleName() + ". Nothing was changed.");
        } finally {
            if (process != null) process.destroy();
        }
        LogTail.Tail tail = LogTail.of(raw, count, Json.num(args, "sinceMs", 0));
        return Json.map("lines", tail.lines, "truncated", tail.truncated);
    }
}
