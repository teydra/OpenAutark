// The bubble's open panel in the bubble's own window over every app: the app below stays in front, so a tap on a button there
// works and leaves the panel open (Stanislaus, 20.12.2026). The panel's app window (BubbleTyping) comes only for what Android
// gives to an app in front – the keyboard, the camera, the clipboard, Google's picker (TodoButton.inWindow) – because from
// Android 12 on it swallows every touch beside an app's window that another app would get (AOSP ActivityRecordInputSink).
// Owns: this frame around the panel, its place in the app window's measure (the room below the status bar), its way out of the
// bubble's mark and back, and the picture that stands in while the panel moves from one window to the other, so nothing blinks.
// Never: holds the text field, or decides when the panel closes (BubbleAnswer, TodoButton).
package com.teydralab.autark.android.phoneuse;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Build;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.ScrollView;

final class BubbleOver extends ScrollView {
    /** The app window's corner on the screen and its size: the panel's place is counted from there in both windows. */
    private int[] corner;
    private int[] room;
    private int keyboard; // px of the room under the keyboard of the app below

    BubbleOver(Context context, int[] corner, int[] room) {
        super(context);
        this.corner = corner;
        this.room = room;
        setVerticalScrollBarEnabled(false);
        setOverScrollMode(View.OVER_SCROLL_NEVER);
    }

    /** Where the panel's app window would stand, before there is one. */
    static BubbleOver open(Context context, WindowManager windows) {
        BubbleOver over = new BubbleOver(context, new int[2], new int[] { 1, 1 });
        if (Build.VERSION.SDK_INT < 30) {
            int bar = context.getResources().getIdentifier("status_bar_height", "dimen", "android");
            if (bar != 0) over.corner[1] = context.getResources().getDimensionPixelSize(bar);
        }
        over.turned(windows);
        return over;
    }

    int[] room() { return room; }

    void hold(View panel) {
        addView(panel, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.WRAP_CONTENT));
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        super.onMeasure(widthSpec, MeasureSpec.makeMeasureSpec(Math.max(1, room[1] - keyboard), MeasureSpec.AT_MOST));
    }

    /** The keyboard of the app below starts at `top` on the screen (-1: none). Returns how much of the room lies under it. */
    int keyboard(int top) {
        int under = top < 0 ? 0 : Math.max(0, Math.min(room[1], corner[1] + room[1] - top));
        if (under != keyboard) { keyboard = under; requestLayout(); }
        return under;
    }

    /** Out of the bubble's mark, as the app window grows (BubbleTyping.grow). */
    void grow(View spot) {
        if (!ValueAnimator.areAnimatorsEnabled()) return;
        getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                getViewTreeObserver().removeOnPreDrawListener(this);
                if (!spot.isAttachedToWindow() || spot.getRootView() != getRootView()) return true; // the panel went on meanwhile
                Rect at = BubbleTyping.pivot(BubbleOver.this, spot);
                setScaleX(BubbleTyping.SMALL);
                setScaleY(BubbleTyping.SMALL);
                setAlpha(BubbleTyping.SMALL);
                animate().scaleX(1).scaleY(1).alpha(1).setDuration(BubbleTyping.GROW_MS).setInterpolator(BubbleTyping.OUT);
                BubbleTyping.circle(BubbleOver.this, at, true, BubbleTyping.GROW_MS, BubbleTyping.OUT);
                return true;
            }
        });
    }

    /** Back into the bubble's mark, as the app window folds (BubbleTyping.fold). False: nothing moves, so the caller closes now. */
    boolean fold(View spot) {
        if (!ValueAnimator.areAnimatorsEnabled() || !isLaidOut()) return false;
        Rect at = BubbleTyping.pivot(this, spot);
        animate().scaleX(BubbleTyping.SMALL).scaleY(BubbleTyping.SMALL).alpha(0).setDuration(BubbleTyping.FOLD_MS).setInterpolator(BubbleTyping.IN);
        BubbleTyping.circle(this, at, false, BubbleTyping.FOLD_MS, BubbleTyping.IN);
        return true;
    }

    /** The bubble's window for the panel: `place` is the panel's, in the room's measure; a touch beside it is told too. Not a
     *  secure window: Android draws those as a black box into the AI's picture of the screen, where the panel is off instead. */
    WindowManager.LayoutParams at(WindowManager.LayoutParams place, int width) {
        WindowManager.LayoutParams at = new WindowManager.LayoutParams();
        at.copyFrom(place);
        at.x += corner[0];
        at.y += corner[1];
        at.width = width;
        at.flags |= WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH;
        return at;
    }

    /** The screen turned or was divided: the room again, as BubbleTyping measures it. */
    void turned(WindowManager windows) {
        if (Build.VERSION.SDK_INT < 30) {
            DisplayMetrics metrics = getResources().getDisplayMetrics();
            room = new int[] { metrics.widthPixels, metrics.heightPixels };
        } else {
            android.view.WindowMetrics metrics = windows.getCurrentWindowMetrics();
            Rect all = metrics.getBounds();
            android.graphics.Insets bars = metrics.getWindowInsets().getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            corner = new int[] { all.left + bars.left, all.top + bars.top };
            room = new int[] { Math.max(1, all.width() - bars.left - bars.right), Math.max(1, all.height() - bars.top - bars.bottom) };
        }
        requestLayout();
    }

    /** The panel goes back to its app window: its picture stays here until that window has drawn. */
    void leavePicture() {
        animate().cancel();
        setScaleX(1);
        setScaleY(1);
        setAlpha(1);
        Bitmap picture = getChildCount() == 0 ? null : picture(getChildAt(0));
        removeAllViews();
        if (picture != null) hold(still(getContext(), picture));
    }

    static ImageView still(Context context, Bitmap picture) {
        ImageView view = new ImageView(context);
        view.setImageBitmap(picture);
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return view;
    }

    /** What the panel shows now, or null (not laid out, or no memory: it then moves with a blink). */
    static Bitmap picture(View panel) {
        if (panel.getWidth() <= 0 || panel.getHeight() <= 0) return null;
        try {
            Bitmap picture = Bitmap.createBitmap(panel.getWidth(), panel.getHeight(), Bitmap.Config.ARGB_8888);
            panel.draw(new Canvas(picture));
            return picture;
        } catch (RuntimeException | OutOfMemoryError failed) { return null; }
    }
}
