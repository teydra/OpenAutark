// Owns: the red x the dragged dot is dropped on to hide the bubble (Stanislaus, 20.12.2026: no "Hide bubble" row any more –
// while the dot is dragged a translucent round red x stands at the bottom in the middle, and the dot let go over it hides
// the bubble). Its window takes no touch and no focus, comes with the drag's first move and goes with the lift; it grows a
// little while the dot is over it. Where it stands and what counts as over it is TodoPlace.bin / overBin (host-tested).
// Never: takes a touch, stays after the drag, or hides the bubble itself (TodoButton does on the drop).
package com.teydralab.autark.android.phoneuse;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.PathInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import com.teydralab.autark.android.R;

final class DropBin {
    /** The circle's size and how far its middle stands above the screen's bottom edge (above the navigation bar). */
    static final int SIZE_DP = 60, LIFT_DP = 72;
    /** Over it, the circle grows by this much and turns less see-through. */
    private static final float NEAR_SCALE = 1.22f, REST_ALPHA = 0.62f, NEAR_ALPHA = 0.92f;
    private static final long MOVE_MS = 140;

    private final Context context;
    private final WindowManager windows;
    private FrameLayout shown;
    private View circle;
    private boolean near;

    DropBin(Context context, WindowManager windows) {
        this.context = context;
        this.windows = windows;
    }

    private int dp(int value) { return Math.round(value * context.getResources().getDisplayMetrics().density); }

    /** The middle of the circle in screen px for this screen. */
    int[] middle(int screenWidth, int screenHeight) {
        return TodoPlace.bin(screenWidth, screenHeight, dp(SIZE_DP), dp(LIFT_DP));
    }

    /** How near the dot must come (screen px): the circle's half size and a bit. */
    int reach() { return dp(SIZE_DP) * 3 / 4; }

    /** The main thread: on the screen (once per drag), `over` while the dot is over it. */
    void show(int screenWidth, int screenHeight, boolean over) {
        if (shown == null) {
            int box = Math.round(dp(SIZE_DP) * NEAR_SCALE) + dp(4);
            FrameLayout frame = new FrameLayout(context);
            frame.setId(R.id.autark_drop_bin);
            View round = new View(context);
            GradientDrawable fill = new GradientDrawable();
            fill.setShape(GradientDrawable.OVAL);
            fill.setColor(Color.rgb(229, 57, 53));
            fill.setStroke(Math.max(1, dp(1)), Color.argb(160, 255, 255, 255));
            round.setBackground(fill);
            frame.addView(round, new FrameLayout.LayoutParams(dp(SIZE_DP), dp(SIZE_DP), Gravity.CENTER));
            ImageView x = new ImageView(context);
            x.setImageResource(R.drawable.ic_todo_close);
            x.setColorFilter(Color.WHITE);
            frame.addView(x, new FrameLayout.LayoutParams(dp(26), dp(26), Gravity.CENTER));
            frame.setContentDescription("Drop here to hide the bubble");
            int[] at = middle(screenWidth, screenHeight);
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(box, box,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                            | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                    PixelFormat.TRANSLUCENT);
            params.gravity = Gravity.TOP | Gravity.START;
            params.x = at[0] - box / 2;
            params.y = at[1] - box / 2;
            TodoButton.inScreen(params);
            try { windows.addView(frame, params); } catch (RuntimeException refused) { return; } // the drag goes on without it
            shown = frame;
            circle = round;
            near = false;
            frame.setAlpha(0f);
            frame.setScaleX(0.6f);
            frame.setScaleY(0.6f);
            if (ValueAnimator.areAnimatorsEnabled()) frame.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(MOVE_MS).setInterpolator(new PathInterpolator(0.2f, 0f, 0f, 1f));
            else { frame.setAlpha(1f); frame.setScaleX(1f); frame.setScaleY(1f); }
            round.setAlpha(REST_ALPHA);
        }
        if (over == near) return;
        near = over;
        float scale = over ? NEAR_SCALE : 1f;
        circle.animate().cancel();
        circle.animate().scaleX(scale).scaleY(scale).alpha(over ? NEAR_ALPHA : REST_ALPHA).setDuration(MOVE_MS);
        if (over) shown.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
    }

    /** Off the screen now (the main thread). */
    void end() {
        FrameLayout frame = shown;
        shown = null;
        circle = null;
        near = false;
        if (frame == null) return;
        frame.animate().cancel();
        try { windows.removeViewImmediate(frame); } catch (RuntimeException ignored) { /* already gone */ }
    }
}
