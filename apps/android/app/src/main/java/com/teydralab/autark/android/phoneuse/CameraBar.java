// Owns: the see-through buttons on the bubble camera's preview (Stanislaus, 20./22.12.2026: many settings like a normal
// camera, but so clear that the picture stays visible). At the top flash, self-timer, shape, size and the switch for a
// second row with brightness (a slider in that row), white balance, the lens's own HDR and night, and the grid; at the
// bottom photo or video, the zoom's steps and the other lens. What the lens cannot do is not there; while a video runs only
// what may change meanwhile stays, with the video's time. A button shows its value itself (3s, 16:9, 12M), amber once it is
// not the camera's own choice. Text is in dp, so large letters break no row.
// Never: the camera (BubbleCamera does what a Hands call asks), the shutter and the x (TodoButton's row of buttons), an
// explaining line; it takes no touch beside its buttons, so a tap or a pinch reaches the picture below.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.graphics.drawable.LayerDrawable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import com.teydralab.autark.android.R;

final class CameraBar extends FrameLayout {
    interface Hands {
        void flash();
        void timer();
        void shape();
        void size();
        void light(int steps);
        void tone();
        void scene();
        void grid();
        void mode();
        void lens();
        void zoom(float to);
    }

    /** The least preview the rows fit on: five buttons beside each other, three rows. */
    static final int LEAST_WIDTH_DP = 236, LEAST_HEIGHT_DP = 150;
    private static final int KNOB_DP = 40, STEP_DP = 34, GAP_DP = 4, EDGE_DP = 8;
    private static final int ON = Color.rgb(255, 213, 79);

    private final Hands hands;
    private final LinearLayout second, steps;
    private final TextView clock, flash, timer, shape, size, more, light, tone, scene, grid, mode, lens;
    private final SeekBar slider;
    private CameraSettings set;
    private CameraSettings.Lens can;
    private boolean running, sliding;
    private float zoom = 1f;

