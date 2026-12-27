// The floating app window owns the visible editor and Android's selection UI.
// Only a launch number crosses the activity boundary. The service owns the draft.
// The panel grows out of the bubble's spot and folds back into it (grow, fold). Only this window's own content view moves,
// never the panel: its alpha belongs to BubbleCapture, which hides it for a screenshot at any moment.
// It stands only as long as something needs an app in front (the keyboard, the camera, the clipboard, Google's picker, the lock
// screen): Android keeps touches beside it from the app below. The panel then goes on in the bubble's own window (leave, BubbleOver).
package com.teydralab.autark.android.phoneuse;

import android.animation.Animator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.ViewAnimationUtils;
import android.view.animation.Interpolator;
import android.view.animation.PathInterpolator;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.ScrollView;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;

public final class BubbleTyping extends Activity {
    interface Panel {
        TodoButton policy();
        void attach(BubbleTyping activity);
        void ended();
        default void resized() { }
        default void keyboard(boolean visible, int bottom) { }
        /** A touch beside the panel, which also reaches the app below (or the app's own overlay there, the camera's preview).
         *  x, y: screen px – Android gives them only for the app's own windows, 0, 0 for another app's. True: the owner
         *  takes the panel out (leave), closes it its own way (folding) or keeps it (a touch on its own overlay). */
        default boolean outside(float x, float y) { return false; }
    }

    private static volatile long aiUntil;
    private static final LockedTouch LOCKED = new LockedTouch();
    private static long launch;
    private static Panel waiting;
    private static BubbleTyping open;
    private EditText focusOnOpen;
    private int heldOffset = -1;
    private final java.util.ArrayList<Runnable> onFocus = new java.util.ArrayList<>();
    private Panel owner;
    private int[] corner = new int[4];
    private int width, height;
    private int availableHeight = Integer.MAX_VALUE;
    private ScrollView content;

    // Process-wide, including service rebind. Persist only the boot number before the
    // first editor can draw: a process restart must not certify a fading keyboard.
    private static volatile BubbleCapture.Session session;
    private static int boot;
    private static boolean marked;

    static BubbleCapture.Session session() { return session; }

    private static Path marker(Context context) {
        return context.getNoBackupFilesDir().toPath().resolve("bubble-editor.boot");
    }

