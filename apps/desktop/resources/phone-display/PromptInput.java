// A stored input recording in Android's own prompt for the phone's unlock (2.1.74, 22.12.2026). Since Android 17 that prompt
// keeps its pattern field from the Autark app's accessibility service and takes no touch from it; the shell user sees the
// field and its touches count. So for this one screen the step goes over the phone's ADB link:
//   CLASSPATH=/data/local/tmp/autark-display-<hash>.jar exec app_process / com.teydra.autark.display.PromptInput
// Started by src/runtime/phone/prompt-over-adb.ts for one entry; it opens no display and starts no app.
//
// Owns: a look at the system's own window on top of the person's screen, and one entry into it, touches or keys.
// Never: the person's points or keys anywhere but in this process's memory. They come over stdin; no answer, no error and no
// log line names one, so an error is a fixed word plus, at most, the name of an exception's class (its message may quote them).
//
// One JSON request per line on stdin, one JSON answer per line on stdout. When stdin ends (the entry is over, the person or
// the agent stopped it, the cable is out) a stroke under way is cancelled, which Android does not count as a try, and the
// process ends. Every event names the prompt's owner: Android delivers it to a window of that owner or to nobody.
//
// Build: build.ps1 beside this file.

package com.teydra.autark.display;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.input.InputManager;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

public final class PromptInput {
    /** A PC that went to sleep ends no stdin: without a request for this long the process ends by itself. */
    private static final long UNUSED_S = 60;
    private static final String END = "";
    /** A window still being drawn names no tree for a moment. */
    private static final long LOOK_MS = 1_500;
    private static final int WAIT_FOR_FINISH = 2;

    private final Context system;
    private final PrintStream out;
    private final HandlerThread worker = new HandlerThread("autark-prompt");
    private final LinkedBlockingQueue<String> lines = new LinkedBlockingQueue<>();
    private volatile boolean ended;
    private Object injector;
    private Method inject;

    public static void main(String[] args) {
        PrintStream answers = System.out;
        System.setOut(System.err); // whatever a system class prints stays out of the answers
        try {
            Looper.prepareMainLooper();
            Class<?> activityThread = Class.forName("android.app.ActivityThread");
            Object thread = activityThread.getMethod("systemMain").invoke(null);
            PromptInput self = new PromptInput((Context) activityThread.getMethod("getSystemContext").invoke(thread), answers);
            new Thread(self::read, "autark-stdin").start();
            new Thread(self::serve, "autark-requests").start();
            Looper.loop();
        } catch (Throwable error) {
            answers.println("{\"error\":\"start\",\"what\":\"" + error.getClass().getSimpleName() + "\"}");
            answers.flush();
            System.exit(1);
        }
    }

    private PromptInput(Context system, PrintStream out) {
        this.system = new PhoneDisplay.ShellContext(system);
        this.out = out;
        worker.start();
    }