    CameraBar(Context context, Hands hands) {
        super(context);
        this.hands = hands;
        LinearLayout top = row();
        clock = new TextView(context);
        clock.setTextColor(Color.WHITE);
        clock.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 14);
        clock.setPadding(dp(10), dp(4), dp(10), dp(4));
        clock.setBackground(round(dp(14)));
        clock.setVisibility(GONE);
        top.addView(clock);
        flash = knob(top, R.id.autark_action_flash, hands::flash);
        timer = knob(top, R.id.autark_action_timer, hands::timer);
        shape = knob(top, R.id.autark_action_shape, hands::shape);
        size = knob(top, R.id.autark_action_size, hands::size);
        more = knob(top, R.id.autark_action_camera_settings, this::toggleSecond);
        second = row();
        light = knob(second, R.id.autark_action_brightness, this::toggleSlider);
        slider = new SeekBar(context);
        slider.setProgressTintList(ColorStateList.valueOf(Color.WHITE));
        slider.setProgressBackgroundTintList(ColorStateList.valueOf(Color.WHITE));
        slider.setThumbTintList(ColorStateList.valueOf(Color.WHITE));
        slider.setContentDescription("Brightness");
        slider.setBackground(round(dp(KNOB_DP) / 2));
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int progress, boolean byHand) { if (byHand && can != null) hands.light(can.lightMin + progress); }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {}
        });
        second.addView(slider, new LinearLayout.LayoutParams(0, dp(KNOB_DP), 1));
        tone = knob(second, R.id.autark_action_white_balance, hands::tone);
        scene = knob(second, R.id.autark_action_scene, hands::scene);
        grid = knob(second, R.id.autark_action_grid, hands::grid);
        second.setVisibility(GONE);
        LinearLayout above = new LinearLayout(context);
        above.setOrientation(LinearLayout.VERTICAL);
        above.addView(top, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout.LayoutParams secondAt = new LinearLayout.LayoutParams(-1, -2);
        secondAt.topMargin = dp(GAP_DP);
        above.addView(second, secondAt);
        LayoutParams aboveAt = new LayoutParams(-1, -2, Gravity.TOP);
        aboveAt.setMargins(dp(EDGE_DP), dp(EDGE_DP), dp(EDGE_DP), 0);
        addView(above, aboveAt);

        FrameLayout below = new FrameLayout(context);
        mode = knob(null, R.id.autark_action_record_video, hands::mode);
        lens = knob(null, R.id.autark_action_switch_camera, hands::lens);
        below.addView(mode, new LayoutParams(dp(KNOB_DP), dp(KNOB_DP), Gravity.START | Gravity.CENTER_VERTICAL));
        below.addView(lens, new LayoutParams(dp(KNOB_DP), dp(KNOB_DP), Gravity.END | Gravity.CENTER_VERTICAL));
        steps = row();
        below.addView(steps, new LayoutParams(-2, -2, Gravity.CENTER));
        LayoutParams belowAt = new LayoutParams(-1, -2, Gravity.BOTTOM);
        belowAt.setMargins(dp(EDGE_DP), 0, dp(EDGE_DP), dp(EDGE_DP));
        addView(below, belowAt);
    }

    /** Everything as it stands now, for the lens in use; `running`: a video records. */
    void show(CameraSettings set, CameraSettings.Lens can, float zoom, boolean running) {
        this.set = set;
        this.can = can;
        this.running = running;
        this.zoom = zoom;
        boolean lit = !BubbleMedia.FLASH_OFF.equals(set.flash);
        put(flash, can.flash, BubbleMedia.FLASH_ON.equals(set.flash) ? R.drawable.ic_todo_flash : lit ? R.drawable.ic_todo_flash_auto : R.drawable.ic_todo_flash_off,
                null, "Flash " + set.flash, lit);
        put(timer, !running, set.timer == 0 ? R.drawable.ic_todo_timer : 0, set.timer + "s", set.timer == 0 ? "Timer off" : "Timer " + set.timer + " seconds", set.timer > 0);
        put(shape, !running && !set.video, 0, CameraSettings.shapeSays(set.shape()), "Shape " + CameraSettings.shapeSays(set.shape()), set.shape() != CameraSettings.FOUR_THREE);
        String large = set.big ? can.large : can.usual;
        put(size, !running && CameraSettings.choosesSize(can), 0, large, "Size " + large, set.big);
        boolean changed = set.light != 0 || set.tone != CameraSettings.TONE_AUTO || set.scene != CameraSettings.SCENE_OFF || set.grid;
        put(more, true, R.drawable.ic_todo_tune, null, "More camera settings", changed);
        put(mode, !running, set.video ? R.drawable.ic_todo_camera : R.drawable.ic_todo_video, null, set.video ? "Photo" : "Video", false);
        put(lens, !running && can.both, R.drawable.ic_todo_switch_camera, null, "Switch camera", false);
        showSecond();
        showSteps();
    }

    /** The second row: every extra setting, or the brightness with its slider. */
    private void showSecond() {
        boolean lights = CameraSettings.choosesLight(can);
        if (!lights) sliding = false;
        put(light, lights, R.drawable.ic_todo_light, null, "Brightness", set.light != 0);
        slider.setVisibility(sliding ? VISIBLE : GONE);
        if (sliding) {
            slider.setMax(can.lightMax - can.lightMin);
            slider.setProgress(set.light - can.lightMin);
        }
        put(tone, !sliding && !running && CameraSettings.choosesTone(can), toneIcon(set.tone), "WB", "White balance " + toneSays(set.tone), set.tone != CameraSettings.TONE_AUTO);
        boolean night = set.scene == CameraSettings.SCENE_NIGHT || set.scene == CameraSettings.SCENE_OFF && !CameraSettings.has(can.scenes, CameraSettings.SCENE_HDR);
        boolean on = set.scene != CameraSettings.SCENE_OFF;
        put(scene, !sliding && !set.video && CameraSettings.choosesScene(can), night ? R.drawable.ic_todo_night : 0, "HDR", (night ? "Night" : "HDR") + (on ? " on" : " off"), on);
        put(grid, !sliding, R.drawable.ic_todo_grid, null, set.grid ? "Grid on" : "Grid off", set.grid);
    }

    /** The zoom as it stands: the step it is at says it exactly (1.7×). */
    void zoom(float now) {
        zoom = now;
        showSteps();
    }

    private void showSteps() {
        if (can == null) return;
        float[] at = CameraSettings.steps(can.zoomMin, can.zoomMax);
        steps.setVisibility(at.length > 1 ? VISIBLE : GONE);
        while (steps.getChildCount() > at.length) steps.removeViewAt(at.length);
        int here = CameraSettings.stepAt(at, zoom);
        for (int i = 0; i < at.length; i++) {
            float to = at[i];
            TextView step = (TextView) steps.getChildAt(i);
            if (step == null) {
                step = knob(steps, NO_ID, () -> {});
                step.setLayoutParams(sized(STEP_DP));
            }
            step.setOnClickListener(v -> hands.zoom(to));
            String says = CameraSettings.zoomSays(i == here ? zoom : to);
            put(step, true, 0, i == here ? says : says.substring(0, says.length() - 1), "Zoom " + says, i == here);
        }
    }

    /** The running video's time, or null. */
    void clock(String time) {
        clock.setVisibility(time == null ? GONE : VISIBLE);
        if (time != null) clock.setText("● " + time);
    }

    private void toggleSecond() {
        boolean on = second.getVisibility() != VISIBLE;
        sliding = false;
        if (set != null) showSecond();
        second.setVisibility(on ? VISIBLE : GONE);
    }

    private void toggleSlider() {
        sliding = !sliding;
        if (set != null) showSecond();
    }

    private static int toneIcon(int tone) {
        return tone == CameraSettings.TONE_SUN ? R.drawable.ic_todo_sun : tone == CameraSettings.TONE_CLOUD ? R.drawable.ic_todo_cloud
                : tone == CameraSettings.TONE_BULB ? R.drawable.ic_todo_bulb : tone == CameraSettings.TONE_TUBE ? R.drawable.ic_todo_tube : 0;
    }

    private static String toneSays(int tone) {
        return tone == CameraSettings.TONE_SUN ? "daylight" : tone == CameraSettings.TONE_CLOUD ? "cloudy"
                : tone == CameraSettings.TONE_BULB ? "warm lamp" : tone == CameraSettings.TONE_TUBE ? "tube light" : "automatic";
    }

    // ------------------------------------------------------------------ its pieces

    private LinearLayout row() {
        LinearLayout row = new LinearLayout(getContext());
        row.setGravity(Gravity.CENTER);
        return row;
    }

    /** A round see-through button: a picture or a few letters (put). */
    private TextView knob(LinearLayout row, int id, Runnable action) {
        TextView knob = new TextView(getContext());
        knob.setId(id);
        knob.setGravity(Gravity.CENTER);
        knob.setIncludeFontPadding(false);
        knob.setSingleLine(true);
        knob.setTypeface(Typeface.DEFAULT_BOLD);
        knob.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12);
        knob.setOnClickListener(v -> action.run());
        if (row != null) row.addView(knob, sized(KNOB_DP));
        return knob;
    }

    private LinearLayout.LayoutParams sized(int sizeDp) {
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp));
        at.setMargins(dp(GAP_DP) / 2, 0, dp(GAP_DP) / 2, 0);
        return at;
    }

    private void put(TextView knob, boolean there, int icon, String words, String says, boolean on) {
        knob.setVisibility(there ? VISIBLE : GONE);
        if (!there) return;
        int colour = on ? ON : Color.WHITE;
        Drawable picture = icon == 0 ? null : getContext().getDrawable(icon);
        if (picture != null) picture.mutate().setTint(colour);
        // the picture stands in the background: a one-line text scrolls to its middle, and a foreground would go along, out of sight
        Drawable disc = round(knob.getLayoutParams().height / 2);
        knob.setBackground(picture == null ? disc : new LayerDrawable(new Drawable[] {disc, new InsetDrawable(picture, dp(9))}));
        knob.setText(picture == null ? words : "");
        knob.setTextColor(colour);
        knob.setContentDescription(says);
    }

    private GradientDrawable round(int radius) {
        GradientDrawable round = new GradientDrawable();
        round.setColor(Color.argb(110, 0, 0, 0));
        round.setCornerRadius(radius);
        return round;
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
