// The bubble's open panel while the person works in the app below it: in the bubble's own window over every app, so a tap on a
// button there leaves it open (Stanislaus, 20.12.2026). Android stops the panel's app window (BubbleTyping) as soon as the app
// below is touched, and only that window can take the keyboard; a tap on the words brings it back (TodoButton.inWindow).
// Owns: this frame around the panel, its place in the app window's measure (the room below the status bar), and the picture
// that stands in while the panel moves from one window to the other, so nothing blinks.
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

    /** Back into the bubble's mark, as the app window folds (BubbleTyping.fold). False: nothing moves, so the caller closes now. */
    boolean fold(View spot) {
        if (!ValueAnimator.areAnimatorsEnabled() || !isLaidOut()) return false;
        Rect at = BubbleTyping.pivot(this, spot);
        animate().scaleX(BubbleTyping.SMALL).scaleY(BubbleTyping.SMALL).alpha(0).setDuration(BubbleTyping.FOLD_MS).setInterpolator(BubbleTyping.IN);
        BubbleTyping.circle(this, at, false, BubbleTyping.FOLD_MS, BubbleTyping.IN);
        return true;
    }

    /** The bubble's window for the panel: `place` is the panel's, in the room's measure; a touch beside it is told too, and its
     *  chats stay out of screen pictures and recordings, as in its app window (BubbleTyping). */
    WindowManager.LayoutParams at(WindowManager.LayoutParams place, int width) {
        WindowManager.LayoutParams at = new WindowManager.LayoutParams();
        at.copyFrom(place);
        at.x += corner[0];
        at.y += corner[1];
        at.width = width;
        at.flags |= WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH | WindowManager.LayoutParams.FLAG_SECURE;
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
