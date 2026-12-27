// The bubble's open panel in the bubble's own window over every app: the app below stays in front, so a tap on a button there
// works and leaves the panel open (Stanislaus, 20.12.2026). The panel's app window (BubbleTyping) comes only for what Android
// gives to an app in front – the keyboard, the camera, the clipboard, Google's picker (TodoButton.inWindow) – because from
// Android 12 on it swallows every touch beside an app's window that another app would get (AOSP ActivityRecordInputSink).
// Owns: this frame around the panel, its place in the app window's measure (BubbleTyping.room), its way out of the bubble's mark
// and back, and the picture that stands in while the panel moves from one window to the other, so nothing blinks.
// Never: holds the text field, or decides when the panel closes (BubbleAnswer, TodoButton).
package com.teydralab.autark.android.phoneuse;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowManager;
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
                animate().scaleX(1).scaleY(1).alpha(1).setDuration(BubbleTyping.GROW_MS).setInterpolator(BubbleTyping.OUT)
                        .withEndAction(BubbleOver.this::requestLayout); // Android notes at a layout what the window leaves see-through (once Google's gallery was in it): not of the small size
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
