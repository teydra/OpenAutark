package com.teydralab.autark.android.phoneuse;

import java.util.HashSet;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Main thread. Bind replacements before adding them to a window. Only the first surface can be public. */
final class BubbleCapture {
    enum Route { DISPLAY, WINDOW, DENY }

    // One immutable ticket per lifecycle edge, shared by both editors. Closing, including
    // destruction, is not proof that the compositor dropped the IME's prediction surface.
    static final class Session {
        final boolean exposed, starting, editing;

        private Session(boolean exposed, boolean starting, boolean editing) {
            this.exposed = exposed;
            this.starting = starting;
            this.editing = editing;
        }

        static Session connected(int boot, Integer lastEditorBoot) {
            return new Session(lastEditorBoot != null && (boot < 0 || lastEditorBoot < 0 || boot <= lastEditorBoot), false, false);
        }

        Session launch() { return new Session(exposed, true, false); }
        Session attached() { return new Session(true, false, true); }
        Session ended() { return new Session(exposed, false, false); }

        Route route(int sdk, boolean explicit) {
            if (sdk < 30 || starting) return Route.DENY;
            if (!exposed) return Route.DISPLAY;
            // A window image cannot promise the overlays requested by bubble=true.
            return sdk >= 34 && !explicit ? Route.WINDOW : Route.DENY;
        }

        /** Why route() denies the person's own picture. */
        ShotFail denied(int sdk) {
            return ShotFail.of(sdk < 30 ? ShotFail.Why.OLD_ANDROID : starting ? ShotFail.Why.TYPING : ShotFail.Why.TYPED_BEFORE);
        }
    }

    /** A cover of at most a tenth of the page (an edge panel's handle, a chat head). The window picture leaves it out like
     *  every other window, and the person still sees which page they send; on a larger one only its name helps them. */
    static boolean small(int width, int height, int pageWidth, int pageHeight) {
        return width > 0 && height > 0 && (long) width * height <= (long) pageWidth * pageHeight / 10;
    }

    /** Only one app, filling the display, with focus on it or on our marked editor above it.
     *  Never guess which of two apps to show, or rescale a partial window to display coordinates. */
    static final class Page {
        final int id, width, height, rotation, panel;
        final String pkg;

        Page(int id, String pkg, int width, int height, int rotation, int panel) {
            this.id = id;
            this.pkg = pkg;
            this.width = width;
            this.height = height;
            this.rotation = rotation;
            this.panel = panel;
        }

        boolean matches(Page other) {
            return other != null && id == other.id && pkg.equals(other.pkg) && panel == other.panel
                    && width == other.width && height == other.height && rotation == other.rotation;
        }

        boolean fits(int w, int h) { return width == w && height == h; }
    }

    static final class Windows {
        private final HashSet<Integer> ids = new HashSet<>();
        private int panel = -1, panelLayer, app = -1, appLayer;
        private int unknownLayer = Integer.MIN_VALUE;
        private String pkg, unknown, focusedOther;
        private boolean invalid, appFocused, crowded;

        // Window lists need not arrive in layer order. Only a harmless cover (an identified one,
        // or a small one) can sit above the page; even an unfocused shade may hide the entire app.
        void other(int id, int layer, boolean focused, boolean harmless, String name) {
            if (id < 0 || layer < 0 || !ids.add(id) || focused) invalid = true;
            if (focused) focusedOther = name == null ? "" : name;
            if (!harmless && layer > unknownLayer) {
                unknownLayer = layer;
                unknown = name;
            }
        }

        void application(int id, String name, int layer, boolean focused, boolean editor, boolean full) {
            if (id < 0 || layer < 0 || !ids.add(id) || name == null || name.isEmpty()) invalid = true;
            if (editor) {
                if (panel != -1 || !focused) invalid = true;
                panel = id;
                panelLayer = layer;
            } else {
                if (app != -1 || !full) invalid = crowded = true;
                app = id;
                appLayer = layer;
                pkg = name;
                appFocused = focused;
            }
        }

        Page page(boolean editing, int width, int height, int rotation) {
            if (invalid || app < 0 || unknownLayer >= appLayer || width <= 0 || height <= 0
                    || editing != (panel >= 0) || editing == appFocused || (editing && panelLayer <= appLayer)) return null;
            return new Page(app, pkg, width, height, rotation, panel);
        }

