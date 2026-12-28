// The bubble's open panel in the bubble's own window over every app: the app below stays in front, so a tap on a button there
// works and leaves the panel open (Stanislaus, 20.12.2026). The panel's app window (BubbleTyping) comes only for what Android
// gives to an app in front – the keyboard, the camera, the clipboard, Google's picker (TodoButton.inWindow) – because from
// Android 12 on it swallows every touch beside an app's window that another app would get (AOSP ActivityRecordInputSink).
// Owns: this frame around the panel, its place in the app window's measure (BubbleTyping.room), the way it opens around the bubble's
// mark and closes again (open, fold), and the picture that stands in while the panel moves from one window to the other, so nothing blinks.
// The mark (Stanislaus, 28.12.2026: it stays where it is and only turns) is drawn here in every frame of both ways, over the panel and
// at its full size: in the first frame of opening and the last of closing it is the closed bubble to the pixel. Every way in and out
// of the bubble goes through this window, because the dot stands in it too: Android puts one window's new size, place and picture on
// the screen in one frame, two windows' never.
// Never: holds the text field, or decides when the panel closes (BubbleAnswer, TodoButton).
package com.teydralab.autark.android.phoneuse;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowManager;
import android.view.animation.Interpolator;
import android.view.animation.PathInterpolator;
import android.widget.ImageView;
import android.widget.ScrollView;

final class BubbleOver extends ScrollView {
    private int[] room; // BubbleTyping.room
    private int keyboard; // px of the room under the keyboard of the app below

    BubbleOver(Context context, WindowManager windows) {
        super(context);
        turned(windows);
        setVerticalScrollBarEnabled(false);
        setOverScrollMode(View.OVER_SCROLL_NEVER);
    }

