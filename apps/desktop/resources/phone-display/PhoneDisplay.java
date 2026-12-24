// The agents' own screen on an Android phone (2.1.98, 22.12.2026). Stanislaus: "ein Handy kann direkt einen virtuellen
// Bildschirm daneben aufmachen. Somit könnte die KI auf dem Handy arbeiten, ohne den User zu nerven."
// Runs on the phone as the shell user, started by src/runtime/phone/second-screen.ts through adb:
//   CLASSPATH=/data/local/tmp/autark-display-<hash>.jar exec app_process / com.teydra.autark.display.PhoneDisplay
// It makes one virtual display, opens apps there and works in them; the person's screen gets no touch, no key, no keyboard
// and no light from it. One JSON request per line on stdin, one JSON answer per line on stdout. No port, no socket and no
// file: when stdin ends (job over, Autark closed, cable out) the process ends, Android removes the display, and with
// DESTROY_CONTENT_ON_REMOVAL the apps on it end there and never come up in front of the person.
//
// Why the shell user: an ordinary app may neither start other apps on its display nor have it trusted. The shell holds
// ADD_TRUSTED_DISPLAY and ADD_ALWAYS_UNLOCKED_DISPLAY since Android 13 (AOSP packages/Shell/AndroidManifest.xml).
// Why Android 14 at least (second-screen.ts asks before it starts this): only since 14 can a display have a focus of its
// own and leave the phone's top focus where it is (OWN_FOCUS, STEAL_TOP_FOCUS_DISABLED). On 13 the first tap here took the
// focus, and what the person typed next landed in the agent's field (seen on the emulator, 22.12.2026).
// The lock stays the person's: it follows their own screen group, also while this screen is awake (14 to 17, emulator).
// `missing()` proves after the start that the display got each protection, and it is given back at once when one is missing.
// Autark's own app runs here like any other (23.12.2026). It is one window for every company on the phone, so the display is
// named after the company whose agent works on it (`sign`), and the app shows that one alone there (AgentScreen.java in the app).
// Newer phones may refuse a plain display its own screen group. DeviceDisplay.java then opens it the other way Android has;
// that one has to pass the same proof.
//
// Build: build.ps1 beside this file. Hidden Android calls go through reflection; each is one that scrcpy or the phone's
// own am, input and uiautomator commands use as well.

