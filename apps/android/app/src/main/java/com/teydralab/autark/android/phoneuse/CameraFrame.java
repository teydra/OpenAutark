// Owns: what is drawn over the bubble camera's picture: the see-through dark around the part a photo keeps (beside the
// picture, and above and below a square), the grid of thirds, the ring where the person tapped to focus, the self-timer's
// large number and the short white blink of a photo.
// Never: a touch (the picture below has them), the camera, a file.
package com.teydralab.autark.android.phoneuse;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.View;

final class CameraFrame extends View {
    private static final int AROUND = Color.argb(150, 0, 0, 0), THIRDS = Color.argb(120, 255, 255, 255);
    private static final long RING_MS = 1_200, BLINK_MS = 220;

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF kept = new RectF();
    private boolean grid;
    private float ringX = -1, ringY = -1;
    private int count;
    private float blink;

    CameraFrame(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    /** The part a photo keeps (CameraSettings.kept), with or without its grid. */
    void show(float[] part, boolean grid) {
        kept.set(part[0], part[1], part[2], part[3]);
        this.grid = grid;
        invalidate();
    }

    /** The place that is measured and focused now. */
    void ring(float x, float y) {
        ringX = x;
        ringY = y;
        removeCallbacks(ringAway);
        postDelayed(ringAway, RING_MS);
        invalidate();
    }

    private final Runnable ringAway = () -> { ringX = -1; invalidate(); };

    /** The seconds left until the photo; 0: none. */
    void count(int left) {
        count = left;
        invalidate();
    }

    /** The photo is taken. */
    void blink() {
        ValueAnimator away = ValueAnimator.ofFloat(0.45f, 0f);
        away.setDuration(BLINK_MS);
        away.addUpdateListener(at -> { blink = (float) at.getAnimatedValue(); invalidate(); });
        away.start();
    }

    @Override protected void onDraw(Canvas canvas) {
        float density = getResources().getDisplayMetrics().density;
        int width = getWidth(), height = getHeight();
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(AROUND);
        canvas.drawRect(0, 0, width, kept.top, paint);
        canvas.drawRect(0, kept.bottom, width, height, paint);
        canvas.drawRect(0, kept.top, kept.left, kept.bottom, paint);
        canvas.drawRect(kept.right, kept.top, width, kept.bottom, paint);
        paint.setStrokeWidth(density);
        if (grid && !kept.isEmpty()) {
            paint.setColor(THIRDS);
            for (int i = 1; i < 3; i++) {
                float x = kept.left + kept.width() * i / 3, y = kept.top + kept.height() * i / 3;
                canvas.drawLine(x, kept.top, x, kept.bottom, paint);
                canvas.drawLine(kept.left, y, kept.right, y, paint);
            }
        }
        if (ringX >= 0) {
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2 * density);
            paint.setColor(Color.WHITE);
            canvas.drawCircle(ringX, ringY, 28 * density, paint);
            paint.setStyle(Paint.Style.FILL);
        }
        if (count > 0) {
            paint.setColor(Color.WHITE);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTypeface(Typeface.DEFAULT_BOLD);
            paint.setTextSize(Math.min(84 * density, Math.max(1, kept.height() / 2)));
            paint.setShadowLayer(6 * density, 0, 0, Color.argb(160, 0, 0, 0));
            canvas.drawText(String.valueOf(count), kept.centerX(), kept.centerY() - (paint.ascent() + paint.descent()) / 2, paint);
            paint.clearShadowLayer();
        }
        if (blink > 0) {
            paint.setColor(Color.argb(Math.round(blink * 255), 255, 255, 255));
            canvas.drawRect(kept, paint);
        }
    }
}
