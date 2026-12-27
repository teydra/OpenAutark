// Owns: the cards at the top of the open bubble: the first "Hey Autark" hint (HeyHint) and the meetings that start soon
// (SoonMeetings). Empty, it takes no room. Never: takes the focus, the microphone or a running take.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.List;

final class BubbleCards extends LinearLayout {
    private static final int CARD = Color.rgb(67, 70, 69), ACCENT = Color.rgb(255, 122, 48);

    interface Join { void join(SoonMeetings.Meeting meeting); }

    private final LinearLayout hint, meetings;

    BubbleCards(Context context) {
        super(context);
        setOrientation(VERTICAL);
        setPadding(dp(4), 0, dp(4), 0);
        hint = card();
        meetings = card();
    }

    boolean hinting() { return hint.getVisibility() == VISIBLE; }

    void showHint(boolean german, Runnable tapped) {
        hint.removeAllViews();
        hint.addView(text(HeyHint.title(german), 13, Color.WHITE));
        for (String line : HeyHint.lines(german)) hint.addView(text("• " + line, 12, Color.argb(225, 255, 255, 255)));
        TextView done = text(HeyHint.done(german), 13, ACCENT);
        done.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        done.setMinHeight(dp(36));
        done.setOnClickListener((v) -> tapped.run());
        hint.addView(done, new LayoutParams(-1, -2));
        hint.setVisibility(VISIBLE);
    }

    void hideHint() { hint.setVisibility(GONE); }

    /** One row a meeting: its title, when, and Join; the whole row is the button. */
    void showMeetings(List<SoonMeetings.Meeting> list, long now, boolean german, Join join) {
        meetings.removeAllViews();
        for (SoonMeetings.Meeting meeting : list) {
            LinearLayout row = new LinearLayout(getContext());
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(dp(40));
            TextView title = text(meeting.title + " · " + SoonMeetings.when(meeting, now, german), 12, Color.WHITE);
            title.setSingleLine(true);
            title.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(title, new LayoutParams(0, -2, 1));
            TextView button = text(SoonMeetings.join(german), 13, ACCENT);
            button.setPadding(dp(8), 0, 0, 0);
            row.addView(button);
            row.setContentDescription(SoonMeetings.join(german) + ": " + meeting.title);
            row.setOnClickListener((v) -> join.join(meeting));
            meetings.addView(row, new LayoutParams(-1, -2));
        }
        meetings.setVisibility(list.isEmpty() ? GONE : VISIBLE);
    }

    void hideMeetings() { meetings.setVisibility(View.GONE); }

    private LinearLayout card() {
        LinearLayout card = new LinearLayout(getContext());
        card.setOrientation(VERTICAL);
        card.setPadding(dp(10), dp(6), dp(10), dp(4));
        GradientDrawable ground = new GradientDrawable();
        ground.setColor(CARD);
        ground.setCornerRadius(dp(12));
        card.setBackground(ground);
        card.setVisibility(GONE);
        LayoutParams at = new LayoutParams(-1, -2);
        at.topMargin = dp(4);
        addView(card, at);
        return card;
    }

    private TextView text(String words, int sp, int color) {
        TextView view = new TextView(getContext());
        view.setText(words);
        view.setTextSize(sp);
        view.setTextColor(color);
        view.setPadding(0, dp(1), 0, dp(1));
        return view;
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