package com.teydra.autark.display;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.UiAutomation;
import android.app.role.RoleManager;
import android.companion.CompanionDeviceManager;
import android.content.AttributionSource;
import android.content.ComponentName;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Icon;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.hardware.input.InputManager;
import android.media.Image;
import android.media.ImageReader;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.UserManager;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.SparseArray;
import android.view.Display;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class PhoneDisplay {
    static final String SHELL = "com.android.shell";
    private static final String CHANNEL = "autark-second-screen";
    /** A notice nobody renews (cable out) leaves by itself after this. */
    private static final long NOTICE_MS = 90_000;
    /** Without a request for this long the helper ends by itself. The PC closes an unused screen after 10 minutes
     *  (second-screen.ts IDLE_MS); this is for a PC that sleeps, froze or left the network, where stdin never ends and the
     *  phone would stay awake until somebody looks at it. */
    private static final long UNUSED_MS = 11 * 60_000;

    // android.hardware.display.DisplayManager; the hidden ones are the same numbers in Android 13 to 17.
    private static final int PUBLIC = 1, OWN_CONTENT_ONLY = 1 << 3, SUPPORTS_TOUCH = 1 << 6, ROTATES_WITH_CONTENT = 1 << 7,
            DESTROY_CONTENT_ON_REMOVAL = 1 << 8, TRUSTED = 1 << 10, OWN_DISPLAY_GROUP = 1 << 11, ALWAYS_UNLOCKED = 1 << 12,
            TOUCH_FEEDBACK_DISABLED = 1 << 13, OWN_FOCUS = 1 << 14, STEAL_TOP_FOCUS_DISABLED = 1 << 16;
    // android.view.Display: what the finished display says about itself.
    private static final int SHOWS_TRUSTED = 1 << 7, SHOWS_ALWAYS_UNLOCKED = 1 << 9, SHOWS_OWN_FOCUS = 1 << 11,
            SHOWS_STEAL_TOP_FOCUS_DISABLED = 1 << 12;
    private static final String GROUP = "a screen group of its own";
    /** Android 16: its later releases are the first that may keep a plain display in the person's group. */
    private static final int GROUP_MAY_LACK = 36;

    private final Context system;
    private final Context shell;
    private final HandlerThread worker = new HandlerThread("autark-display");
    private final Handler handler;
    private PrintStream out;

    private ImageReader reader;
    private Image frame;
    private VirtualDisplay display;
    /** Set when `display` came the second way. */
    private volatile DeviceDisplay device;
    private PowerManager.WakeLock awake;
    private int id = -1;
    private int width;
    private int height;
    private int dpi;
    /** Whose agent works here, in a form that says nothing else (second-screen.ts companySign); empty when the PC named none. */
    private String sign = "";
    private JSONObject notice;
    private boolean noticeSeen;
    /** When the last request came or was answered, on the clock that also runs while the phone sleeps. */
    private volatile long used = SystemClock.elapsedRealtime();

    public static void main(String[] args) {
        PrintStream lines = System.out;
        System.setOut(System.err); // whatever a system class prints stays out of the answers
        try {
            Looper.prepareMainLooper();
            Class<?> activityThread = Class.forName("android.app.ActivityThread");
            Object thread = activityThread.getMethod("systemMain").invoke(null);
            Context system = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
            PhoneDisplay self = new PhoneDisplay(system, lines);
            Thread requests = new Thread(self::serve, "autark-requests");
            requests.start();
            Thread end = new Thread(self::endUnused, "autark-end");
            end.setDaemon(true);
            end.start();
            Looper.loop();
        } catch (Throwable error) {
            lines.println("{\"error\":" + JSONObject.quote(message(error)) + ",\"code\":\"start\"}");
            lines.flush();
            System.exit(1);
        }
    }

    private PhoneDisplay(Context system, PrintStream out) {
        this.system = system;
        this.shell = new ShellContext(system);
        this.out = out;
        worker.start();
        handler = new Handler(worker.getLooper());
    }

    /** The shell's name on every call: the system checks that the package belongs to the calling user. */
    static final class ShellContext extends ContextWrapper {
        ShellContext(Context base) { super(base); }
        @Override public String getPackageName() { return SHELL; }
        @Override public String getOpPackageName() { return SHELL; }
        @Override public Context getApplicationContext() { return this; }
        @Override public AttributionSource getAttributionSource() {
            return new AttributionSource.Builder(android.os.Process.myUid()).setPackageName(SHELL).build();
        }
    }

    // ------------------------------------------------------------------ requests

    private void serve() {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                if (line.trim().isEmpty()) continue;
                JSONObject request = null;
                JSONObject answer;
                used = SystemClock.elapsedRealtime();
                try {
                    request = new JSONObject(line);
                    answer = run(request);
                } catch (Refusal refusal) {
                    answer = new JSONObject().put("error", refusal.getMessage()).put("code", refusal.code).put("facts", refusal.facts);
                } catch (Throwable error) {
                    answer = new JSONObject().put("error", message(error)).put("code", "failed");
                }
                if (request != null) answer.put("id", request.opt("id"));
                say(answer);
                used = SystemClock.elapsedRealtime();
                if (request != null && "stop".equals(request.optString("op"))) break;
            }
        } catch (Throwable ended) {
            // stdin is gone: the same as its end
        }
        close();
        System.exit(0);
    }

    private synchronized void say(JSONObject answer) {
        out.println(answer.toString());
        out.flush();
    }

    private JSONObject run(JSONObject request) throws Exception {
        String op = request.optString("op");
        if (op.equals("start")) return start(request);
        if (op.equals("stop")) return new JSONObject().put("ok", true);
        if (display == null) throw new Refusal("closed", "The second screen is not open.");
        renewNotice();
        if (!op.equals("open") && !op.equals("state")) onlyKnowing(top(tasks(), id));
        switch (op) {
            case "open": return open(request);
            case "shot": return shot(request);
            case "tree": return tree();
            case "tap": return tap((float) request.getDouble("x"), (float) request.getDouble("y"));
            case "swipe": return swipe(request.getJSONArray("points"), request.optInt("ms", 400));
            case "type": return type(request.getString("text"));
            case "key": return key(request.getInt("code"));
            case "state": return state();
            default: throw new Refusal("bad_request", "Unknown request " + op + ".");
        }
    }

    // ------------------------------------------------------------------ the display

    private JSONObject start(JSONObject request) throws Exception {
        if (display != null) throw new Refusal("conflict", "The second screen is already open.");
        sign = request.optString("sign");
        String name = ("Autark " + sign).trim();
        size();
        // PUBLIC, because up to Android 16 the windows of a private virtual display cannot be read
        // (AccessibilityManagerService.isValidDisplay leaves them out). Not PRESENTATION: no app takes it for a TV to show
        // itself on. No system decorations: no second launcher, no second navigation bar.
        // STEAL_TOP_FOCUS_DISABLED: neither an app that starts here nor a touch takes the phone's top focus, so the person's
        // field keeps its keyboard (DisplayWindowSettings sets mDontMoveToTop from it).
        int flags = PUBLIC | OWN_CONTENT_ONLY | SUPPORTS_TOUCH | ROTATES_WITH_CONTENT | DESTROY_CONTENT_ON_REMOVAL | TRUSTED
                | OWN_DISPLAY_GROUP | ALWAYS_UNLOCKED | TOUCH_FEEDBACK_DISABLED | OWN_FOCUS | STEAL_TOP_FOCUS_DISABLED;
        JSONObject facts = new JSONObject().put("sdk", Build.VERSION.SDK_INT).put("oneUi", oneUi());
        CompanionDeviceManager companions = Build.VERSION.SDK_INT >= GROUP_MAY_LACK ? service(Context.COMPANION_DEVICE_SERVICE) : null;
        if (companions != null) DeviceDisplay.sweep(companions);
        DisplayManager displays = DisplayManager.class.getConstructor(Context.class).newInstance(shell);
        display = displays.createVirtualDisplay(name, width, height, dpi, picture(), flags);
        if (display == null) throw new Refusal("unsupported", "Android made no second screen.");
        List<String> missing = proof(facts, "plain");
        if (companions != null && missing.equals(Arrays.asList(GROUP))) {
            display.release();
            display = null;
            // Without OWN_DISPLAY_GROUP: Android gives a virtual device's displays one group together, and asking for one's
            // own on top would lead back to the person's (LogicalDisplayMapper.assignDisplayGroupLocked, Android 17).
            try {
                Object devices = service("virtualdevice");
                if (devices == null) throw new IllegalStateException("no virtual devices on this phone");
                device = DeviceDisplay.open(companions, devices, service(Context.ROLE_SERVICE), name, width, height, dpi, this::picture, flags & ~OWN_DISPLAY_GROUP, handler::post);
                display = device.display;
                facts.put("role", device.role);
                missing = proof(facts, "device");
            } catch (Throwable error) { facts.put("deviceError", message(error)); }
        }
        if (!missing.isEmpty()) {
            close();
            throw new Refusal("unsupported", "This phone gives a second screen without " + String.join(", ", missing) + ".", facts);
        }
        id = display.getDisplay().getDisplayId();
        // Its own screen group falls asleep by itself like the person's; this lock keeps only this group awake.
        PowerManager power = service(Context.POWER_SERVICE);
        awake = (PowerManager.WakeLock) PowerManager.class.getMethod("newWakeLock", int.class, String.class, int.class)
                .invoke(power, PowerManager.SCREEN_BRIGHT_WAKE_LOCK, "autark:second-screen", id);
        awake.setReferenceCounted(false);
        awake.acquire();
        notice = request.optJSONObject("notice");
        renewNotice();
        handler.postDelayed(this::watch, 2_000);
        return new JSONObject().put("ok", true).put("display", id).put("width", width).put("height", height).put("facts", facts);
    }

    /** What the display is drawn into. A new one for each: a surface takes a second display only once the first let go of it. */
    private synchronized Surface picture() {
        if (frame != null) frame.close();
        frame = null;
        if (reader != null) reader.close();
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3);
        reader.setOnImageAvailableListener(this::newFrame, handler);
        return reader.getSurface();
    }

    /** Samsung's own version, which decides more about such a phone than Android's. Nothing on another phone. */
    private static String oneUi() {
        try { return (String) Class.forName("android.os.SystemProperties").getMethod("get", String.class).invoke(null, "ro.build.version.oneui"); }
        catch (Throwable unknown) { return ""; }
    }

    /** The shape of the person's screen, upright and at most 1080 wide: apps look as they do there, pictures stay small. */
    @SuppressWarnings("deprecation")
    private void size() {
        DisplayMetrics own = new DisplayMetrics();
        system.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(own);
        int wide = Math.min(own.widthPixels, own.heightPixels);
        double scale = Math.min(1, 1080d / wide);
        width = (int) Math.round(wide * scale) & ~1;
        height = (int) Math.round(Math.max(own.widthPixels, own.heightPixels) * scale) & ~1;
        dpi = (int) Math.round(own.densityDpi * scale);
    }

    /** Asks `missing` until nothing is, for a second at most: Android decides on the group while it makes the display, so
     *  time should change nothing, and the log says whether it did. */
    private List<String> proof(JSONObject facts, String way) throws Exception {
        Display made = display.getDisplay();
        long start = SystemClock.uptimeMillis();
        List<String> missing = missing(made);
        while (!missing.isEmpty() && SystemClock.uptimeMillis() - start < 1_000) {
            SystemClock.sleep(100);
            missing = missing(made);
        }
        facts.put("way", way).put(way, new JSONObject().put("flags", "0x" + Integer.toHexString(made.getFlags())).put("group", group(made))
                .put("ms", SystemClock.uptimeMillis() - start));
        return missing;
    }

    private static int group(Display made) throws Exception {
        Class<?> type = Class.forName("android.view.DisplayInfo");
        Object info = type.getConstructor().newInstance();
        Display.class.getMethod("getDisplayInfo", type).invoke(made, info);
        return type.getField("displayGroupId").getInt(info);
    }

    /** What the finished display lacks of what keeps the person's screen, keyboard and lock apart from it. */
    private static List<String> missing(Display made) throws Exception {
        List<String> missing = new ArrayList<>();
        int has = made.getFlags();
        if ((has & SHOWS_TRUSTED) == 0) missing.add("trust");
        if ((has & SHOWS_ALWAYS_UNLOCKED) == 0) missing.add("a lock of its own");
        if ((has & SHOWS_OWN_FOCUS) == 0 || (has & SHOWS_STEAL_TOP_FOCUS_DISABLED) == 0) missing.add("a focus of its own");
        if (group(made) == 0) missing.add(GROUP);
        return missing;
    }

    private synchronized void newFrame(ImageReader from) {
        if (from != reader) return;
        Image next = from.acquireLatestImage();
        if (next == null) return;
        if (frame != null) frame.close();
        frame = next; // a still screen sends no further frame, so the last one is kept for the next picture
    }

    private synchronized void close() {
        try { if (notice != null) notices().cancel(CHANNEL, id); } catch (Throwable ignored) { /* it times out */ }
        notice = null;
        if (device != null) device.close();
        else if (display != null) display.release();
        device = null;
        display = null;
        if (awake != null && awake.isHeld()) awake.release();
        if (frame != null) frame.close();
        frame = null;
        if (reader != null) reader.close();
    }

    // ------------------------------------------------------------------ the person sees it and can end it

    private NotificationManager notices() throws Exception { return service(Context.NOTIFICATION_SERVICE); }

    /** A quiet line in the phone's notifications while the second screen is open; it is renewed, or it leaves by itself. */
    private synchronized void renewNotice() throws Exception {
        if (notice == null || noticeSeen && !noticeThere()) return;
        NotificationManager manager = notices();
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, notice.optString("channel", "Autark"), NotificationManager.IMPORTANCE_LOW));
        Bundle name = new Bundle();
        name.putString("android.substName", "Autark"); // else the line stands under "Shell"
        manager.notify(CHANNEL, id, new Notification.Builder(shell, CHANNEL)
                .setSmallIcon(Icon.createWithResource("android", android.R.drawable.ic_menu_slideshow))
                .setContentTitle(notice.optString("title")).setContentText(notice.optString("text"))
                .setStyle(new Notification.BigTextStyle().bigText(notice.optString("text")))
                .setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(true)
                // A tap takes it away like a swipe does (watch() then ends all): Android itself removes a tapped notice that
                // has somewhere to go, and this goes nowhere. Ongoing, so that "Clear all" does not end it by accident.
                .setAutoCancel(true).setContentIntent(PendingIntent.getBroadcast(shell, 0, new Intent(CHANNEL).setPackage("com.android.shell"), PendingIntent.FLAG_IMMUTABLE))
                .setTimeoutAfter(NOTICE_MS).addExtras(name).build());
    }

    private boolean noticeThere() throws Exception {
        for (StatusBarNotification shown : notices().getActiveNotifications()) if (CHANNEL.equals(shown.getTag()) && shown.getId() == id) return true;
        return false;
    }

    /** A helper nobody uses any more ends. On a thread of its own and without a lock: an answer that a lost PC no longer
     *  reads would hold `say`, and with it everything that waits for the same lock. Android takes the display and the wake
     *  lock back with the process; the pairing under a device's display it would keep. */
    private void endUnused() {
        while (SystemClock.elapsedRealtime() - used <= UNUSED_MS) SystemClock.sleep(2_000);
        try { notices().cancel(CHANNEL, id); } catch (Throwable ignored) { /* it times out */ }
        DeviceDisplay device = this.device;
        if (device != null) device.unpair();
        Runtime.getRuntime().halt(0);
    }

    /** Every two seconds: a notice the person swiped away ends the screen at once. */
    private void watch() {
        try {
            synchronized (this) {
                if (display == null) return;
                boolean there = notice != null && noticeThere();
                if (there) noticeSeen = true;
                else if (noticeSeen) {
                    say(new JSONObject().put("event", "dismissed"));
                    close();
                    System.exit(0);
                }
            }
            if (++beats % 15 == 0) renewNotice();
        } catch (Throwable ignored) { /* no notice on this phone: the job's own stop remains */ }
        handler.postDelayed(this::watch, 2_000);
    }
    private int beats;

    // ------------------------------------------------------------------ apps

    /** In the manifest of an Autark app that shows on this display the one company it is named after, and no other. */
    private static final String KNOWS = "com.teydralab.autark.companyScreen";

    private static boolean own(String pkg) { return pkg.matches("com\\.teydralab\\.autark\\.android(\\..+)?"); }

    private boolean knows(String pkg) {
        try {
            Bundle said = system.getPackageManager().getApplicationInfo(pkg, PackageManager.GET_META_DATA).metaData;
            return !sign.isEmpty() && said != null && said.getInt(KNOWS) > 0;
        } catch (PackageManager.NameNotFoundException gone) { return false; }
    }

    /** Another app may bring Autark's window here (a link, "Share"). One that would show any company is neither read nor touched. */
    private void onlyKnowing(Task here) throws Refusal {
        if (here != null && own(here.pkg) && !knows(here.pkg)) throw new Refusal("forbidden", "This Autark app is too old for the second screen: it does not know yet whose agent works there.");
    }

    /** The person speaks with Autark while they look at something else. The call lives in the app's one window and would end with
     *  this display. The notice of its service says so (KeepAlive.voiceNotice: sortKey "live"; "Hey Autark" waiting for its word has none). */
    private static boolean speaks(String pkg) throws Exception {
        for (String line : command(Arrays.asList("/system/bin/dumpsys", "activity", "services", pkg)).split("\n")) if (line.contains("Notification(") && line.contains("sortKey=live")) return true;
        return false;
    }

    private JSONObject open(JSONObject request) throws Exception {
        Intent intent;
        String url = request.optString("url");
        String pkg = request.optString("package");
        if (!system.getSystemService(UserManager.class).isUserUnlocked()) {
            throw new Refusal("locked", "The phone was not unlocked since it was switched on; until then its apps and their data stay encrypted.");
        }
        if (!url.isEmpty()) {
            intent = new Intent(url.startsWith("tel:") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, Uri.parse(url)); // never CALL
        } else {
            intent = system.getPackageManager().getLaunchIntentForPackage(pkg);
            if (intent == null) throw new Refusal("not_found", "The app " + pkg + " is not installed or has no launcher screen.");
        }
        ResolveInfo found = system.getPackageManager().resolveActivity(intent, 0);
        if (found == null || found.activityInfo == null) throw new Refusal("not_found", "No app on this phone opens that.");
        ActivityInfo target = found.activityInfo;
        if (own(target.packageName)) {
            if (!knows(target.packageName)) return new JSONObject().put("ok", true).put("update", target.packageName);
            if (speaks(target.packageName)) return new JSONObject().put("ok", true).put("busy", target.packageName);
        }
        // On a virtual device's display Android keeps such an app off in any case, puts its notice there, and the app in use
        // here ended with that (Android 17, 22.12.2026). So it is not even tried.
        if (device != null && refuses(target)) throw new Refusal("unavailable", NOT_HERE);
        List<Task> before = tasks();
        // A browser hands a link on to its one main window. The person's tab came over here with it and ended with this
        // display (Chrome on Android 14 and 16, 22.12.2026). As a page of its own, a Custom Tab, their tabs stay theirs.
        boolean page = url.startsWith("http") && system.getPackageManager().resolveService(new Intent(CUSTOM_TABS).setPackage(target.packageName), 0) != null;
        // Such an app exists once: opening it here would take it off the person's screen while they use it.
        boolean single = !page && once(target);
        boolean here = false;
        for (Task task : before) {
            if (!task.pkg.equals(target.packageName)) continue;
            if (task.display == id) here = true;
            else if (single && task.visible) return new JSONObject().put("ok", true).put("busy", target.packageName);
        }
        List<String> command = new ArrayList<>(Arrays.asList("/system/bin/cmd", "activity", "start-activity", "--display", String.valueOf(id)));
        // An app that may exist twice gets its own copy here, so the one behind the person's screen stays where it is; the
        // copy stays out of their list of recent apps.
        int flags = Intent.FLAG_ACTIVITY_NEW_TASK
                | (here && !page || single ? 0 : Intent.FLAG_ACTIVITY_MULTIPLE_TASK | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        Task first = top(before, id);
        Task front = front(before);
        command.addAll(Arrays.asList("-f", String.valueOf(flags), "-a", intent.getAction()));
        if (url.isEmpty()) command.addAll(Arrays.asList("-c", Intent.CATEGORY_LAUNCHER, "-n", intent.getComponent().flattenToString()));
        else command.addAll(Arrays.asList("-d", url));
        if (page) command.addAll(Arrays.asList("--esn", "android.support.customtabs.extra.SESSION"));
        String said = command(command);
        if (said.contains("Error") || said.contains("Exception")) {
            // 102: Android 17 dropped the start (ActivityManager.START_ABORTED). Any other error keeps its own words.
            throw new Refusal("unavailable", said.contains("error code 102") && refuses(target) ? NOT_HERE : "The app was not opened: " + said.replaceAll("\\s+", " ").trim());
        }
        Task last = null;
        for (int i = 0, unfocused = 0; i < 40; i++) {
            List<Task> now = tasks();
            Task top = top(now, id);
            // Locked, nobody sees an app come to the front of the person's screen, or it lights up over the lock screen.
            Task strayed = locked() ? strayed(before, front, now, target.packageName) : null;
            if (strayed != null) {
                boolean gone = putBack(before, front, strayed);
                throw new Refusal("locked", "This app put itself on the person's own screen. The phone is locked, so it "
                        + (gone ? "was taken away from there again" : "should have been taken away from there again, but it is still in front")
                        + "; it can be opened once the phone is unlocked.");
            }
            // What the app opens next may refuse this display too; Android then puts a notice of its own here. One that stood
            // here before says nothing about this app.
            if (top != null && top.activity.endsWith(".BlockedAppStreamingActivity") && (first == null || top.id != first.id)) {
                key(KeyEvent.KEYCODE_BACK);
                throw new Refusal("unavailable", NOT_HERE);
            }
            // Whatever the app does inside: a window the person was looking at goes back to where it stood, in front of them.
            for (Task task : now) {
                if (task.display != id || !seenElsewhere(before, task.id)) continue;
                command(Arrays.asList("/system/bin/cmd", "activity", "display", "move-stack", String.valueOf(task.id), String.valueOf(Display.DEFAULT_DISPLAY)));
                return new JSONObject().put("ok", true).put("busy", target.packageName);
            }
            // A link may first bring Android's own choice of apps, and an app without an account its sign-in page: both are
            // another package. For an app that counts only after a second, so the app itself has the time to come
            // (Calendar went on to Google's sign-in and was reported as not opened, 22.12.2026).
            boolean other = top != null && (first == null || top.id != first.id || !top.activity.equals(first.activity));
            boolean came = top != null && (top.pkg.equals(target.packageName) || other && (!url.isEmpty() || i >= 10));
            // Seen twice: a first activity may only hand over to the next, in a window elsewhere. And with the focus, for which
            // it gets two more seconds: until then a key would still go to the app before it.
            if (came && last != null && last.id == top.id && last.activity.equals(top.activity) && (focused(top) || ++unfocused > 8)) {
                return new JSONObject().put("ok", true).put("opened", top.pkg).put("activity", top.activity);
            }
            last = came ? top : null;
            if (!came) for (Task task : now) {
                if (task.display == id || !task.visible || !task.pkg.equals(target.packageName) || seenElsewhere(before, task.id)) continue;
                return new JSONObject().put("ok", true).put("elsewhere", task.pkg);
            }
            SystemClock.sleep(came ? 250 : 100);
        }
        if (last != null) return new JSONObject().put("ok", true).put("opened", last.pkg).put("activity", last.activity); // it keeps changing
        for (Task task : tasks()) { // it went on inside the window the person has open
            if (task.display != id && task.visible && task.pkg.equals(target.packageName)) return new JSONObject().put("ok", true).put("busy", task.pkg);
        }
        if (refuses(target)) throw new Refusal("unavailable", NOT_HERE);
        return new JSONObject().put("ok", true).put("nothing", target.packageName);
    }
    private static final String NOT_HERE = "This app does not let itself be used on a second screen. phone.open with screen \"main\" opens it in front of the person.";
    private static final String CUSTOM_TABS = "android.support.customtabs.action.CustomTabsService";

    /** An app may keep itself off the screens of other devices (android:canDisplayOnRemoteDevices, since Android 13). Android 14
     *  still opens it on a plain second screen; 16 and later drop the start ("Abort to launch ... on display area"), 16 without
     *  a word to the caller (emulator, 22.12.2026). So on a plain one it is asked only once the app did not come. */
    private boolean refuses(ActivityInfo activity) {
        return (Build.VERSION.SDK_INT >= 36 || device != null) && (activity.flags & 0x10000) == 0; // ActivityInfo.FLAG_CAN_DISPLAY_ON_REMOTE_DEVICES
    }

    private static boolean once(ActivityInfo activity) {
        return activity.launchMode == ActivityInfo.LAUNCH_SINGLE_TASK || activity.launchMode == ActivityInfo.LAUNCH_SINGLE_INSTANCE;
    }

    /** Asked of the window service itself. The first KeyguardManager in a process fails on Android 17: it reads the animation
     *  speed from memory that only an app's process is given ("ApplicationSharedMemory not initialized", 22.12.2026). */
    private static boolean locked() throws Exception {
        Object binder = Class.forName("android.os.ServiceManager").getMethod("getService", String.class).invoke(null, "window");
        Object windows = Class.forName("android.view.IWindowManager$Stub").getMethod("asInterface", IBinder.class).invoke(null, binder);
        return (boolean) Class.forName("android.view.IWindowManager").getMethod("isKeyguardLocked").invoke(windows);
    }

    /** What stands in front on the person's screen, also behind its lock (nothing there counts as visible then). */
    private static Task front(List<Task> all) {
        for (Task task : all) if (task.display == Display.DEFAULT_DISPLAY) return task;
        return null;
    }

    /** The window of `pkg` that this open put in front on the person's screen: a new one, or one of theirs that lay behind
     *  `front`. Other apps are left alone: a call may come in meanwhile. */
    private static Task strayed(List<Task> before, Task front, List<Task> now, String pkg) {
        Task first = front(now);
        if (first == null || !first.pkg.equals(pkg) || front != null && first.id == front.id) return null;
        if (!known(before, first.id)) return first;
        for (Task task : now) if (front != null && task.id == front.id && task.display == Display.DEFAULT_DISPLAY) return first;
        return null; // what stood in front came over here, and this one only lay behind it
    }

    /** A new window goes, one the person had keeps its place behind what they left in front. Says whether that held. It stops
     *  after five seconds, and as soon as the person unlocks: from then on they decide what stands in front of them. */
    private boolean putBack(List<Task> before, Task front, Task strayed) throws Exception {
        ActivityManager manager = service(Context.ACTIVITY_SERVICE);
        for (long end = SystemClock.uptimeMillis() + 5_000; strayed != null && SystemClock.uptimeMillis() < end && locked(); ) {
            if (known(before, strayed.id)) manager.moveTaskToFront(front.id, 0);
            else command(Arrays.asList("/system/bin/cmd", "activity", "stack", "remove", String.valueOf(strayed.id)));
            SystemClock.sleep(200);
            strayed = strayed(before, front, tasks(), strayed.pkg);
        }
        return strayed == null;
    }

    private static boolean known(List<Task> before, int task) {
        for (Task old : before) if (old.id == task) return true;
        return false;
    }

    private boolean seenElsewhere(List<Task> before, int task) {
        for (Task old : before) if (old.id == task && old.visible && old.display != id) return true;
        return false;
    }

    private static final class Task { int id; int display; boolean visible; boolean small; String pkg = ""; String activity = ""; }

    /** The tasks in front-to-back order (the shell sees all of them). */
    @SuppressWarnings("deprecation")
    private List<Task> tasks() throws Exception {
        List<Task> all = new ArrayList<>();
        ActivityManager manager = system.getSystemService(ActivityManager.class);
        for (ActivityManager.RunningTaskInfo info : manager.getRunningTasks(200)) {
            Task task = new Task();
            task.id = info.taskId;
            task.display = (int) field(info, "displayId");
            task.visible = (boolean) field(info, "isVisible");
            task.small = small(info);
            ComponentName top = info.topActivity != null ? info.topActivity : info.baseActivity;
            if (top != null) { task.pkg = top.getPackageName(); task.activity = top.getClassName(); }
            all.add(task);
        }
        return all;
    }

    /** Picture in picture: a video goes on in a small window above what is opened next. An Android that does not say so counts none. */
    private static boolean small(ActivityManager.RunningTaskInfo info) {
        try {
            return (int) info.getClass().getMethod("getWindowingMode").invoke(info) == 2; // WindowConfiguration.WINDOWING_MODE_PINNED
        } catch (ReflectiveOperationException unknown) { return false; }
    }

    /** What fills this screen. A small window above it does not: with YouTube's there, the home screen below was reported as not
     *  opened (Android 16, 24.12.2026). */
    private static Task top(List<Task> all, int display) {
        for (Task task : all) if (task.display == display && task.visible && !task.small) return task;
        return null;
    }

    private JSONObject state() throws Exception {
        Task here = top(tasks(), id);
        JSONObject answer = new JSONObject().put("ok", true);
        if (here != null) answer.put("package", here.pkg).put("activity", here.activity);
        return answer;
    }

    // ------------------------------------------------------------------ reading

    private JSONObject shot(JSONObject request) throws Exception {
        for (int i = 0; i < 20 && frame == null; i++) SystemClock.sleep(50);
        Bitmap picture;
        synchronized (this) {
            if (frame == null) return new JSONObject().put("ok", true).put("blank", true);
            Image.Plane plane = frame.getPlanes()[0];
            int stride = plane.getRowStride() / plane.getPixelStride();
            Bitmap whole = Bitmap.createBitmap(stride, frame.getHeight(), Bitmap.Config.ARGB_8888);
            plane.getBuffer().rewind();
            whole.copyPixelsFromBuffer(plane.getBuffer());
            picture = Bitmap.createBitmap(whole, 0, 0, frame.getWidth(), frame.getHeight());
        }
        boolean blank = true;
        for (int x = 0; blank && x < 40; x++) for (int y = 0; blank && y < 80; y++) {
            blank = (picture.getPixel(x * picture.getWidth() / 40, y * picture.getHeight() / 80) & 0xffffff) == 0;
        }
        if (blank && guarded()) return new JSONObject().put("ok", true).put("protected", true);
        int edge = Math.max(picture.getWidth(), picture.getHeight());
        double scale = Math.min(1, request.optInt("edge", edge) / (double) edge);
        Bitmap small = scale == 1 ? picture : Bitmap.createScaledBitmap(picture, (int) Math.round(picture.getWidth() * scale), (int) Math.round(picture.getHeight() * scale), true);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        small.compress(Bitmap.CompressFormat.JPEG, 85, bytes);
        return new JSONObject().put("ok", true).put("blank", blank).put("width", small.getWidth()).put("height", small.getHeight())
                .put("scale", scale).put("jpeg", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
    }

    /**
     * Whether a window here is protected (FLAG_SECURE). Android draws it black on a screen without the secure mark and drops
     * every touch and key for it (SurfaceFlinger, LayerSnapshotBuilder::updateInput, DROP_INPUT). Asked only when a black
     * picture or a refused key points to it.
     */
    private boolean guarded() throws Exception {
        for (String window : command(Arrays.asList("/system/bin/dumpsys", "window", "windows")).split("\n +Window #")) {
            if (window.contains("mDisplayId=" + id + " ") && window.contains("isVisible=true") && SECURE.matcher(window).find()) return true;
        }
        return false;
    }
    private static final Pattern SECURE = Pattern.compile("\\bfl=[^\\n]*\\bSECURE\\b");

    /**
     * The same for a key that may only have come too early: the protected window has the focus here and is of the app on top.
     * While one app gives way to the next, a protected window of the one before still counts as visible (Settings, just
     * opened, was called protected on Android 14 and 17, 22.12.2026). A window is known by the head of its section only: the
     * last section also holds what the service prints after its list, and that names the window in focus again as the
     * keyboard's (an earlier protected app stood last there, Android 14 and 16, 22.12.2026). Once no further try follows, a
     * protected window of `whoever` counts: a dialog may be of another app than the one below it.
     */
    private boolean guardedInFocus(boolean whoever) throws Exception {
        Task here = top(tasks(), id);
        Matcher focus = focus();
        if (focus == null || !whoever && (here == null || !focus.group(2).equals(here.pkg))) return false;
        for (String window : command(Arrays.asList("/system/bin/dumpsys", "window", "windows")).split("\n +Window #")) {
            if (window.matches("(?s)\\d+ Window\\{" + focus.group(1) + " .*") && SECURE.matcher(window).find()) return true;
        }
        return false;
    }

    private boolean focused(Task task) throws Exception {
        Matcher focus = focus();
        return focus != null && focus.group(2).equals(task.pkg);
    }

    /** The window in focus on this display, (1) its name and (2) its app, or null while none has it. */
    private Matcher focus() throws Exception {
        for (String screen : command(Arrays.asList("/system/bin/dumpsys", "window", "displays")).split("\n *Display: mDisplayId=")) {
            Matcher focus = FOCUS.matcher(screen);
            if (screen.matches("(?s)" + id + "\\b.*") && focus.find()) return focus;
        }
        return null;
    }
    private static final Pattern FOCUS = Pattern.compile("(?m)^ *mCurrentFocus=Window\\{(\\w+) \\w+ ([\\w.]+)");

    private static Refusal guardedApp() {
        return new Refusal("protected", "This app is protected: on the second screen Android shows it black and lets no touch or key into it.");
    }

    private synchronized boolean blackAt(float x, float y) {
        if (frame == null || x < 0 || y < 0 || x >= frame.getWidth() || y >= frame.getHeight()) return false;
        Image.Plane plane = frame.getPlanes()[0];
        int at = (int) y * plane.getRowStride() + (int) x * plane.getPixelStride();
        return plane.getBuffer().get(at) == 0 && plane.getBuffer().get(at + 1) == 0 && plane.getBuffer().get(at + 2) == 0;
    }

    private interface WithWindows<T> { T use(UiAutomation automation, List<AccessibilityWindowInfo> windows) throws Exception; }

    /**
     * The windows of this display only: what stands on the person's screen is not read. Connected for this one look, because
     * Android has one such seat (phone.ui_tree of the person's screen takes it too), and without silencing the person's own
     * accessibility services.
     */
    private <T> T windows(WithWindows<T> use) throws Exception {
        Class<?> connectionType = Class.forName("android.app.IUiAutomationConnection");
        Object connection = Class.forName("android.app.UiAutomationConnection").getConstructor().newInstance();
        UiAutomation automation = UiAutomation.class.getConstructor(Looper.class, connectionType).newInstance(worker.getLooper(), connection);
        UiAutomation.class.getMethod("connect", int.class).invoke(automation, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        try {
            AccessibilityServiceInfo info = automation.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
            automation.setServiceInfo(info);
            List<AccessibilityWindowInfo> mine = null;
            for (int i = 0; i < 30; i++) {
                SparseArray<List<AccessibilityWindowInfo>> all = automation.getWindowsOnAllDisplays();
                mine = all.get(id);
                if (mine != null && !mine.isEmpty() && mine.get(0).getRoot() != null) break;
                SystemClock.sleep(100);
            }
            return use.use(automation, mine == null ? new ArrayList<>() : mine);
        } finally {
            UiAutomation.class.getMethod("disconnect").invoke(automation);
        }
    }

    private JSONObject tree() throws Exception {
        return windows((automation, windows) -> {
            StringBuilder xml = new StringBuilder();
            int[] count = {0};
            // Right after typing a window may name its bare frame for a moment (Android 17), or all but one of its fields
            // (Android 14, both 22.12.2026). So it is read until two looks in a row find the same number of nodes. Each look
            // asks for the windows anew: one that was replaced meanwhile answers nothing, however often it is asked.
            for (int i = 0, before = -1; i < (count[0] == 0 ? 20 : 7) && (count[0] <= windows.size() || count[0] != before); i++) {
                if (i > 0) {
                    SystemClock.sleep(100);
                    automation.clearCache();
                    windows = automation.getWindowsOnAllDisplays().get(id);
                    if (windows == null) windows = new ArrayList<>();
                }
                before = count[0];
                count[0] = 0;
                xml.setLength(0);
                xml.append("<hierarchy>");
                for (AccessibilityWindowInfo window : windows) write(xml, window.getRoot(), count, 0, width, height, false);
            }
            return new JSONObject().put("ok", true).put("windows", windows.size()).put("xml", xml.append("</hierarchy>").toString());
        });
    }

    /**
     * The attributes of uiautomator's dump, so that uiautomator.ts reads both. `through`: a node that counts as not visible is
     * left out alone, not with what lies in it – Android 17's prompt holds its visible pattern field in such a one.
     */
    static void write(StringBuilder xml, AccessibilityNodeInfo node, int[] count, int depth, int width, int height, boolean through) {
        if (node == null || !(through || node.isVisibleToUser()) || count[0]++ > 4_000 || depth > 100) return;
        if (!node.isVisibleToUser()) {
            for (int i = 0; i < node.getChildCount(); i++) write(xml, node.getChild(i), count, depth + 1, width, height, true);
            return;
        }
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        if (!bounds.intersect(0, 0, width, height)) return;
        xml.append("<node");
        attribute(xml, "text", node.getText());
        attribute(xml, "resource-id", node.getViewIdResourceName());
        attribute(xml, "class", node.getClassName());
        attribute(xml, "package", node.getPackageName());
        attribute(xml, "content-desc", node.getContentDescription());
        attribute(xml, "hint", node.getHintText());
        flag(xml, "checkable", node.isCheckable());
        flag(xml, "checked", node.isChecked());
        flag(xml, "clickable", node.isClickable());
        flag(xml, "enabled", node.isEnabled());
        flag(xml, "focused", node.isFocused());
        flag(xml, "scrollable", node.isScrollable());
        flag(xml, "long-clickable", node.isLongClickable());
        flag(xml, "password", node.isPassword());
        flag(xml, "selected", node.isSelected());
        attribute(xml, "bounds", "[" + bounds.left + "," + bounds.top + "][" + bounds.right + "," + bounds.bottom + "]");
        xml.append('>');
        for (int i = 0; i < node.getChildCount(); i++) write(xml, node.getChild(i), count, depth + 1, width, height, through);
        xml.append("</node>");
    }

    private static void flag(StringBuilder xml, String name, boolean value) { xml.append(' ').append(name).append(value ? "=\"true\"" : "=\"false\""); }

    private static void attribute(StringBuilder xml, String name, CharSequence value) {
        xml.append(' ').append(name).append("=\"");
        for (int i = 0; value != null && i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '&') xml.append("&amp;");
            else if (c == '<') xml.append("&lt;");
            else if (c == '>') xml.append("&gt;");
            else if (c == '"') xml.append("&quot;");
            else if (c == '\n') xml.append("&#10;");
            else if (c >= ' ' && c != 0xfffe && c != 0xffff) xml.append(c);
        }
        xml.append('"');
    }

    // ------------------------------------------------------------------ acting

    private void send(InputEvent event) throws Exception { send(event, 1); }

    private void send(InputEvent event, int tries) throws Exception {
        InputEvent.class.getMethod("setDisplayId", int.class).invoke(event, id); // without it an event goes to the person's screen
        InputManager input = system.getSystemService(InputManager.class);
        for (int i = 1; ; i++) {
            long at = SystemClock.uptimeMillis();
            if ((boolean) InputManager.class.getMethod("injectInputEvent", InputEvent.class, int.class).invoke(input, event, 2 /* wait for finish */)) return;
            boolean dropped = SystemClock.uptimeMillis() - at < 1_000; // at Android's own time limit it may have arrived: never twice
            boolean last = !dropped || i >= tries;
            // A key goes to the window in focus alone, so no other one says why it was refused.
            if (event instanceof KeyEvent ? guardedInFocus(last) : guarded()) throw guardedApp();
            if (last) throw new Refusal("unavailable", "Android did not take the input on the second screen.");
            SystemClock.sleep(100);
        }
    }

    /**
     * A key goes to the app in focus, and one that has just opened gets the focus a moment later. Until then Android drops the
     * key at once (Settings, Android 17, 22.12.2026), so the first event of a key step is offered for about two seconds.
     */
    private static final int KEY_TRIES = 10;

    private void touch(long down, int action, float x, float y) throws Exception {
        MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, action == MotionEvent.ACTION_UP ? 0 : 1, 1, 0, 1, 1, 0, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try { send(event); } finally { event.recycle(); }
    }

    private JSONObject tap(float x, float y) throws Exception {
        if (blackAt(x, y) && guarded()) throw guardedApp(); // Android would report such a touch as taken
        long down = SystemClock.uptimeMillis();
        touch(down, MotionEvent.ACTION_DOWN, x, y);
        SystemClock.sleep(50);
        touch(down, MotionEvent.ACTION_UP, x, y);
        return new JSONObject().put("ok", true);
    }

    private JSONObject swipe(JSONArray points, int ms) throws Exception {
        int legs = points.length() - 1;
        long down = SystemClock.uptimeMillis();
        float x = (float) points.getJSONArray(0).getDouble(0);
        float y = (float) points.getJSONArray(0).getDouble(1);
        touch(down, MotionEvent.ACTION_DOWN, x, y);
        for (long now = SystemClock.uptimeMillis(); now < down + ms; now = SystemClock.uptimeMillis()) {
            double at = Math.min(0.9999, (now - down) / (double) ms) * legs;
            int leg = (int) at;
            JSONArray from = points.getJSONArray(leg);
            JSONArray to = points.getJSONArray(leg + 1);
            x = (float) (from.getDouble(0) + (to.getDouble(0) - from.getDouble(0)) * (at - leg));
            y = (float) (from.getDouble(1) + (to.getDouble(1) - from.getDouble(1)) * (at - leg));
            touch(down, MotionEvent.ACTION_MOVE, x, y);
            SystemClock.sleep(8);
        }
        x = (float) points.getJSONArray(legs).getDouble(0);
        y = (float) points.getJSONArray(legs).getDouble(1);
        touch(down, MotionEvent.ACTION_MOVE, x, y);
        touch(down, MotionEvent.ACTION_UP, x, y);
        return new JSONObject().put("ok", true);
    }

    /**
     * Android can take the press and drop the release, when the focus moves on between the two (Android 14, 22.12.2026). The
     * window that had the press then gets it cancelled. BACK acts on its release only, so it is offered whole again; other
     * keys act on the press and are done.
     */
    private void press(int code) throws Exception {
        for (int i = 1; ; i++) {
            long now = SystemClock.uptimeMillis();
            send(key(now, KeyEvent.ACTION_DOWN, code), KEY_TRIES);
            try {
                send(key(now, KeyEvent.ACTION_UP, code));
                return;
            } catch (Refusal moved) {
                if (code != KeyEvent.KEYCODE_BACK) return;
                if (i == 3) throw moved;
            }
        }
    }

    private static KeyEvent key(long down, int action, int code) {
        return new KeyEvent(down, SystemClock.uptimeMillis(), action, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD);
    }

    private JSONObject key(int code) throws Exception {
        press(code);
        return new JSONObject().put("ok", true);
    }

    /**
     * As from a hardware keyboard: this display never gets the on-screen keyboard, which stays with the person. Letters that
     * such a keyboard lacks (ä, €, emoji) are put into the focused field; the person's clipboard is never used for it.
     */
    private JSONObject type(String text) throws Exception {
        KeyCharacterMap keys = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD);
        KeyEvent[] events = text.matches("[\\x20-\\x7e\\n]*") ? keys.getEvents(text.toCharArray()) : null;
        if (events != null) {
            // They all carry the time they were made at, and Android drops an input event older than ten seconds: a long text
            // on a busy phone lost its end (Android 16, 23.12.2026). So each gets the time it is sent at.
            for (int i = 0; i < events.length; i++) send(KeyEvent.changeTimeRepeat(events[i], SystemClock.uptimeMillis(), 0), i == 0 ? KEY_TRIES : 1);
            return new JSONObject().put("ok", true);
        }
        return windows((automation, windows) -> {
            AccessibilityNodeInfo field = null;
            for (AccessibilityWindowInfo window : windows) {
                AccessibilityNodeInfo root = window.getRoot();
                if (field == null && root != null) field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
            }
            if (field == null || !field.isEditable()) throw new Refusal("conflict", "No text field on the second screen has the cursor. Tap one first.");
            if (field.isPassword()) throw new Refusal("bad_request", "A password field takes plain ASCII here.");
            String old = field.isShowingHintText() || field.getText() == null ? "" : field.getText().toString();
            int from = field.getTextSelectionStart();
            int to = field.getTextSelectionEnd();
            if (from < 0 || to < 0 || from > old.length() || to > old.length()) from = to = old.length();
            String next = old.substring(0, Math.min(from, to)) + text + old.substring(Math.max(from, to));
            Bundle value = new Bundle();
            value.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next);
            if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, value)) throw new Refusal("unavailable", "This field takes no text that a plain keyboard lacks.");
            Bundle cursor = new Bundle();
            int at = Math.min(from, to) + text.length();
            cursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, at);
            cursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, at);
            field.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, cursor);
            return new JSONObject().put("ok", true);
        });
    }

    // ------------------------------------------------------------------ helpers

    private static final class Refusal extends Exception {
        final String code;
        /** What was tried and what came of it, for the log. */
        final JSONObject facts;
        Refusal(String code, String message) { this(code, message, null); }
        Refusal(String code, String message, JSONObject facts) { super(message); this.code = code; this.facts = facts; }
    }

    /** A system service that names the shell as its caller: made by the system context, it would say "android". Null when this
     *  phone has none of that name. */
    @SuppressWarnings("unchecked")
    private <T> T service(String name) throws Exception {
        Object service = system.getSystemService(name);
        for (Class<?> type = service == null ? null : service.getClass(); type != null; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if (!field.getName().equals("mContext")) continue;
                field.setAccessible(true);
                field.set(service, shell);
            }
        }
        return (T) service;
    }

    private static Object field(Object of, String name) throws Exception {
        for (Class<?> type = of.getClass(); type != null; type = type.getSuperclass()) {
            try {
                Field field = type.getDeclaredField(name);
                field.setAccessible(true);
                return field.get(of);
            } catch (NoSuchFieldException next) { /* in a parent class */ }
        }
        throw new NoSuchFieldException(name);
    }

    static String command(List<String> command) throws Exception {
        Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
        process.getOutputStream().close();
        ByteArrayOutputStream said = new ByteArrayOutputStream();
        try (InputStream in = process.getInputStream()) {
            byte[] buffer = new byte[4096];
            for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) said.write(buffer, 0, n);
        }
        process.waitFor();
        return said.toString("UTF-8");
    }

    static String message(Throwable error) {
        Throwable cause = error;
        while (cause instanceof java.lang.reflect.InvocationTargetException && cause.getCause() != null) cause = cause.getCause();
        return cause.getClass().getSimpleName() + (cause.getMessage() == null ? "" : ": " + cause.getMessage());
    }
}
