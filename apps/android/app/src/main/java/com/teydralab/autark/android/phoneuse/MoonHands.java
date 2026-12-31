// Owns: Moonwalk's eyes and hands on the phone (MoonStep.Hands over UseService): the window in front with everything Android
// reports over it – the keyboard, bars, bubbles and panels of other apps, the app's own small windows –, and the touches, all
// through UseService's one gesture path. Autark's own overlays let the AI's finger pass, so they cover nothing.
// Never: decides whether to touch (MoonStep), reads a second screen, turns the display on.
package com.teydralab.autark.android.phoneuse;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.graphics.Region;
import android.os.Build;
import android.os.SystemClock;
import android.view.ViewConfiguration;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.concurrent.atomic.AtomicInteger;

final class MoonHands implements MoonStep.Hands<UseService.UseError> {
    private static final AtomicInteger READINGS = new AtomicInteger();
    private static final long SWIPE_MS = 500;
    private final UseService service;
    private final long began;

    MoonHands(UseService service, long began) { this.service = service; this.began = began; }

    // ---- reading ----

    @Override public MoonScreen.Shot read(boolean fresh) throws UseService.UseError {
        UseService.notLate();
        if (fresh && Build.VERSION.SDK_INT >= 33) service.clearCache();
        int[] size = service.screen();
        if (service.locked()) {
            MoonScreen.Shot shot = new MoonScreen.Shot(READINGS.incrementAndGet(), -1, "", "Locked: only the person can open this phone", size[0], size[1]);
            shot.locked = true;
            return shot;
        }
        AccessibilityNodeInfo root = service.front();
        if (root == null) return null;
        AccessibilityWindowInfo mine = null;
        for (AccessibilityWindowInfo window : service.getWindows()) if (window.getId() == root.getWindowId()) mine = window;
        if (mine == null) return null; // it closed just now, or stands on another screen
        String pkg = UseService.str(root.getPackageName());
        MoonScreen.Shot shot = new MoonScreen.Shot(READINGS.incrementAndGet(), mine.getId(), pkg, UseService.str(mine.getTitle()), size[0], size[1]);
        shot.read(new UseService.Wrapped(root));
        ReadProof.look(service, root, fresh);
        Rect at = place(mine), own = new Rect();
        root.getBoundsInScreen(own); // since Android 13 the window of a dialog says where it takes a finger, and that is everywhere
        shot.front = mine.getType() == AccessibilityWindowInfo.TYPE_APPLICATION && MoonScreen.dialog(own.left, own.right, size[0]);
        for (AccessibilityWindowInfo window : service.getWindows()) {
            if (window.getLayer() > mine.getLayer()) over(shot, window);
            else if (!shot.front && window.getLayer() < mine.getLayer() && window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION) {
                Rect below = place(window);
                if (below.contains(at) && !below.equals(at) && pkg.equals(windowOwner(window))) shot.front = true; // a dialog over its page
            }
        }
        return shot;
    }

    private void over(MoonScreen.Shot shot, AccessibilityWindowInfo window) {
        Rect at = place(window);
        if (at.isEmpty()) return;
        int[] bounds = { at.left, at.top, at.right, at.bottom };
        switch (window.getType()) {
            case AccessibilityWindowInfo.TYPE_INPUT_METHOD:
                shot.over(bounds, MoonScreen.KEYBOARD);
                return;
            case AccessibilityWindowInfo.TYPE_APPLICATION: {
                AccessibilityNodeInfo root = window.getRoot();
                String owner = owner(root);
                if (root != null && service.typingWindow(root)) shot.over(bounds, "Autark's own window");
                else if (owner.equals(shot.pkg)) shot.popup(bounds, name(window, owner), new UseService.Wrapped(root));
                else shot.over(bounds, name(window, owner));
                return;
            }
            case AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY: {
                String owner = windowOwner(window);
                if (!owner.isEmpty() && !owner.equals(service.getPackageName())) shot.over(bounds, name(window, owner));
                return;
            }
            default:
                shot.system(bounds, Build.VERSION.SDK_INT >= 33, UseService.str(window.getTitle()), () -> label(windowOwner(window)));
        }
    }

    /** Where a window takes a finger. */
    private static Rect place(AccessibilityWindowInfo window) {
        Rect at = new Rect();
        if (Build.VERSION.SDK_INT >= 33) {
            Region region = new Region();
            window.getRegionInScreen(region);
            at = region.getBounds();
        } else window.getBoundsInScreen(at);
        return at;
    }

    private static String owner(AccessibilityNodeInfo root) { return root == null ? "" : UseService.str(root.getPackageName()); }

    /** Only the package matters here; don't ask Android to prefetch the window's children. */
    private static String windowOwner(AccessibilityWindowInfo window) {
        return owner(Build.VERSION.SDK_INT >= 33 ? window.getRoot(0) : window.getRoot());
    }

    private String name(AccessibilityWindowInfo window, String owner) {
        String title = UseService.str(window.getTitle()).trim();
        return title.isEmpty() ? label(owner) : title;
    }

