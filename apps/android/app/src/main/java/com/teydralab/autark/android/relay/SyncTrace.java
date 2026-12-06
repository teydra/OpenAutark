package com.teydralab.autark.android.relay;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Only the debug Activity installs a sink. Untraced calls allocate no tag or timeline state. */
public final class SyncTrace {
    private SyncTrace() {}

    private static volatile Consumer<String> sink;
    private static volatile boolean front, webPaused;
    private static volatile int generation;
    private static final Pattern TAG = Pattern.compile("[0-9a-f]{32}");
    private static final Pattern PAGE = Pattern.compile("phone-sync-pwa ([0-9a-f]{32}) (pwa-(?:receive|socket-closed|handler-start|handler-end|no-handler|reply-post|reply-skip)) pwa-ms=([0-9]{1,12})");
    // Bounded, debug-only. Only admit console lines for calls actually received on the device link.
    private static final Map<String, Long> starts = new LinkedHashMap<>();

    public static void enable(Consumer<String> logger) { sink = logger; }
    public static boolean enabled() { return sink != null; }
    public static void front(boolean value) { front = value; }
    public static void webPaused(boolean value) { webPaused = value; }
    public static void portChanged() {
        int previous = generation++;
        long now = System.nanoTime();
        synchronized (starts) {
            for (Map.Entry<String, Long> entry : starts.entrySet()) {
                // A port change during a waiting call may matter even if its post succeeded.
                if (now - entry.getValue() < 125_000_000_000L && pendingPort.containsKey(entry.getKey()))
                    log(entry.getKey(), "port-generation-change", "port", previous);
            }
        }
    }

    private static final Map<String, Integer> pendingPort = new LinkedHashMap<>();
    public static void portQueued(String tag, int expectedGen) {
        synchronized (starts) { if (starts.containsKey(tag)) pendingPort.put(tag, expectedGen); }
        log(tag, "port-queue", "port", expectedGen);
    }

    public static void portReply(String tag, boolean linked) {
        Integer expected;
        synchronized (starts) { expected = pendingPort.remove(tag); }
        log(tag, linked ? "port-reply" : "port-reply-no-link", "port", expected == null ? -1 : expected);
    }
    public static int generation() { return generation; }

    public static String tag(Map<String, Object> frame) {
        if (!enabled()) return null;
        Object candidate = frame.get("phoneSyncTrace");
        return candidate instanceof String && TAG.matcher((String) candidate).matches() ? (String) candidate : null;
    }

    public static void receive(String tag, String path) {
        if (tag == null) return;
        synchronized (starts) {
            if (starts.size() >= 512) {
                String oldest = starts.keySet().iterator().next();
                starts.remove(oldest);
                pendingPort.remove(oldest);
            }
            starts.put(tag, System.nanoTime());
        }
        log(tag, "android-receive", path, -1, null);
    }

    public static void log(String tag, String stage, String path, int expectedGen) {
        log(tag, stage, path, expectedGen, null);
    }

    private static void log(String tag, String stage, String path, int expectedGen, String pageMs) {
        Consumer<String> logger = sink;
        if (tag == null || logger == null) return;
        if (!TAG.matcher(tag).matches()) return;
        Long start;
        synchronized (starts) { start = starts.get(tag); }
        if (start == null) return;
        try {
            logger.accept("phone-sync-trace " + tag + " " + stage + " ms=" + (System.nanoTime() - start) / 1_000_000L
                + " path=" + path + " front=" + (front ? "fg" : "bg") + " web=" + (webPaused ? "paused" : "resumed")
                + " gen=" + generation + (expectedGen >= 0 ? " expected-gen=" + expectedGen : "")
                + (pageMs == null ? "" : " pwa-ms=" + pageMs));
        } catch (RuntimeException ignored) { /* diagnostics must not affect sync */ }
    }

    public static boolean pageLine(String line) {
        if (!enabled() || line == null || !line.startsWith("phone-sync-pwa ")) return false;
        Matcher event = PAGE.matcher(line);
        if (!event.matches()) return false;
        log(event.group(1), event.group(2), "port", -1, event.group(3));
        return true;
    }
}
