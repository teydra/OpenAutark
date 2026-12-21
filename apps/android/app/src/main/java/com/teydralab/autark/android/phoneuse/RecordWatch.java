// Owns: what an input recording reads from Android while the person uses the phone (owner 21.12.2026, task 2.1.74: after Start
// nothing on the screen reacted – a full-screen layer took every touch and passed it on only after the finger lifted; "die
// Buttons müssen klickbar bleiben, scrollen muss gehen"). No layer takes a touch now: the app or the lock screen gets each one
// live, and the recording is read from the accessibility events the app sends about it, switched on from Start to the end
// only (events): a tap is the clicked element, replayed at its centre; a lock pattern is its dots, read from the pattern
// view's cells as each one is added (PatternDots) and kept as dots 1-9 with the view's element, never as a finger's trace (his
// pattern's replay went sideways). A scroll, a long press, typing no tap explains (a keyboard, a paste) and a tap in another
// app spoil the take, because a replay only taps and draws in one app – the bar says why (RecordOverlay.notice). What comes
// in a pause is dropped, a pattern drawn across a pause spoils the take (RecordSession.covered). Only the app in front at Start
// (on the lock screen the keyguard's windows) is read, our own windows never. One thread of its own, in arrival order.
// Never: a point, a label, a dot or the dots' count in a log – it names the signal's kind (record dots: from=… why=…) and,
// for a none only, how many events and reads the view gave; an event read before Start or after the end.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.graphics.Rect;
import android.os.Build;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class RecordWatch {
    /** The event types a recording reads, from Start to its end only. */
    static final int TYPES = AccessibilityEvent.TYPE_VIEW_CLICKED | AccessibilityEvent.TYPE_VIEW_LONG_CLICKED
            | AccessibilityEvent.TYPE_VIEW_SCROLLED | AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED
            | AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED | AccessibilityEvent.TYPE_ANNOUNCEMENT;
    /** A tap is replayed as a touch this long (ms). */
    private static final long TAP_MS = 60;
    /** After Save the last events still come in for this long before the take is closed (ms). */
    static final long SAVE_SETTLE_MS = 250;
    private static final long DRAIN_MS = 5_000;

    /** The screen the person set up, read at their Start (not before: they wake the phone and swipe up first). */
    static final class Screen {
        int[] size; int rotation; boolean locked;
        /** The app the PC compares ("keyguard" on the lock screen) and the package whose events are read ("" : any but ours). */
        String app, pkg;
        List<List<Object>> clickables;
    }

    private final AccessibilityService service;
    private final RecordSession session;
    private final Supplier<List<Map<String, Object>>> rows;
    private final BooleanSupplier locked;
    private final Consumer<String> notice;
    private final ScheduledExecutorService thread = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean on;
    private int typesBefore;
    private long timeoutBefore = -1;

    // the take, on the watch's thread only
    private Screen screen;
    private final List<Map<String, Object>> elements = new ArrayList<>();
    private final Map<String, Integer> known = new HashMap<>();
    private long firstInput = -1;
    private final List<Long> clicks = new ArrayList<>(), texts = new ArrayList<>();
    private PatternDots dots = new PatternDots();
    private AccessibilityNodeInfo host;
    private Map<String, Object> hostElement;
    private String hostClass = "", hostId = "";
    private List<List<Object>> endedOn;
    private boolean readQueued;
    private String dotsFrom, late;
    /** After drain: nothing changes the take any more, so the screen, elements and strokes read afterwards belong together. */
    private boolean sealed;

    RecordWatch(AccessibilityService service, RecordSession session, Supplier<List<Map<String, Object>>> rows, BooleanSupplier locked, Consumer<String> notice) {
        this.service = service;
        this.session = session;
        this.rows = rows;
        this.locked = locked;
        this.notice = notice;
    }

    /** Start: a new take on `start`, and the events on. False when Android did not switch them on. Any thread, before session.start. */
    boolean begin(Screen start) {
        events(true);
        run(() -> { reset(); screen = start; });
        return on;
    }

    /** "Try again": the take goes, the events go off until the next Start. Then `after` (on the watch's thread). */
    void redo(Runnable after) {
        run(() -> {
            if (!session.redo()) return;
            reset();
            events(false);
            after.run();
        });
    }

    /** The screen of the take (null before Start or after Try again). */
    Screen screen() { return call(() -> screen, null); }

    List<Map<String, Object>> elements() { return call(() -> new ArrayList<>(elements), new ArrayList<>()); }

    /** How the kept pattern's dots were read ("cells", "announcements"), or null when no pattern was kept. */
    String dotsFrom() { return call(() -> dotsFrom, null); }

    /**
     * After Save: the last events come in, then every attempt still open is closed – one still drawing gives none – and every
     * text change is judged; then the take is sealed. Answers why it cannot be replayed, or null. Any thread but the watch's.
     */
    String drain() throws InterruptedException {
        Thread.sleep(SAVE_SETTLE_MS);
        String why = call(() -> {
            settle(true, true);
            if (screen != null && RecordRule.typedWithoutClick(clicks, texts, Long.MAX_VALUE / 2)) spoil(RecordRule.TYPED);
            if (screen == null) late = RecordRule.UNREAD;
            sealed = true;
            return session.spoiled() != null ? session.spoiled() : late;
        }, RecordRule.UNREAD);
        events(false);
        return why;
    }

    void close() {
        events(false);
        thread.shutdownNow();
    }

    /** An event from the service (main thread): copied, stamped and handed to the watch's thread. */
    void heard(AccessibilityEvent event) {
        if (!on || event == null || (event.getEventType() & TYPES) == 0) return;
        long arrival = System.nanoTime();
        AccessibilityEvent copy = copy(event);
        run(() -> take(copy, arrival));
    }

    @SuppressWarnings("deprecation") // obtain: the one copy before Android 11
    private static AccessibilityEvent copy(AccessibilityEvent event) {
        return Build.VERSION.SDK_INT >= 30 ? new AccessibilityEvent(event) : AccessibilityEvent.obtain(event);
    }

    private void take(AccessibilityEvent event, long arrival) {
        Screen at = screen;
        if (at == null || sealed) return;
        CharSequence pkg = event.getPackageName();
        if (pkg == null || service.getPackageName().contentEquals(pkg)) return;
        boolean ours = at.pkg.isEmpty() || at.pkg.contentEquals(pkg);
        long time = event.getEventTime() * PatternDots.MS;
        switch (event.getEventType()) {
            case AccessibilityEvent.TYPE_VIEW_CLICKED:
                if (ours) tap(event, time);
                else if (!at.locked && session.recordedAt(time)) spoil(RecordRule.OTHER_APP);
                break;
            case AccessibilityEvent.TYPE_VIEW_LONG_CLICKED:
                if (ours && session.recordedAt(time)) spoil(RecordRule.LONG_PRESS);
                break;
            case AccessibilityEvent.TYPE_VIEW_SCROLLED:
                if (ours && !at.locked && firstInput >= 0 && session.recordedAt(time) && !textual(event.getClassName())) spoil(RecordRule.SCROLLED);
                break;
            case AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED:
                if (ours && session.recordedAt(time) && editable(event)) {
                    texts.add(time);
                    later(RecordRule.TYPED_WINDOW_NANOS / PatternDots.MS + 100, () -> {
                        if (RecordRule.typedWithoutClick(clicks, texts, System.nanoTime())) spoil(RecordRule.TYPED);
                    });
                }
                break;
            case AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED:
                if (ours) changed(event, time, arrival);
                break;
            case AccessibilityEvent.TYPE_ANNOUNCEMENT:
                if (ours && (host != null || at.locked)) {
                    int digit = PatternDots.digit(String.valueOf(event.getText()));
                    dots.said(time, arrival, digit, 31L * event.getWindowId() + String.valueOf(event.getClassName()).hashCode());
                    later(PatternDots.SAID_GAP_MS + 20, () -> settle(false, false));
                }
                break;
            default:
        }
    }

    /** A click: the element it names, as a tap at its centre. Pattern attempts made before it are closed first (order). */
    private void tap(AccessibilityEvent event, long time) {
        if (!session.recordedAt(time)) return;
        settle(true, false);
        AccessibilityNodeInfo source = event.getSource();
        if (source == null) { spoil(RecordRule.LOST_TAP); return; }
        List<Map<String, Object>> tapped = ScreenTree.flatten(new UseService.Wrapped(source));
        int[] b = tapped.isEmpty() ? null : RecordRule.bounds(tapped.get(0));
        if (b == null) { spoil(RecordRule.LOST_TAP); return; }
        if (session.startsOver(screen.locked && locked.getAsBoolean(), false, RecordRule.confirmKey(tapped, 0))) {
            over();
            screen.clickables = RecordRule.clickables(rows.get()); // the screen this try is made on
        }
        if (session.size() >= RecordRule.MAX_STROKES) { spoil(RecordRule.TOO_MANY); return; }
        int element = element(RecordRule.element(tapped, 0));
        if (firstInput < 0) firstInput = time;
        List<Object> point = new ArrayList<>();
        point.add((b[0] + b[2]) / 2);
        point.add((b[1] + b[3]) / 2);
        point.add(0);
        point.add(element);
        session.add(Json.map("t", (time - firstInput) / PatternDots.MS, "d", TAP_MS, "p", point));
        clicks.add(time);
    }

    /** A content change: the pattern view's (one per dot, and one each as drawing starts and ends) leads to a read of it. */
    private void changed(AccessibilityEvent event, long time, long arrival) {
        if ((event.getContentChangeTypes() & AccessibilityEvent.CONTENT_CHANGE_TYPE_SUBTREE) == 0) return;
        CharSequence cls = event.getClassName();
        String name = cls == null ? "" : cls.toString();
        if (host == null) {
            if (!"android.view.View".equals(name) && !name.contains("Pattern")) return;
            AccessibilityNodeInfo source = event.getSource();
            if (source == null || !pattern(source, name)) return;
            host = source;
            hostClass = name;
            hostId = source.getViewIdResourceName() == null ? "" : source.getViewIdResourceName();
            List<Map<String, Object>> own = ScreenTree.flatten(new UseService.Wrapped(source));
            if (!own.isEmpty()) hostElement = RecordRule.host(own.get(0));
        } else {
            if (!name.equals(hostClass)) return;
            AccessibilityNodeInfo source = event.getSource();
            if (source == null || !source.equals(host)) return;
        }
        dots.event(time, arrival);
        if (!readQueued) { readQueued = true; run(this::readHost); }
    }

    /** The pattern view, by its id or class (Settings: lockPattern, the keyguard: lockPatternView), on the lock screen also by nine cells in a 3×3 grid. */
    private boolean pattern(AccessibilityNodeInfo source, String name) {
        String id = source.getViewIdResourceName();
        if ((id != null && id.toLowerCase(Locale.ROOT).contains("pattern")) || name.contains("Pattern")) return true;
        if (screen == null || !screen.locked || source.getChildCount() != PatternDots.CELLS) return false;
        Cells found = cells(source);
        return found.boxes.length == PatternDots.CELLS && PatternDots.read(0, 0, found.host, found.boxes, found.clickable).grid != null;
    }

    private static final class Cells { int[] host; int[][] boxes; boolean[] clickable; }

    private static Cells cells(AccessibilityNodeInfo node) {
        Cells out = new Cells();
        Rect r = new Rect();
        node.getBoundsInScreen(r);
        out.host = new int[] { r.left, r.top, r.right, r.bottom };
        List<int[]> boxes = new ArrayList<>();
        List<Boolean> clickable = new ArrayList<>();
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            child.getBoundsInScreen(r);
            boxes.add(new int[] { r.left, r.top, r.right, r.bottom });
            clickable.add(child.isClickable());
        }
        out.boxes = boxes.toArray(new int[0][]);
        out.clickable = new boolean[clickable.size()];
        for (int i = 0; i < out.clickable.length; i++) out.clickable[i] = clickable.get(i);
        return out;
    }

    /** One read of the pattern view: its cells now, timed. An end of drawing is closed once its late events had their time. */
    private void readHost() {
        readQueued = false;
        if (host == null || sealed) return;
        long start = System.nanoTime();
        boolean alive = host.refresh();
        Cells now = alive ? cells(host) : null;
        long end = System.nanoTime();
        boolean was = dots.drawing();
        PatternDots.Read read = now == null ? PatternDots.read(start, end, null, null, null) : PatternDots.read(start, end, now.host, now.boxes, now.clickable);
        dots.read(read);
        if (was && !read.drawing()) {
            endedOn = RecordRule.clickables(rows.get()); // the lock screen still shows: the check of a pattern takes a moment
            if (alive) {
                List<Map<String, Object>> own = ScreenTree.flatten(new UseService.Wrapped(host));
                if (!own.isEmpty()) hostElement = RecordRule.host(own.get(0));
            }
            later(PatternDots.SETTLE_MS + 20, () -> settle(false, false));
        }
    }

    /** The attempts and runs that are over: each a pattern stroke, or a reason the take cannot be replayed. */
    private void settle(boolean all, boolean unfinished) {
        if (screen == null || sealed) return;
        for (PatternDots.Result result : dots.due(System.nanoTime(), all, unfinished)) {
            Log.i("autark", "record dots: from=" + result.from + " why=" + result.why + " cls=" + hostClass + " id=" + hostId
                    + (result.read() ? "" : " events=" + result.events + " reads=" + result.reads + " clean=" + result.clean));
            RecordSession.Cover cover = session.covered(result.first, result.last);
            if (cover == RecordSession.Cover.NONE) continue;
            if (cover == RecordSession.Cover.PART) { spoil(RecordRule.ACROSS_PAUSE); continue; }
            if (session.startsOver(screen.locked, true, false)) {
                over();
                if (endedOn != null) screen.clickables = endedOn;
            }
            if (!result.read() || hostElement == null) { spoil(RecordRule.NO_DOTS); continue; }
            if (session.size() >= RecordRule.MAX_STROKES) { spoil(RecordRule.TOO_MANY); continue; }
            int element = element(hostElement);
            if (firstInput < 0) firstInput = result.first;
            List<Integer> drawn = new ArrayList<>();
            for (int dot : result.dots) drawn.add(dot);
            Map<String, Object> stroke = Json.map("t", (result.first - firstInput) / PatternDots.MS,
                    "d", Math.max(1, (result.last - result.first) / PatternDots.MS), "p", new ArrayList<>(), "dots", drawn, "host", element);
            if (result.grid != null) {
                List<Double> grid = new ArrayList<>();
                for (float share : result.grid) grid.add(Math.round(share * 10_000d) / 10_000d);
                stroke.put("grid", grid);
            }
            session.add(stroke);
            dotsFrom = "announcements".equals(dotsFrom) ? dotsFrom : result.from;
        }
    }

    /** The take started over (a new try on the lock screen): what the last one counted goes, and the bar's notice with it. */
    private void over() {
        elements.clear();
        known.clear();
        firstInput = -1;
        clicks.clear();
        texts.clear();
        dotsFrom = null;
        late = null;
        notice.accept(null);
    }

    private void reset() {
        over();
        screen = null;
        dots = new PatternDots();
        host = null;
        hostElement = null;
        hostClass = "";
        hostId = "";
        endedOn = null;
    }

    /** The take cannot be replayed, for `why`: the bar says so while the recording runs; after Save it ends as a conflict. */
    private void spoil(String why) {
        if (sealed) return;
        if (session.live()) {
            boolean first = session.spoiled() == null;
            session.spoil(why);
            if (first) notice.accept(why);
        } else if (session.phase() == RecordSession.Phase.DONE && late == null) {
            late = why;
        }
    }

    private int element(Map<String, Object> found) {
        String key = String.valueOf(found);
        Integer at = known.get(key);
        if (at == null && elements.size() < RecordRule.MAX_ELEMENTS) { at = elements.size(); elements.add(found); known.put(key, at); }
        return at == null ? -1 : at;
    }

    /** A text field's own scroll is part of typing, not a scroll of the screen. */
    private static boolean textual(CharSequence cls) {
        String name = cls == null ? "" : cls.toString();
        return name.endsWith("EditText") || name.endsWith("TextView");
    }

    /** Text the person types: a field or a PIN's dots (the keyguard's PasswordTextView). */
    private static boolean editable(AccessibilityEvent event) {
        String name = event.getClassName() == null ? "" : event.getClassName().toString();
        if (event.isPassword() || name.contains("EditText") || name.contains("Password")) return true;
        AccessibilityNodeInfo source = event.getSource();
        return source != null && source.isEditable();
    }

    /** The recording's event types on (from Start) or back to what they were, with every event at once while on. */
    private synchronized void events(boolean want) {
        if (on == want) return;
        try {
            AccessibilityServiceInfo info = service.getServiceInfo();
            if (info == null) return;
            if (want) {
                typesBefore = info.eventTypes;
                timeoutBefore = info.notificationTimeout;
                info.eventTypes |= TYPES;
                info.notificationTimeout = RecordRule.clickCountTimeout(true, timeoutBefore);
            } else {
                info.eventTypes = typesBefore;
                info.notificationTimeout = RecordRule.clickCountTimeout(false, timeoutBefore);
            }
            service.setServiceInfo(info);
            on = want;
        } catch (RuntimeException refused) {
            Log.w("autark", "record events not switched: " + refused.getClass().getSimpleName());
        }
    }

    private void run(Runnable step) {
        try { thread.execute(() -> guarded(step)); } catch (RejectedExecutionException closed) { /* the recording ended */ }
    }

    private void later(long ms, Runnable step) {
        try { thread.schedule(() -> guarded(step), ms, TimeUnit.MILLISECONDS); } catch (RejectedExecutionException closed) { /* ended */ }
    }

    private static void guarded(Runnable step) {
        try { step.run(); }
        catch (RuntimeException failed) { Log.w("autark", "record event not read: " + failed.getClass().getSimpleName()); }
    }

    /** `value` read on the watch's thread, behind every event already handed to it; `fallback` when it ended, failed or took too long. */
    private <T> T call(Supplier<T> value, T fallback) {
        AtomicReference<T> out = new AtomicReference<>();
        AtomicBoolean read = new AtomicBoolean();
        CountDownLatch done = new CountDownLatch(1);
        try {
            thread.execute(() -> {
                try { out.set(value.get()); read.set(true); }
                catch (RuntimeException failed) { Log.w("autark", "record not read: " + failed.getClass().getSimpleName()); }
                finally { done.countDown(); }
            });
        } catch (RejectedExecutionException closed) {
            return fallback;
        }
        try { if (!done.await(DRAIN_MS, TimeUnit.MILLISECONDS)) return fallback; }
        catch (InterruptedException stop) { Thread.currentThread().interrupt(); return fallback; }
        return read.get() ? out.get() : fallback;
    }
}