        /** Why page() gave none: the window over the app first (a fully covered app is not even listed), then a second app. */
        ShotFail why() {
            if (focusedOther != null) return ShotFail.covered(focusedOther, focusedOther);
            if (unknownLayer != Integer.MIN_VALUE && (app < 0 || unknownLayer >= appLayer)) return ShotFail.covered(unknown, unknown);
            return ShotFail.of(crowded ? ShotFail.Why.TWO_APPS : ShotFail.Why.CHANGED);
        }
    }

    interface Row { void read(int[] pixels, int y); }

    /** Quality only, after isolation and final scaling. A few bright pixels, the status
     *  bar or one strip on a blank frame do not make a page. Count occupied regions,
     *  not average brightness: text on black and dark themes still count. */
    static boolean hasContent(int width, int height, Row source) {
        final int grid = 8;
        if (width < grid || height < grid) return false;
        int[] row = new int[width];
        int[] counts = new int[grid * grid];
        // Require 0.2% visible pixels in a cell, in at least three rows and columns.
        int threshold = Math.max(4, width * height / (grid * grid * 500));
        int rows = 0, columns = 0;
        // Ignore edge chrome, which can remain visible around a secure black page.
        for (int y = height / 10; y < height - height / 10; y++) {
            source.read(row, y);
            int band = y * grid / height;
            for (int x = width / 10; x < width - width / 10; x++) {
                int pixel = row[x];
                if ((pixel >>> 24) < 128 || ((pixel & 255) < 12 && ((pixel >>> 8) & 255) < 12
                        && ((pixel >>> 16) & 255) < 12)) continue;
                int col = x * grid / width;
                if (++counts[band * grid + col] == threshold) {
                    rows |= 1 << band;
                    columns |= 1 << col;
                }
            }
            if (Integer.bitCount(rows) >= 3 && Integer.bitCount(columns) >= 3) return true;
        }
        return false;
    }

    interface Surface { void alpha(float value); }

    /** One request, shared by the two overlays. A changed window permanently loses its frame proof. */
    static final class Shot {
        private final CountDownLatch settled = new CountDownLatch(1);
        private int remaining = 2; // main thread, one confirmation per overlay
        private final boolean explicit;
        /** A window picture (takeScreenshotOfWindow) leaves every overlay out by itself: nothing goes off (20.12.2026). */
        final boolean keep;
        private volatile boolean failed;

        Shot(boolean explicit) { this(explicit, false); }

        Shot(boolean explicit, boolean keep) {
            this.explicit = explicit;
            this.keep = keep;
        }

        void confirmed() { if (--remaining == 0) settled.countDown(); }

        void cancel() {
            failed = true;
            settled.countDown();
        }

        boolean await(long millis) throws InterruptedException {
            if (!settled.await(millis, TimeUnit.MILLISECONDS)) cancel();
            return ready();
        }

        boolean cancelled() { return failed; }
        boolean ready() { return settled.getCount() == 0 && !failed; }
    }

    private boolean hidden;
    private Shot shot;
    private boolean showFirst;
    private Surface[] surfaces = new Surface[0];

    void bind(Surface... next) {
        changed();
        surfaces = next;
        apply();
    }

    void begin(Shot request, boolean editing) {
        shot = request;
        showFirst = request.explicit && !editing;
        apply();
    }

    void changed() {
        if (shot != null) {
            shot.cancel();
            showFirst = false;
            apply();
        }
    }

    void end(Shot request) {
        if (shot != request) return;
        shot = null;
        apply();
    }

    void hide(boolean value) {
        hidden = value;
        apply();
    }

    /** Surface i is held off for a picture now: its owner's own fades wait until it is shown again (the panel dimmed
     *  under the camera, 20.12.2026). */
    boolean off(int i) { return i < surfaces.length && !visible(i); }

    private boolean visible(int i) { return !hidden && (shot == null || shot.keep || (i == 0 && showFirst)); }

    private void apply() {
        for (int i = 0; i < surfaces.length; i++) surfaces[i].alpha(visible(i) ? 1f : 0f);
    }
}
