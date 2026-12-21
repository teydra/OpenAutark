// Owns: what an input recording reads from Android while the person uses the phone (owner 21.12.2026, task 2.1.74: after Start
// nothing on the screen reacted – a full-screen layer took every touch and passed it on only after the finger lifted; "die
// Buttons müssen klickbar bleiben, scrollen muss gehen"). No layer takes a touch now: the app or the lock screen gets each one
// live, and the recording is read from the accessibility events the app sends about it, switched on from Start to the end
// only (events): a tap is the clicked element, replayed at its centre; a lock pattern is its dots, read from the pattern
// view's cells as each one is added (PatternDots) and kept as dots 1-9 with the view's element, never as a finger's trace (his
// pattern's replay went sideways). On the lock screen the pattern is drawn on a pad over that view instead (PatternPad, task
// 2.1.74: the S23's view gave no readable dots), which replays it onto the view; the view's own events then only echo it. A scroll, a long press, typing no tap explains (a keyboard, a paste) and a tap in another
// app spoil the take, because a replay only taps and draws in one app – the bar says why (RecordOverlay.notice). What comes
// in a pause is dropped, a pattern drawn across a pause spoils the take (RecordSession.covered). On the lock screen what is
// saved is the last try he made, or nothing (review of PR 894): a try made in a pause clears the take and spoils it (lose), a
// pattern view the keyguard made anew is followed (changed), also one of another class, and a kept pattern must be the try
// that unlocked the phone – the lock screen went within RecordRule.UNLOCK_MS of its end, not later by a fingerprint or the
// face (unlockRefusal). When it went is read by a light look at the keyguard every POLL_MS on a thread of its own, which
// makes no accessibility call, so a busy watch cannot make it late (review 2 of PR 894, F2); a try or a touch after it is
// no part of the unlock (F4). Only the app in front at Start (on the lock screen the keyguard's windows) is read, our own
// windows never. One thread of its own, in arrival order.
// Never: a point, a label, a dot or the dots' count in a log – it names the signal's kind and a coarse reason (record dots:
// from=… why=…, PatternDots.logged); an event read before Start or after the end.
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
    /** How often the keyguard is looked at while a take that began on the lock screen runs (ms), and for at most how long. */
    private static final long POLL_MS = 50, POLL_LOOKS = (StepDeadline.RECORD_MS + 10_000) / POLL_MS;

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
    /** The keyguard poll's own thread: one binder call per look, never an accessibility call (review 2 of PR 894, F2). */
    private final ScheduledExecutorService unlockThread = Executors.newSingleThreadScheduledExecutor();
    /** When the lock screen was first seen gone (System.nanoTime: the events' clock, read after the look), or -1. */
    private volatile long unlockedAt = -1;
    /** The poll's round: a look of an older one stops (guarded by this). */
    private int pollRound;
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
    /** The end (uptime ns) of the take's pattern try on the lock screen, or -1. */
    private long triedEnd = -1;
    /**
     * The pad a pattern is drawn on over the lock screen's pattern view (PatternPad), or null. While it is up (padOn), its try
     * replays (padReplay) and for PAD_QUIET_MS after, the view's own events are the replay's: read neither as a second
     * stroke nor as a try without dots.
     */
    private volatile PatternPad pad;
    private boolean padOn, padReplay;
    private long padQuiet = -1;
    private int padRound;
    private List<List<Object>> liftedOn;
    /** Pad tries that went to the keyguard in this recording, the last one's end (ns), and whether the pad is off for good (F4). */
    private int padTries;
    private long padLast = -1;
    private boolean padOff;
    private volatile Consumer<String> tell = line -> {};
    /** How often the pad follows the view's bounds (ms), how long it waits when no pattern view shows, and the replay's echo (ms). */
    private static final long PAD_MS = 150, PAD_IDLE_MS = 500, PAD_QUIET_MS = 1_000;
    /** At most this many nodes of the lock screen are looked through for its pattern view. */
    private static final int PAD_NODES = 1_500;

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
        run(() -> {
            reset();
            screen = start;
            // Through Pause too: an unlock right after a try and a tap on Pause must still be timed from when it came.
            if (start.locked) startPoll();
            if (start.locked) padLook(padRound);
        });
        return on;
    }

    /** The pad a lock pattern is drawn on (PatternPad); set before begin. */
    void pad(PatternPad shown) { pad = shown; }

    /** The pad's try is over its finger lift: it replays next, on the lock screen as it shows now (main thread). */
    void padLifted() {
        run(() -> {
            padReplay = true;
            liftedOn = RecordRule.clickables(rows.get()); // the screen the try ends on, as readHost keeps it
        });
    }

    /** The pad's try was replayed (main thread): as a pattern stroke of the take, as settle keeps one read from the cells. */
    void padDrawn(List<Integer> drawn, float[] grid, String from, long first, long end, boolean whole) {
        List<Integer> order = new ArrayList<>(drawn);
        run(() -> padTry(order, grid, from, first, end, whole));
    }

    /** Where the watch says a short line in the text window (RecordOverlay.tell); set before begin. */
    void tell(Consumer<String> line) { tell = line; }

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

    /** How the kept pattern's dots were read ("cells", "announcements", "touch": on the pad), or null when no pattern was kept. */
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

    /**
     * After drain, for a take with a pattern that began on the lock screen: why it cannot be kept, or null (review of PR 894,
     * S1, S6) – the pattern must be the try that unlocked the phone (RecordRule.unlockRefusal): the keyguard poll saw the lock
     * screen go at most UNLOCK_MS after the try's end (review 2, F2: by when it went, not by when anyone looked). Waits for
     * the poll until a little after that. Logs only how long the unlock took, in 100 ms. Any thread but the watch's.
     */
    String unlockRefusal(boolean pattern) throws InterruptedException {
        Object[] state = call(() -> new Object[] { screen != null && screen.locked, triedEnd }, null);
        if (state == null) return RecordRule.UNREAD;
        if (!(Boolean) state[0] || !pattern) return null;
        long end = (Long) state[1]; // -1: no try of the lock screen is known
        long until = Math.min(System.nanoTime() + (RecordRule.UNLOCK_MS + 1_000) * PatternDots.MS, end + (RecordRule.UNLOCK_MS + 2 * POLL_MS) * PatternDots.MS);
        while (end >= 0 && unlockedAt < 0 && System.nanoTime() <= until) Thread.sleep(POLL_MS);
        long at = unlockedAt;
        Log.i("autark", "record unlock: after=" + (end < 0 || at < 0 ? "none" : Math.floorDiv((at - end) / PatternDots.MS, 100) * 100 + "ms"));
        return RecordRule.unlockRefusal(true, true, RecordRule.unlockedBy(end, at), locked.getAsBoolean());
    }

    void close() {
        events(false);
        stopPoll();
        unlockThread.shutdownNow();
        thread.shutdownNow();
    }

    /** From now on the keyguard is looked at every POLL_MS until it is seen gone, the poll stops or POLL_LOOKS were made. */
    private synchronized void startPoll() {
        int round = ++pollRound;
        unlockedAt = -1;
        try { unlockThread.execute(() -> look(round, POLL_LOOKS)); } catch (RejectedExecutionException closed) { /* closed */ }
    }

    private synchronized void stopPoll() { pollRound++; }

    /** One look at the keyguard (on the poll's thread): a binder call, no accessibility call; the time is read after it. */
    private void look(int round, long left) {
        synchronized (this) { if (round != pollRound) return; }
        boolean still = locked.getAsBoolean();
        long now = System.nanoTime();
        synchronized (this) {
            if (round != pollRound) return;
            if (!still) { unlockedAt = now; return; }
            if (left <= 1) return;
            try { unlockThread.schedule(() -> look(round, left - 1), POLL_MS, TimeUnit.MILLISECONDS); } catch (RejectedExecutionException closed) { /* closed */ }
        }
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
        int type = event.getEventType();
        // Review 2 of PR 894, F4: after the lock screen went, a tap, a long press, a scroll or typing is in the app behind it
        // and no part of the unlock. A content change or an announcement still ends a try that began before (settle).
        if (at.locked && RecordRule.afterUnlock(time, unlockedAt) && (type & (AccessibilityEvent.TYPE_VIEW_CLICKED | AccessibilityEvent.TYPE_VIEW_LONG_CLICKED
                | AccessibilityEvent.TYPE_VIEW_SCROLLED | AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED)) != 0) return;
        switch (type) {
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
                if (ours && (host != null || at.locked) && !padHeard(time)) {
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
        if (!session.recordedAt(time)) {
            // Review of PR 894, S6: a key of the lock screen pressed in a pause is part of a try the take does not hold.
            if (screen.locked && locked.getAsBoolean() && session.between(time)) {
                settle(true, false);
                AccessibilityNodeInfo source = event.getSource();
                List<Map<String, Object>> tapped = source == null ? null : ScreenTree.flatten(new UseService.Wrapped(source));
                lose(tapped != null && !tapped.isEmpty() && RecordRule.confirmKey(tapped, 0));
            }
            return;
        }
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

    /** Whether a pattern view's event at `time` is the pad's replay (or drawn under the pad): not read from the view. */
    private boolean padHeard(long time) { return padOn || padReplay || time <= padQuiet; }

    /** A content change: the pattern view's (one per dot, and one each as drawing starts and ends) leads to a read of it. */
    private void changed(AccessibilityEvent event, long time, long arrival) {
        if ((event.getContentChangeTypes() & AccessibilityEvent.CONTENT_CHANGE_TYPE_SUBTREE) == 0) return;
        if (padHeard(time)) return; // the pad reads the try from the finger; the view only echoes its replay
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
            // Review 2 of PR 894, F7: a view made anew may come as another class; it is followed when it is a pattern view.
            if (!name.equals(hostClass) && !"android.view.View".equals(name) && !name.contains("Pattern")) return;
            AccessibilityNodeInfo source = event.getSource();
            if (source == null) return;
            if (!source.equals(host) && !follow(source, name, time)) return;
        }
        dots.event(time, arrival);
        if (!readQueued) { readQueued = true; run(this::readHost); }
    }

    /**
     * Another pattern view than the one read so far sent an event (review of PR 894, S3: the keyguard makes its view anew, and
     * a try on the new one was not seen, so an earlier wrong try stayed the take's; review 2, F7: also one of another class,
     * judged the same way). When the old view is gone, the new one is
     * read from here on: the old one's open attempt ends as gone (none, so the take keeps nothing of it) just before this
     * event. While the old one is still there, a drawing on the other cannot be read in step, so it spoils the take. True: the
     * event is the new view's and counts.
     */
    private boolean follow(AccessibilityNodeInfo source, String name, long time) {
        if (!pattern(source, name)) return false;
        if (host.refresh()) {
            Cells other = cells(source);
            if (PatternDots.read(0, 0, other.host, other.boxes, other.clickable).drawing()) spoil(RecordRule.NO_DOTS);
            return false;
        }
        long cut = Math.min(time - 1, System.nanoTime());
        boolean open = dots.drawing();
        dots.read(PatternDots.read(cut, cut, null, null, null));
        if (open) {
            endedOn = RecordRule.clickables(rows.get()); // the screen that try ended on, as readHost keeps it
            later(PatternDots.SETTLE_MS + 20, () -> settle(false, false));
        }
        host = source;
        hostClass = name;
        hostId = source.getViewIdResourceName() == null ? "" : source.getViewIdResourceName();
        List<Map<String, Object>> own = ScreenTree.flatten(new UseService.Wrapped(source));
        hostElement = own.isEmpty() ? null : RecordRule.host(own.get(0));
        return true;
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
            Log.i("autark", "record dots: from=" + result.from + " why=" + PatternDots.logged(result.why) + " cls=" + hostClass + " id=" + hostId);
            // Review 2 of PR 894, F4: a try begun after the lock screen went did not unlock it (an app's own pattern, a later lock).
            if (screen.locked && RecordRule.afterUnlock(result.first, unlockedAt)) { Log.i("autark", "record dots: after the unlock, not kept"); continue; }
            RecordSession.Cover cover = session.covered(result.first, result.last);
            if (cover == RecordSession.Cover.NONE) {
                // Review of PR 894, S6: a try drawn on the lock screen in a pause – the take no longer holds the last try.
                if (screen.locked && session.between(result.first)) lose(true);
                continue;
            }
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
            if (screen.locked) triedEnd = result.last; // the keyguard poll times the unlock against it (unlockRefusal)
        }
    }

    // ------------------------------------------------------------------ the pad (PatternPad), on the lock screen only

    /**
     * One look for the pad, every PAD_MS while the take that began on the lock screen runs: up over the pattern view's bounds
     * while the take records, the phone is still locked and nothing is drawn on the view itself; down otherwise (Pause, the
     * unlock); gone at the end. A view drawn on directly before the pad came up is read as before (settle), so it still
     * spoils a take without readable dots.
     */
    private void padLook(int round) {
        if (round != padRound) return;
        long next = PAD_IDLE_MS;
        try {
            Screen at = screen;
            PatternPad shown = pad;
            if (shown == null || at == null || !at.locked || sealed || session.ended() || unlockedAt >= 0) { padDown(); return; }
            if (padOff || RecordRule.padSpent(padTries, padLast, System.nanoTime())) { // F4: no more tries on his lock screen
                padDown();
                if (!padOff) tell.accept(RecordRule.PAD_OFF);
                padOff = true;
                return;
            }
            Cells view = session.phase() == RecordSession.Phase.RECORDING && !dots.drawing() && locked.getAsBoolean() ? padView() : null;
            if (view == null) {
                padDown();
            } else {
                padOn = true;
                shown.place(view.host, PatternDots.read(0, 0, view.host, view.boxes, view.clickable).grid);
            }
            next = view == null && host == null ? PAD_IDLE_MS : PAD_MS;
        } catch (RuntimeException failed) { // review of PR 910, F2: a look that failed takes the pad down and the loop goes on
            Log.w("autark", "record pad not placed: " + failed.getClass().getSimpleName());
            padDown();
        }
        later(next, () -> padLook(round));
    }

    private void padDown() {
        if (padOn) padQuiet = Math.max(padQuiet, System.nanoTime() + PAD_QUIET_MS * PatternDots.MS);
        padOn = false;
        PatternPad shown = pad;
        if (shown != null) shown.hide();
    }

    /** The lock screen's pattern view now (its bounds and cells), the one read so far while it shows, else found anew. */
    private Cells padView() {
        if (host != null && host.refresh() && host.isVisibleToUser()) {
            Cells known = cells(host);
            if (padShaped(known.host)) return known;
        }
        AccessibilityNodeInfo found = null;
        long area = Long.MAX_VALUE;
        Rect r = new Rect();
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        for (android.view.accessibility.AccessibilityWindowInfo window : service.getWindows()) {
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || service.getPackageName().contentEquals(root.getPackageName() == null ? "" : root.getPackageName())) continue;
            stack.clear();
            stack.add(root);
            for (int seen = 0; !stack.isEmpty() && seen < PAD_NODES; seen++) {
                AccessibilityNodeInfo node = stack.remove(stack.size() - 1);
                if (!node.isVisibleToUser()) continue;
                CharSequence kind = node.getClassName();
                if (pattern(node, kind == null ? "" : kind.toString())) {
                    node.getBoundsInScreen(r);
                    long size = (long) r.width() * r.height();
                    if (padShaped(new int[] { r.left, r.top, r.right, r.bottom }) && size < area) { found = node; area = size; }
                    continue;
                }
                for (int i = node.getChildCount() - 1; i >= 0; i--) {
                    AccessibilityNodeInfo child = node.getChild(i);
                    if (child != null) stack.add(child);
                }
            }
        }
        if (found == null) return null;
        if (!found.equals(host)) {
            CharSequence kind = found.getClassName();
            String cls = kind == null ? "" : kind.toString();
            host = found;
            hostClass = cls;
            hostId = found.getViewIdResourceName() == null ? "" : found.getViewIdResourceName();
            List<Map<String, Object>> own = ScreenTree.flatten(new UseService.Wrapped(found));
            hostElement = own.isEmpty() ? null : RecordRule.host(own.get(0));
        }
        return cells(found);
    }

    /** A box a pattern is drawn in: big enough for a finger's nine dots and about square. */
    private static boolean padShaped(int[] box) {
        int w = box[2] - box[0], h = box[3] - box[1];
        return w >= 150 && h >= 150 && w <= 1.6 * h && h <= 1.6 * w;
    }

    /**
     * The pad's try, replayed on the view: a try of fewer than MIN_DOTS dots the keyguard refuses without counting it, so it
     * keeps and spoils nothing. Else it is the take's pattern stroke as one read from the view's cells is (settle): the last
     * try on the lock screen, the screen it ended on, its dots, the view's element and the grid – timed to the replay's end,
     * which unlocked the phone or not (unlockRefusal). The log names the sources only, never a dot, a count or an order.
     */
    private void padTry(List<Integer> drawn, float[] grid, String from, long first, long end, boolean whole) {
        padReplay = false;
        padQuiet = Math.max(padQuiet, end + PAD_QUIET_MS * PatternDots.MS);
        if (screen == null || sealed) return;
        RecordRule.PadTry kept = RecordRule.padTry(whole, drawn.size(), screen.locked);
        if (kept == RecordRule.PadTry.NOTHING) return;
        padTries++; // each one went to the keyguard and may have cost a failed unlock attempt (F4)
        padLast = end;
        if (kept == RecordRule.PadTry.DROP) { // review of PR 910, F1: cancelled or never sent – the keyguard never checked it
            Log.i("autark", "record dots: from=touch replay cut");
            lose(true, RecordRule.REPLAY_CUT);
            return;
        }
        Log.i("autark", "record dots: from=touch grid=" + from);
        if (screen.locked && RecordRule.afterUnlock(first, unlockedAt)) return;
        RecordSession.Cover cover = session.covered(first, end);
        if (cover == RecordSession.Cover.NONE) {
            if (screen.locked && session.between(first)) lose(true);
            return;
        }
        if (cover == RecordSession.Cover.PART) { spoil(RecordRule.ACROSS_PAUSE); return; }
        if (session.startsOver(screen.locked, true, false)) {
            over();
            if (liftedOn != null) screen.clickables = liftedOn;
        }
        if (hostElement == null) { spoil(RecordRule.NO_DOTS); return; }
        if (session.size() >= RecordRule.MAX_STROKES) { spoil(RecordRule.TOO_MANY); return; }
        int element = element(hostElement);
        if (firstInput < 0) firstInput = first;
        List<Double> shares = new ArrayList<>();
        for (float share : grid) shares.add(Math.round(share * 10_000d) / 10_000d);
        session.add(Json.map("t", (first - firstInput) / PatternDots.MS, "d", Math.max(1, (end - first) / PatternDots.MS),
                "p", new ArrayList<>(), "dots", drawn, "host", element, "grid", shares));
        dotsFrom = "touch";
        if (screen.locked) triedEnd = end; // the keyguard poll times the unlock against the replay's end (unlockRefusal)
    }

    /**
     * A try on the lock screen made in a pause (review of PR 894, S6): what the take held goes, and the take cannot be
     * replayed until the next try starts it over – after Save it ends as a conflict. `ended`: that try was whole (a drawing,
     * the keypad's confirm key), so the next stroke starts a new one.
     */
    private void lose(boolean ended) { lose(ended, RecordRule.IN_PAUSE); }

    /** The same for another reason `why` (a RecordRule text): the pad's replay that did not reach the view whole (PR 910, F1). */
    private void lose(boolean ended, String why) {
        if (sealed) return;
        if (session.live()) {
            over();
            session.lost(why, ended);
            notice.accept(why);
        } else if (session.phase() == RecordSession.Phase.DONE && late == null) {
            late = why;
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
        triedEnd = -1;
        notice.accept(null);
    }

    private void reset() {
        over();
        stopPoll();
        unlockedAt = -1;
        screen = null;
        dots = new PatternDots();
        host = null;
        hostElement = null;
        hostClass = "";
        hostId = "";
        endedOn = null;
        padRound++; // the pad's look of the take before stops
        padDown();
        padReplay = false;
        padQuiet = -1;
        liftedOn = null;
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