    // Even before the keyboard opens, the panel shows the person's draft. The last picture of it
    // stays attached during the handoff to BubbleTyping and through the fold animation.
    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        ScreenShare.privateWindow(this, true);
    }

    @Override protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        ScreenShare.privateWindow(this, false);
    }

    int[] room() { return room; }

    void hold(View panel) {
        addView(panel, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.WRAP_CONTENT));
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        super.onMeasure(widthSpec, MeasureSpec.makeMeasureSpec(Math.max(1, room[3] - keyboard), MeasureSpec.AT_MOST));
    }

    /** The keyboard of the app below starts at `top` on the screen (-1: none). Returns how much of the room lies under it. */
    int keyboard(int top) {
        int under = top < 0 ? 0 : Math.max(0, Math.min(room[3], room[1] + room[3] - top));
        if (under != keyboard) { keyboard = under; requestLayout(); }
        return under;
    }

    /** The bubble's mark in the panel's head. While the panel opens or closes this frame draws it, and the head leaves its place empty. */
    static final class Mark extends ImageView {
        private boolean lent;

        Mark(Context context) { super(context); }

        @Override public void draw(Canvas canvas) { if (!lent) super.draw(canvas); }
        private void paint(Canvas canvas) { super.draw(canvas); }
        private void lend(boolean on) { lent = on; invalidate(); }
    }

    /** Fluid, not slow (Stanislaus, 20.12.2026: it unfolds out of the bubble): the keyboard, a take and a Send never wait for it. */
    static final int GROW_MS = 280, FOLD_MS = 190;
    /** The mark stands turned by this much while the panel is open. */
    static final float TURN = 90f;
    private static final float SMALL = 0.92f;
    // Material's emphasized curves: it leaves the bubble fast and settles softly, and goes back in with a quick end.
    static final Interpolator OUT = new PathInterpolator(0.2f, 0f, 0f, 1f);
    private static final Interpolator IN = new PathInterpolator(0.3f, 0f, 0.8f, 0.15f);
    private Mark mark;
    private Bitmap dot; // the closed bubble as it stands there
    private float wide = 1, turned = 1; // how far the panel is open around the mark, and the mark turned: 0 the closed bubble, 1 the open panel
    private Animator way;
    private final Rect at = new Rect();
    private final Path round = new Path();
    private final Paint seen = new Paint(Paint.FILTER_BITMAP_FLAG);

    /** The closing is over by then even where Android draws no frames; its animations may be set slower. */
    static long lateMs() {
        float slower = android.os.Build.VERSION.SDK_INT >= 33 ? ValueAnimator.getDurationScale() : 1;
        return Math.round(FOLD_MS * Math.max(1, slower)) + 2L * FOLD_MS;
    }

    /** 0: the mark is the closed bubble's; 1: it stands turned in the open panel. */
    float turned() { return turned; }

    /** The panel opens around the mark, which is `closed` (the bubble's own picture) in the first frame. `step`: after each move.
     *  With the phone's animations off it simply stands there. */
    void open(Mark spot, Bitmap closed, Runnable step) {
        if (!ValueAnimator.areAnimatorsEnabled()) return;
        begin(spot, closed);
        wide = turned = 0;
        getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() { // the clock runs from the first frame on, however long the panel took to be laid out
                getViewTreeObserver().removeOnPreDrawListener(this);
                if (mark == spot && way == null) go(1, GROW_MS, OUT, step, null);
                return true;
            }
        });
    }

    /** The way back into the mark, from wherever the panel is; `done` after the last frame, which is the closed bubble.
     *  False: nothing moves (animations off), so the caller closes now. */
    boolean fold(Mark spot, Bitmap closed, Runnable step, Runnable done) {
        if (!ValueAnimator.areAnimatorsEnabled() || spot.getRootView() != getRootView()) return false;
        begin(spot, closed);
        go(0, FOLD_MS, IN, step, done);
        return true;
    }

    private void begin(Mark spot, Bitmap closed) {
        stop();
        mark = spot;
        dot = closed;
        spot.lend(true);
        invalidate();
    }

    private void go(float to, int ms, Interpolator curve, Runnable step, Runnable done) {
        float wideFrom = wide, turnedFrom = turned;
        ValueAnimator clock = ValueAnimator.ofFloat(0, 1).setDuration(ms);
        clock.setInterpolator(null);
        clock.addUpdateListener(now -> { // two curves on one clock: the mark turns softly, the panel is quick
            float part = now.getAnimatedFraction();
            wide = wideFrom + (to - wideFrom) * curve.getInterpolation(part);
            turned = turnedFrom + (to - turnedFrom) * OUT.getInterpolation(part);
            invalidate();
            step.run();
        });
        clock.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator ended) {
                if (way != ended) return; // stopped: another way began, or the panel stands whole
                way = null;
                if (to == 1) end(); else if (done != null) done.run();
            }
        });
        way = clock;
        clock.start();
    }

    private void stop() {
        Animator last = way;
        way = null;
        if (last != null) last.cancel();
    }

    /** The panel stands there whole, the mark back in its head. */
    private void end() {
        stop();
        wide = turned = 1;
        if (mark != null) mark.lend(false);
        mark = null;
        dot = null;
        invalidate();
    }

    @Override protected void dispatchDraw(Canvas canvas) {
        Mark spot = mark;
        if (spot == null || spot.getRootView() != getRootView()) { super.dispatchDraw(canvas); return; }
        at.set(0, 0, spot.getWidth(), spot.getHeight());
        offsetDescendantRectToMyCoords(spot, at);
        at.offset(getScrollX(), getScrollY()); // the canvas counts from the panel's top, the rectangle from this frame's
        float x = at.exactCenterX(), y = at.exactCenterY();
        if (wide > 0) { // the visible part of the panel is a circle around the mark, from nothing to its farthest corner
            float far = (float) Math.hypot(Math.max(x, getWidth() - x), Math.max(y - getScrollY(), getScrollY() + getHeight() - y)) + 1;
            float size = SMALL + (1 - SMALL) * wide;
            canvas.save();
            round.rewind();
            round.addCircle(x, y, far * wide, Path.Direction.CW);
            canvas.clipPath(round);
            canvas.scale(size, size, x, y);
            super.dispatchDraw(canvas);
            canvas.restore();
        }
        float whole = getChildAt(0).getAlpha(); // off for a picture, dimmed under the camera
        float open = dot == null ? 1 : Math.min(1, turned * 2);
        canvas.save();
        canvas.rotate(TURN * turned, x, y);
        if (open < 1) {
            seen.setAlpha(Math.round(255 * (1 - open) * whole));
            canvas.drawBitmap(dot, x - dot.getWidth() / 2f, y - dot.getHeight() / 2f, seen);
        }
        if (open > 0) {
            canvas.saveLayerAlpha(at.left, at.top, at.right, at.bottom, Math.round(255 * open * whole * spot.getAlpha()));
            canvas.translate(at.left, at.top);
            spot.paint(canvas);
            canvas.restore();
        }
        canvas.restore();
    }

    /** The bubble's window for the panel: `place` is the panel's, in the room's measure; a touch beside it is told too. Not a
     *  secure window: Android draws those as a black box into the AI's picture of the screen, where the panel is off instead. */
    WindowManager.LayoutParams at(WindowManager.LayoutParams place, int width) {
        WindowManager.LayoutParams at = new WindowManager.LayoutParams();
        at.copyFrom(place);
        at.x += room[0];
        at.y += room[1];
        at.width = width;
        at.flags |= WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH;
        return at;
    }

    /** The screen turned or was divided: the room again. */
    void turned(WindowManager windows) {
        room = BubbleTyping.room(getContext(), windows);
        requestLayout();
    }

    /** The panel goes back to its app window: its picture stays here until that window has drawn. */
    void leavePicture() {
        end();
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
    static Bitmap picture(View panel) { return picture(panel, 1); }

    /** The same as it looks see-through. */
    static Bitmap picture(View panel, float alpha) {
        if (panel.getWidth() <= 0 || panel.getHeight() <= 0) return null;
        try {
            Bitmap picture = Bitmap.createBitmap(panel.getWidth(), panel.getHeight(), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(picture);
            if (alpha < 1) canvas.saveLayerAlpha(0, 0, panel.getWidth(), panel.getHeight(), Math.round(255 * alpha));
            panel.draw(canvas);
            if (alpha < 1) canvas.restore();
            return picture;
        } catch (RuntimeException | OutOfMemoryError failed) { return null; }
    }
}