    private String label(String owner) {
        try {
            android.content.pm.PackageManager packages = service.getPackageManager();
            if (!owner.isEmpty()) return UseService.str(packages.getApplicationLabel(packages.getApplicationInfo(owner, 0)));
        } catch (android.content.pm.PackageManager.NameNotFoundException unknown) { /* Android shows an app only some of the others */ }
        return owner.isEmpty() ? "another window" : owner;
    }

    @Override public UseService.UseError none() {
        return new UseService.UseError("unavailable", "The screen has no readable window right now (a game drawing itself, or an app that is just starting): phone.screenshot shows it.");
    }

    // ---- touching ----

    @Override public void ready() throws UseService.UseError { service.ready(); }
    @Override public boolean open(String app) throws UseService.UseError { return !Boolean.TRUE.equals(service.open(null, null, app, null, UseService.MOON_SIGN_MS).get("already")); }
    @Override public boolean guarded() { return service.authenticationPrompt(); }

    @Override public int window() {
        AccessibilityNodeInfo root = service.front();
        return root == null ? -1 : root.getWindowId();
    }

    @Override public boolean tap(int x, int y) throws UseService.UseError {
        int[] screen = service.screen();
        return through(Gestures.hold(x, y, 50 + service.random.nextInt(70), screen[0], screen[1])); // exactly there: the thing at this point was compared, not the one beside it
    }

    @Override public boolean hold(int x, int y) throws UseService.UseError {
        int[] screen = service.screen();
        return through(Gestures.hold(x, y, takesUp(), screen[0], screen[1]));
    }

    @Override public boolean drag(int x1, int y1, int x2, int y2) throws UseService.UseError {
        int[] screen = service.screen();
        return through(Gestures.drag(x1, y1, x2, y2, takesUp(), screen[0], screen[1]));
    }

    @Override public boolean swipe(int x1, int y1, int x2, int y2) throws UseService.UseError {
        int[] screen = service.screen();
        return through(Gestures.swipe(x1, y1, x2, y2, SWIPE_MS, screen[0], screen[1], service.random));
    }

    /** So long a finger rests before Android calls it a long press (the person can set that), and a little more. */
    private static long takesUp() { return ViewConfiguration.getLongPressTimeout() + 250; }

    /** False: Android broke the touch off, as it does when a real finger comes down. Everything else fails as in every step. */
    private boolean through(Gestures.Stroke stroke) throws UseService.UseError {
        try { service.gesture(stroke); return true; }
        catch (UseService.UseError error) {
            if (UseService.CANCELLED.equals(error.getMessage())) return false;
            throw error;
        }
    }

    @Override public boolean scroll(MoonScreen.Node list, boolean up) {
        AccessibilityNodeInfo info = info(list);
        int action = further(info, up);
        return action != 0 && info.performAction(action);
    }

    /** The action that moves a list up or down; 0: it stands at that end, or moves sideways. */
    static int further(AccessibilityNodeInfo info, boolean up) {
        if (!info.isScrollable()) return 0;
        int any = up ? AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD : AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, found = 0;
        for (AccessibilityAction action : info.getActionList()) {
            int id = action.getId();
            if (id == (up ? AccessibilityAction.ACTION_SCROLL_UP : AccessibilityAction.ACTION_SCROLL_DOWN).getId()) return id;
            if (id == any) found = id;
            if (id == AccessibilityAction.ACTION_SCROLL_LEFT.getId() || id == AccessibilityAction.ACTION_SCROLL_RIGHT.getId()) any = found = -1;
        }
        return found <= 0 || sideways(info) ? 0 : found;
    }

    /** Old lists offer only "forward" and "backward", whichever way they move. */
    private static boolean sideways(AccessibilityNodeInfo info) {
        String kind = UseService.str(info.getClassName());
        AccessibilityNodeInfo.CollectionInfo rows = info.getCollectionInfo();
        return kind.contains("ViewPager") || kind.contains("HorizontalScrollView") || kind.contains("HorizontalGridView")
                || rows != null && rows.getRowCount() == 1 && rows.getColumnCount() > 1;
    }

    @Override public boolean back() { return service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK); }

    @Override public boolean enter(MoonScreen.Node field) {
        try { service.enter(info(field)); return true; }
        catch (UseService.UseError refused) { return false; }
    }

    @Override public boolean focus(MoonScreen.Node field) {
        AccessibilityNodeInfo info = info(field);
        return info.performAction(AccessibilityNodeInfo.ACTION_FOCUS) && info.refresh() && info.isFocused();
    }

    @Override public String held(MoonScreen.Node field, boolean clear) {
        AccessibilityNodeInfo info = info(field);
        if (clear) return service.existing(info).toString();
        return info.isShowingHintText() || TypedText.placeholder(info.getText(), info.getHintText()) ? "" : UseService.str(info.getText());
    }

    @Override public boolean write(MoonScreen.Node field, String text) { return UseService.setText(info(field), text); }

    private static AccessibilityNodeInfo info(MoonScreen.Node node) { return ((UseService.Wrapped) node).info; }

    @Override public long clock() { return SystemClock.elapsedRealtime() - began; }
    @Override public void sleep(long ms) { SystemClock.sleep(ms); }
}