    private void read() {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            for (String line = in.readLine(); line != null; line = in.readLine()) if (!line.trim().isEmpty()) lines.add(line);
        } catch (Throwable gone) {
            // the same as its end
        }
        ended = true;
        lines.add(END);
    }

    private void serve() {
        try {
            for (String line = lines.poll(UNUSED_S, TimeUnit.SECONDS); line != null && !line.equals(END); line = lines.poll(UNUSED_S, TimeUnit.SECONDS)) {
                JSONObject answer = new JSONObject();
                Object id = null;
                try {
                    JSONObject request = new JSONObject(line);
                    id = request.opt("id");
                    switch (request.optString("op")) {
                        case "look": look(answer); break;
                        case "draw": draw(request); break;
                        case "keys": keys(request); break;
                        default: throw new Stopped("unknown", false);
                    }
                    answer.put("ok", true);
                } catch (Stopped stopped) {
                    answer = new JSONObject().put("error", stopped.word).put("touched", stopped.touched);
                } catch (Throwable error) {
                    // Only the class: a JSONException quotes what it could not read. Every failure after a touch is a Stopped.
                    answer = new JSONObject().put("error", "failed").put("touched", false).put("what", error.getClass().getSimpleName());
                }
                out.println(answer.put("id", id).toString());
                out.flush();
            }
        } catch (Throwable gone) {
            // nobody listens any more
        }
        System.exit(0);
    }

    /** Why nothing, or not all, went in: one fixed word (prompt-over-adb.ts says it in a sentence) and whether anything was touched. */
    private static final class Stopped extends Exception {
        final String word;
        final boolean touched;
        Stopped(String word, boolean touched) {
            super(word);
            this.word = word;
            this.touched = touched;
        }
    }

    // ------------------------------------------------------------------ looking

    /** The system's own window on top, as text for uiautomator.ts, with the uid that owns it. */
    private static final class Top {
        final String xml;
        final int uid;
        final boolean field;
        Top(String xml, int uid, boolean field) {
            this.xml = xml;
            this.uid = uid;
            this.field = field;
        }
    }

    private int[] size() {
        DisplayMetrics now = new DisplayMetrics();
        system.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(now);
        return new int[] { now.widthPixels, now.heightPixels };
    }

    private void look(JSONObject answer) throws Exception {
        int[] size = size();
        answer.put("width", size[0]).put("height", size[1]);
        Top top = top(size, null);
        if (top != null) answer.put("xml", top.xml);
    }

    /**
     * What stands on top of the person's screen when that is a window of the system: bars, keyboard and Autark's own overlays
     * left out, and null when it is an app of theirs. `field`: whether an element fills exactly that box. Connected for this
     * one look, because Android has one such seat, and without silencing the person's accessibility services.
     */
    private Top top(int[] size, Rect field) throws Exception {
        UiAutomation automation = connected();
        try {
            AccessibilityServiceInfo info = automation.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
            automation.setServiceInfo(info);
            for (long until = SystemClock.uptimeMillis() + LOOK_MS; ; SystemClock.sleep(100)) {
                List<AccessibilityWindowInfo> windows = automation.getWindowsOnAllDisplays().get(Display.DEFAULT_DISPLAY);
                AccessibilityNodeInfo root = windows == null ? null : front(windows, size);
                if (root != null) {
                    int uid = systemUid(String.valueOf(root.getPackageName()));
                    if (uid < 0) return null;
                    StringBuilder xml = new StringBuilder("<hierarchy>");
                    PhoneDisplay.write(xml, root, new int[] { 0 }, 0, size[0], size[1], true);
                    return new Top(xml.append("</hierarchy>").toString(), uid, field != null && fills(root, field, 0));
                }
                if (ended || SystemClock.uptimeMillis() > until) return null;
                automation.clearCache();
            }
        } finally {
            UiAutomation.class.getMethod("disconnect").invoke(automation);
        }
    }

    /** Android's one seat may be taken for a moment (phone.ui_tree over ADB, a second screen's look). */
    private UiAutomation connected() throws Exception {
        Class<?> connectionType = Class.forName("android.app.IUiAutomationConnection");
        for (int i = 0; ; i++) {
            Object connection = Class.forName("android.app.UiAutomationConnection").getConstructor().newInstance();
            UiAutomation automation = UiAutomation.class.getConstructor(Looper.class, connectionType).newInstance(worker.getLooper(), connection);
            try {
                UiAutomation.class.getMethod("connect", int.class).invoke(automation, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
                return automation;
            } catch (InvocationTargetException taken) {
                if (ended || i >= 20) throw new Stopped("seat", false);
                SystemClock.sleep(150);
            }
        }
    }

    /** The first window from the top that takes most of the screen, as Android's prompt does; of the system also a smaller one, for a phone maker's sheet. */
    private AccessibilityNodeInfo front(List<AccessibilityWindowInfo> windows, int[] size) {
        for (AccessibilityWindowInfo window : windows) {
            int type = window.getType();
            if (type != AccessibilityWindowInfo.TYPE_APPLICATION && type != AccessibilityWindowInfo.TYPE_SYSTEM) continue;
            Rect at = new Rect();
            window.getBoundsInScreen(at);
            long area = (long) at.width() * at.height(), screen = (long) size[0] * size[1];
            if (2 * area > screen) return window.getRoot();
            AccessibilityNodeInfo root = 5 * area > screen ? window.getRoot() : null;
            if (root != null && systemUid(String.valueOf(root.getPackageName())) >= 0) return root;
        }
        return null;
    }

    /** The uid of a package that came with the phone, else -1: an app that only looks like the prompt gets nothing. */
    private int systemUid(String pkg) {
        try {
            ApplicationInfo app = system.getPackageManager().getApplicationInfo(pkg, 0);
            return (app.flags & ApplicationInfo.FLAG_SYSTEM) != 0 ? app.uid : -1;
        } catch (Exception unknown) {
            return -1;
        }
    }

    private static boolean fills(AccessibilityNodeInfo node, Rect field, int depth) {
        if (node == null || depth > 100) return false;
        Rect at = new Rect();
        node.getBoundsInScreen(at);
        if (node.isVisibleToUser() && Math.abs(at.left - field.left) <= 2 && Math.abs(at.top - field.top) <= 2 && Math.abs(at.right - field.right) <= 2 && Math.abs(at.bottom - field.bottom) <= 2) return true;
        for (int i = 0; i < node.getChildCount(); i++) if (fills(node.getChild(i), field, depth + 1)) return true;
        return false;
    }

    // ------------------------------------------------------------------ entering

    /** The screen is still what the PC planned for, seen right before the first touch; answers whose window that is. */
    private int still(JSONObject request) throws Exception {
        if (!system.getSystemService(PowerManager.class).isInteractive()) throw new Stopped("dark", false);
        int[] size = size();
        if (Math.abs(size[0] - request.getInt("width")) > 2 || Math.abs(size[1] - request.getInt("height")) > 2) throw new Stopped("turned", false);
        JSONArray box = request.getJSONArray("field");
        Top top = top(size, new Rect(box.getInt(0), box.getInt(1), box.getInt(2), box.getInt(3)));
        if (top == null || !top.field) throw new Stopped("gone", false);
        return top.uid;
    }

    /** Strokes `{t, d, points: [x, y …]}`, one finger after the other, each at an even speed through every one of its points. */
    private void draw(JSONObject request) throws Exception {
        JSONArray strokes = request.getJSONArray("strokes");
        int count = strokes.length();
        float[][] points = new float[count][];
        long[] starts = new long[count], lengths = new long[count];
        for (int i = 0; i < count; i++) {
            JSONObject stroke = strokes.getJSONObject(i);
            JSONArray flat = stroke.getJSONArray("points");
            points[i] = new float[flat.length()];
            for (int k = 0; k < points[i].length; k++) points[i][k] = (float) flat.getDouble(k);
            starts[i] = stroke.getLong("t");
            lengths[i] = stroke.getLong("d");
        }
        int uid = still(request);
        long began = SystemClock.uptimeMillis();
        for (int i = 0; i < count; i++) {
            for (long now = SystemClock.uptimeMillis(); now < began + starts[i] && !ended; now = SystemClock.uptimeMillis()) SystemClock.sleep(Math.min(20, began + starts[i] - now));
            stroke(points[i], lengths[i], uid, i > 0, i == count - 1);
        }
    }

    private void stroke(float[] points, long ms, int uid, boolean touched, boolean last) throws Stopped {
        if (ended) throw new Stopped("ended", touched);
        int legs = points.length / 2 - 1;
        double whole = 0;
        for (int leg = 0; leg < legs; leg++) whole += leg(points, leg);
        long down = SystemClock.uptimeMillis();
        touch(down, MotionEvent.ACTION_DOWN, points[0], points[1], uid, touched);
        try {
            double done = 0, from = down;
            for (int leg = 0; leg < legs; leg++) {
                done += leg(points, leg);
                double until = down + (whole > 0 ? ms * done / whole : ms);
                float x = points[2 * leg], y = points[2 * leg + 1], toX = points[2 * leg + 2], toY = points[2 * leg + 3];
                SystemClock.sleep(8);
                for (long now = SystemClock.uptimeMillis(); now < until; now = SystemClock.uptimeMillis()) {
                    if (ended) throw new Stopped("ended", true);
                    float at = (float) Math.max(0, (now - from) / Math.max(1, until - from));
                    touch(down, MotionEvent.ACTION_MOVE, x + (toX - x) * at, y + (toY - y) * at, uid, true);
                    SystemClock.sleep(8);
                }
                touch(down, MotionEvent.ACTION_MOVE, toX, toY, uid, true);
                from = until;
            }
            for (long now = SystemClock.uptimeMillis(); legs == 0 && now < down + ms && !ended; now = SystemClock.uptimeMillis()) SystemClock.sleep(Math.min(20, down + ms - now));
        } catch (Stopped stopped) {
            try { touch(down, MotionEvent.ACTION_CANCEL, points[0], points[1], uid, true); } catch (Stopped gone) { /* its window is gone */ }
            throw stopped;
        }
        try { touch(down, MotionEvent.ACTION_UP, points[points.length - 2], points[points.length - 1], uid, true); }
        catch (Stopped closed) {
            if (last && legs == 0) return; // the last key was enough: the prompt went before the finger did
            try { touch(down, MotionEvent.ACTION_CANCEL, points[0], points[1], uid, true); } catch (Stopped gone) { /* its window is gone */ }
            throw closed; // a pattern counts only with the finger lifted
        }
    }

    private static double leg(float[] points, int leg) {
        return Math.hypot(points[2 * leg + 2] - points[2 * leg], points[2 * leg + 3] - points[2 * leg + 1]);
    }

    private void touch(long down, int action, float x, float y, int uid, boolean touched) throws Stopped {
        MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, action == MotionEvent.ACTION_UP ? 0 : 1, 1, 0, 1, 1, 0, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try { send(event, uid, touched); } finally { event.recycle(); }
    }

    /**
     * Digits into a PIN field that has the phone's keyboard instead of keys of its own, then Enter. Without Enter they may be
     * enough (a PIN that confirms itself): the prompt is gone then, and Enter reaches nobody.
     */
    private void keys(JSONObject request) throws Exception {
        String digits = request.getString("digits");
        int uid = still(request);
        for (int i = 0; i < digits.length(); i++) {
            if (ended) throw new Stopped("ended", i > 0);
            key(KeyEvent.KEYCODE_0 + digits.charAt(i) - '0', uid, i > 0);
            SystemClock.sleep(60);
        }
        try { key(KeyEvent.KEYCODE_ENTER, uid, true); } catch (Stopped closed) { /* see above */ }
    }

    private void key(int code, int uid, boolean touched) throws Stopped {
        long down = SystemClock.uptimeMillis();
        send(new KeyEvent(down, down, KeyEvent.ACTION_DOWN, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD), uid, touched);
        send(new KeyEvent(down, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD), uid, true);
    }

    /** One event for a window of `uid` alone. `touched`: whether an event before this one arrived. */
    private void send(InputEvent event, int uid, boolean touched) throws Stopped {
        long at = SystemClock.uptimeMillis();
        try {
            if (inject == null) findInjector();
            InputEvent.class.getMethod("setDisplayId", int.class).invoke(event, Display.DEFAULT_DISPLAY);
            if ((boolean) inject.invoke(injector, event, WAIT_FOR_FINISH, uid)) return;
        } catch (InvocationTargetException refused) {
            // Android names the window's owner here when another window lies there: that one got nothing.
            throw new Stopped(refused.getCause() instanceof IllegalArgumentException ? "covered" : "dropped", touched);
        } catch (ReflectiveOperationException missing) {
            throw new Stopped("unsupported", touched);
        }
        // Refused at once it reached nobody; at Android's own time limit it may have arrived.
        throw new Stopped("dropped", touched || SystemClock.uptimeMillis() - at > 1_000);
    }

    private void findInjector() throws ReflectiveOperationException {
        Object from = system.getSystemService(InputManager.class);
        Method found;
        try {
            found = InputManager.class.getMethod("injectInputEvent", InputEvent.class, int.class, int.class);
        } catch (NoSuchMethodException moved) {
            Class<?> global = Class.forName("android.hardware.input.InputManagerGlobal");
            from = global.getMethod("getInstance").invoke(null);
            found = global.getMethod("injectInputEvent", InputEvent.class, int.class, int.class);
        }
        injector = from;
        inject = found;
    }
}
