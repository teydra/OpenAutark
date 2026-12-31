// Shared caller identity and actions for Autark's compact and expanded native incoming-call surfaces.
package com.teydralab.autark.android;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

final class CallCard {
    static final int PANEL = 0xff241a15, MUTED = 0xffdfc5b7, ACCENT_TEXT = 0xffffa174;
    private CallCard() {}

    static final String LABEL = "AI call";

    /** What a declined ring says while the PC has not ended it. */
    static String declineLine(IncomingCalls.Decline state) {
        return state == IncomingCalls.Decline.SENDING ? "Declining…" : "Decline did not reach your PC. Tap Decline again.";
    }

    static View compact(MainActivity activity, CallNotice.Incoming in) {
        LinearLayout card = column(activity);
        card.setBackgroundColor(PANEL);
        card.setPadding(dp(activity, 16), dp(activity, 8), dp(activity, 16), dp(activity, 8));
        LinearLayout heading = new LinearLayout(activity);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        heading.addView(avatar(activity, in, 44));
        LinearLayout who = column(activity);
        LinearLayout.LayoutParams text = new LinearLayout.LayoutParams(0, -2, 1);
        text.setMarginStart(dp(activity, 12));
        heading.addView(who, text);
        who.addView(line(activity, LABEL, 13, ACCENT_TEXT, true));
        who.addView(shortLine(activity, in.caller.name, 17, Color.WHITE, true));
        if (!in.caller.role.isEmpty()) who.addView(shortLine(activity, in.caller.role, 13, MUTED, false));
        if (in.from != null) who.addView(shortLine(activity, in.from, 13, MUTED, false));
        Button expand = button(activity, "↗", PANEL, ACCENT_TEXT);
        expand.setMinWidth(dp(activity, 48));
        expand.setContentDescription("Open call screen");
        View.OnClickListener open = v -> activity.startActivity(CallScreen.intent(activity, in.ring.callId));
        expand.setOnClickListener(open);
        who.setOnClickListener(open);
        heading.addView(expand, new LinearLayout.LayoutParams(dp(activity, 48), dp(activity, 48)));
        card.addView(heading);
        IncomingCalls.Decline declining = CallNotice.declineOf(in.ring.callId);
        if (declining != IncomingCalls.Decline.NONE) card.addView(line(activity, declineLine(declining), 14, MUTED, false));
        if (declining == IncomingCalls.Decline.SENDING) return card;
        Button decline = button(activity, "Decline", 0xff432b21, Color.WHITE);
        decline.setOnClickListener(v -> CallNotice.decline(activity, in.ring.callId));
        Button accept = button(activity, "Accept", AppNotices.ORANGE, 0xff1a100c);
        accept.setOnClickListener(v -> activity.startActivity(CallNotice.acceptIntent(activity, in)));
        card.addView(actions(activity, decline, accept));
        return card;
    }

    private static TextView shortLine(Context ctx, String words, int size, int color, boolean bold) {
        TextView text = line(ctx, words, size, color, bold);
        text.setSingleLine(true);
        text.setEllipsize(TextUtils.TruncateAt.END);
        return text;
    }

    static LinearLayout actions(Context ctx, Button decline, Button accept) {
        LinearLayout row = new LinearLayout(ctx);
        LinearLayout.LayoutParams a = new LinearLayout.LayoutParams(0, -2, 1);
        a.setMarginEnd(dp(ctx, 8));
        row.addView(decline, a);
        row.addView(accept, new LinearLayout.LayoutParams(0, -2, 1));
        return row;
    }

    static LinearLayout column(Context ctx) {
        LinearLayout col = new LinearLayout(ctx);
        col.setOrientation(LinearLayout.VERTICAL);
        return col;
    }

    static View avatar(Context ctx, CallNotice.Incoming in, int size) {
        FrameLayout tile = new FrameLayout(ctx);
        tile.setLayoutParams(new LinearLayout.LayoutParams(dp(ctx, size), dp(ctx, size)));
        tile.setBackground(shape(ctx, 0xff562e1f, size / 3));
        tile.setClipToOutline(true);
        tile.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        if (in.avatar != null) {
            ImageView image = new ImageView(ctx);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setImageBitmap(in.avatar);
            tile.addView(image, new FrameLayout.LayoutParams(-1, -1));
        } else {
            TextView mark = line(ctx, in.caller.mark, size / 3, 0xffffd6c1, true);
            mark.setGravity(Gravity.CENTER);
            tile.addView(mark, new FrameLayout.LayoutParams(-1, -1));
        }
        return tile;
    }

    static TextView line(Context ctx, String words, int size, int color, boolean bold) {
        TextView text = new TextView(ctx);
        text.setText(words);
        text.setTextSize(size);
        text.setTextColor(color);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    static Button button(Context ctx, String words, int color, int ink) {
        Button button = new Button(ctx);
        button.setText(words);
        button.setAllCaps(false);
        button.setTextColor(ink);
        button.setMinHeight(dp(ctx, 48));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff), shape(ctx, color, 12), null));
        return button;
    }

    static int dp(Context ctx, int value) { return Math.round(value * ctx.getResources().getDisplayMetrics().density); }

    private static GradientDrawable shape(Context ctx, int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(ctx, radius));
        return shape;
    }
}