    static void connect(Context context) {
        if (session != null) return;
        boot = -1;
        Integer last = null;
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                boot = android.provider.Settings.Global.getInt(context.getContentResolver(),
                        android.provider.Settings.Global.BOOT_COUNT, -1);
                byte[] bytes = Files.readAllBytes(marker(context));
                last = bytes.length == 4 ? ByteBuffer.wrap(bytes).getInt() : -1;
            } catch (NoSuchFileException firstUse) {
                // No editor since installation.
            } catch (IOException | RuntimeException unknown) { last = -1; }
        }
        session = BubbleCapture.Session.connected(boot, last);
    }

    private boolean protectEditor() {
        if (Build.VERSION.SDK_INT >= 30 && !marked) {
            try { Files.write(marker(this), ByteBuffer.allocate(4).putInt(boot).array()); }
            catch (IOException | RuntimeException failed) { return false; }
        }
        marked = true;
        session = session.attached();
        return true;
    }

    /** An agent touches the screen now, for ms. `locked`: the phone is, so what that opens may come only with the unlock. */
    static void aiGesture(long ms, boolean locked) { aiUntil = SystemClock.uptimeMillis() + ms; LOCKED.touched(locked); }
    static void unlocked() { LOCKED.unlocked(SystemClock.uptimeMillis()); }

    /** An agent's touch goes on, or ended less than this long ago; one on a locked phone counts until this long after the unlock. */
    static boolean aiTouched(long ms) { long now = SystemClock.uptimeMillis(); return now < aiUntil + ms || LOCKED.counts(now, ms); }
    static boolean aiTouch() { return SystemClock.uptimeMillis() <= aiUntil; }

    static void begin(Context context, Panel panel) {
        if (open != null) open.finish();
        if (waiting != null) end(waiting);
        session = session.launch();
        waiting = panel;
        long id = ++launch;
        Intent intent = new Intent(context, BubbleTyping.class).putExtra("launch", id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        try { context.startActivity(intent); }
        catch (RuntimeException failed) { end(panel); return; }
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (launch == id && waiting == panel) end(panel);
        }, 1500);
    }

    static void lockChanged(boolean screenOff) {
        if (waiting != null && access(waiting, screenOff) == BubbleLock.Access.CLOSE) end(waiting);
        if (open != null) open.applyLock(screenOff);
    }

    private static BubbleLock.Access access(Panel panel, boolean screenOff) {
        TodoButton policy = panel.policy();
        return policy == null ? BubbleLock.Access.CLOSE : policy.access(screenOff);
    }

    private boolean applyLock(boolean screenOff) {
        if (owner == null) return false;
        BubbleLock.Access access = access(owner, screenOff);
        if (access == BubbleLock.Access.CLOSE) { finish(); return false; }
        boolean over = access == BubbleLock.Access.OVER_LOCK;
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(over);
        else if (over) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        return true;
    }

    @Override protected void onResume() {
        super.onResume();
        applyLock(false);
    }

    static void end(Panel panel) {
        if (waiting == panel) {
            waiting = null;
            session = session.ended();
            panel.ended();
        } else if (open != null && open.owner == panel) open.finish();
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScreenShare.privateWindow(this, true);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false); // not the person's own screenshot
        if (waiting == null || getIntent().getLongExtra("launch", -1) != launch) { finish(); return; }
        if (!protectEditor()) {
            end(waiting);
            android.widget.Toast.makeText(this, "Cannot open a private editor.", android.widget.Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        owner = waiting;
        waiting = null;
        open = this;
        overridePendingTransition(0, 0);
        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH);
        content = new ScrollView(this) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                // In landscape a tall panel must scroll all the way to Send above a docked IME.
                if (MeasureSpec.getSize(heightSpec) > availableHeight) {
                    heightSpec = MeasureSpec.makeMeasureSpec(availableHeight, MeasureSpec.AT_MOST);
                }
                super.onMeasure(widthSpec, heightSpec);
            }
        };
        content.setVerticalScrollBarEnabled(false);
        content.setOverScrollMode(View.OVER_SCROLL_NEVER);
        content.setSaveFromParentEnabled(false);
        content.setOnApplyWindowInsetsListener((view, insets) -> {
            if (owner != null && Build.VERSION.SDK_INT >= 30) {
                int oldWidth = width, oldHeight = height;
                measureRoom();
                // A small split-screen resize can deliver insets without a configuration change.
                if (width != oldWidth || height != oldHeight) owner.resized();
            }
            return view.onApplyWindowInsets(insets);
        });
        // UseService can identify this application window even during attach, resize and teardown.
        window.getDecorView().setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View view, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(view, info);
                info.setClassName(BubbleTyping.class.getName());
            }
        });
        // the panel's place counts from the room between the phone's bars (place), so Android moves nothing for them itself
        WindowManager.LayoutParams at = window.getAttributes();
        TodoButton.inScreen(at);
        window.setAttributes(at);
        setContentView(content);
        measureRoom();
        if (applyLock(false)) owner.attach(this);
    }

    /** The reply line opens for immediate typing. The task panel waits for a tap. */
    void focusOnOpen(EditText editor) {
        focusOnOpen = editor;
        if (hasWindowFocus()) focusEditor();
    }

    /** Hand a hold in the stand-in to Android's editor. It needs the down position to choose the word or show
     *  insertion actions. Only this view sees the gesture; no touch goes to the app behind it. */
    void holdOnOpen(EditText editor, int offset) {
        heldOffset = Math.min(offset, editor.length());
        editor.setSelection(heldOffset);
    }

    private void hold(EditText editor, int at) {
        if (!editor.isEnabled() || editor.getSelectionStart() != at || editor.getSelectionEnd() != at) return;
        android.text.Layout layout = editor.getLayout();
        if (layout == null) return;
        int row = layout.getLineForOffset(at);
        float x = editor.getTotalPaddingLeft() + layout.getPrimaryHorizontal(at) - editor.getScrollX();
        float y = editor.getTotalPaddingTop() + (layout.getLineTop(row) + layout.getLineBottom(row)) / 2f - editor.getScrollY();
        long now = SystemClock.uptimeMillis();
        MotionEvent touch = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x, y, 0);
        try {
            touch.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);
            editor.dispatchTouchEvent(touch);
            editor.cancelLongPress();
            editor.performLongClick(x, y);
            touch.setAction(MotionEvent.ACTION_UP);
            editor.dispatchTouchEvent(touch);
        } finally { touch.recycle(); }
    }

    /** Android shows the clipboard only to the window with the focus, which a new window gets a moment later (or, on some
     *  screens, never: then it goes on without). */
    void whenFocused(Runnable then) {
        if (hasWindowFocus()) { then.run(); return; }
        onFocus.add(then);
        content.postDelayed(this::focusCame, 600);
    }

    private void focusCame() {
        Runnable[] now = onFocus.toArray(new Runnable[0]);
        onFocus.clear();
        for (Runnable then : now) if (open == this) then.run();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            focusCame();
            focusEditor();
        }
    }

    /** The clipboard can time out. A hold, like the keyboard, must wait for actual window focus. */
    private void focusEditor() {
        EditText editor = focusOnOpen;
        if (editor == null) return;
        int at = heldOffset;
        heldOffset = -1;
        focusOnOpen = null;
        editor.requestFocus();
        editor.post(() -> {
            if (open != this || !editor.hasWindowFocus()) return;
            if (at >= 0) hold(editor, at);
            getSystemService(InputMethodManager.class).showSoftInput(editor, 0);
        });
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (owner != null) {
            measureRoom();
            owner.resized();
        }
    }

    int[] room() { return new int[] { corner[0], corner[1], width, height }; }

    /** The panel's room between the phone's own bars: its corner on the screen (left, top), its width and height. One measure for
     *  this window and the bubble's own (BubbleOver), so the panel stays where it is when it goes from one to the other. */
    static int[] room(Context context, WindowManager windows) {
        if (Build.VERSION.SDK_INT < 30) {
            android.util.DisplayMetrics metrics = context.getResources().getDisplayMetrics(); // without the navigation bar
            int id = context.getResources().getIdentifier("status_bar_height", "dimen", "android");
            int bar = id == 0 ? 0 : context.getResources().getDimensionPixelSize(id);
            return new int[] { 0, bar, metrics.widthPixels, Math.max(1, metrics.heightPixels - bar) };
        }
        android.view.WindowMetrics metrics = windows.getCurrentWindowMetrics();
        Rect all = metrics.getBounds();
        android.graphics.Insets bars = metrics.getWindowInsets().getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        return new int[] { all.left + bars.left, all.top + bars.top, Math.max(1, all.width() - bars.left - bars.right), Math.max(1, all.height() - bars.top - bars.bottom) };
    }

    /** The panel goes on in the bubble's own window (BubbleOver): its owner is told that this one ended, and `picture` stands
     *  here in its place until the owner finishes this window, so nothing blinks. */
    void leave(Bitmap picture) {
        release();
        content.animate().scaleX(1).scaleY(1).alpha(1).setDuration(0);
        if (picture != null) show(BubbleOver.still(this, picture));
    }

    private void measureRoom() {
        int[] room = room(this, getWindowManager());
        corner = room;
        width = room[2];
        height = room[3];
        if (Build.VERSION.SDK_INT < 30) return;
        // Window metrics cover the task. Insets delivered to the small panel alone can miss the IME.
        android.view.WindowMetrics metrics = getWindowManager().getCurrentWindowMetrics();
        WindowInsets insets = metrics.getWindowInsets();
        android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        boolean visible = insets.isVisible(WindowInsets.Type.ime());
        int bottom = visible ? insets.getInsets(WindowInsets.Type.ime()).bottom : 0;
        int available = TodoPlace.keyboardRoom(height, bars.bottom, bottom);
        if (availableHeight != available) {
            availableHeight = available;
            content.requestLayout();
        }
        if (content.isAttachedToWindow() && owner != null) owner.keyboard(visible, height - available);
    }

    void show(View panel) {
        content.addView(panel, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.WRAP_CONTENT));
    }

    /** Fluid, not slow (Stanislaus, 20.12.2026: it unfolds out of the bubble): the keyboard, a take and a Send never wait for it. */
    static final int GROW_MS = 280, FOLD_MS = 190;
    static final float SMALL = 0.88f;
    // Material's emphasized curves: it leaves the bubble fast and settles softly, and goes back in with a quick end.
    static final Interpolator OUT = new PathInterpolator(0.2f, 0f, 0f, 1f), IN = new PathInterpolator(0.3f, 0f, 0.8f, 0.15f);
    private Animator clip;

    /** The panel opens out of `spot` (the bubble's mark, where the bubble was) as a circle that widens to its corners, from the
     *  first frame on. Without frames, or with the phone's animations off, it simply stands there. */
    void grow(View spot) {
        if (!ValueAnimator.areAnimatorsEnabled()) return;
        content.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                content.getViewTreeObserver().removeOnPreDrawListener(this);
                if (open != BubbleTyping.this) return true;
                Rect at = pivot(spot);
                content.setScaleX(SMALL);
                content.setScaleY(SMALL);
                content.setAlpha(SMALL); // the whole window fades in with it – never the editor alone
                content.animate().scaleX(1).scaleY(1).alpha(1).setDuration(GROW_MS).setInterpolator(OUT);
                circle(at, true, GROW_MS, OUT);
                return true;
            }
        });
    }

    /** The way back into `spot`. False: nothing moves (animations off), so the caller closes now. */
    boolean fold(View spot) {
        if (!ValueAnimator.areAnimatorsEnabled() || !content.isLaidOut()) return false;
        Rect at = pivot(spot);
        content.animate().scaleX(SMALL).scaleY(SMALL).alpha(0).setDuration(FOLD_MS).setInterpolator(IN);
        circle(at, false, FOLD_MS, IN);
        return true;
    }

    private Rect pivot(View spot) { return pivot(content, spot); }

    static Rect pivot(ViewGroup content, View spot) {
        Rect at = new Rect(0, 0, spot.getWidth(), spot.getHeight());
        content.offsetDescendantRectToMyCoords(spot, at);
        content.setPivotX(at.exactCenterX());
        content.setPivotY(at.exactCenterY());
        return at;
    }

    /** The visible part of the panel is a circle around the mark: from the mark's own size to the farthest corner, or back. */
    private void circle(Rect at, boolean opening, int ms, Interpolator curve) {
        if (clip != null) clip.cancel();
        clip = circle(content, at, opening, ms, curve);
    }

    static Animator circle(View content, Rect at, boolean opening, int ms, Interpolator curve) {
        float x = at.exactCenterX(), y = at.exactCenterY(), small = Math.max(1f, at.width() / 2f);
        float far = (float) Math.hypot(Math.max(x, content.getWidth() - x), Math.max(y, content.getHeight() - y)) + 1;
        Animator round;
        try {
            round = ViewAnimationUtils.createCircularReveal(content, Math.round(x), Math.round(y), opening ? small : far, opening ? far : small);
        } catch (RuntimeException detached) { return null; } // not on a window (yet): the scale and the fade alone
        round.setDuration(ms);
        round.setInterpolator(curve);
        round.start();
        return round;
    }

    EditText editor() {
        // Android 10 and older give no keyboard insets: TodoButton.watchKeyboard sees the keyboard go however it closes.
        EditText input = new EditText(this);
        // TodoButton measures the panel before the window is attached. At that first text layout Android
        // finds no window for selection handles and leaves them disabled. Show the cursor after attachment
        // so EditText checks the real window and enables its own handles and editing menu.
        input.setCursorVisible(false);
        input.post(() -> input.setCursorVisible(true));
        input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        return input;
    }

    void place(WindowManager.LayoutParams source, int width) {
        Window window = getWindow();
        WindowManager.LayoutParams at = window.getAttributes();
        at.gravity = source.gravity;
        at.width = width;
        at.height = WindowManager.LayoutParams.WRAP_CONTENT;
        at.x = source.x + corner[0];
        at.y = source.y + corner[1];
        int flags = WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        at.flags = (at.flags & ~flags) | (source.flags & flags);
        window.setAttributes(at);
    }

    void hideKeyboard() {
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(content.getWindowToken(), 0);
    }

    @Override public boolean onTouchEvent(MotionEvent event) {
        // NOT_TOUCH_MODAL hands the same touch to the app below: a tap beside the panel acts there, and the owner is told.
        if (event.getActionMasked() == MotionEvent.ACTION_OUTSIDE && event.getEventTime() > aiUntil) {
            if (owner == null || !owner.outside(event.getRawX(), event.getRawY())) finish();
            return true;
        }
        return super.onTouchEvent(event);
    }

    @Override protected void onStop() {
        super.onStop();
        // Also enforce Off if the broadcast is late or unavailable.
        if (isFinishing() || owner == null) return;
        if (PhoneReport.lit(this)
                || access(owner, true) == BubbleLock.Access.CLOSE) finish();
    }

    // Detach synchronously so a rapid reopen cannot inherit the old window or its callbacks.
    private void release() {
        if (open != this) return;
        session = session.ended();
        open = null;
        focusOnOpen = null;
        Panel gone = owner;
        owner = null;
        if (clip != null) clip.cancel();
        clip = null;
        content.animate().cancel();
        content.removeAllViews();
        gone.ended();
    }

    @Override public void finish() {
        release();
        super.finish();
        overridePendingTransition(0, 0);
    }

    @Override protected void onDestroy() {
        release();
        super.onDestroy();
        ScreenShare.privateWindow(this, false);
    }
}
