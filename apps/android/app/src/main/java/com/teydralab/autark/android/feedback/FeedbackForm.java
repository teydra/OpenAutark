// Owns: the native feedback form (CEO 18.12.2026: feedback works at once, also before or without a company; text and send go
// straight to our Firebase, no more logic) – for the screens with no page to open its form: a full-screen dialog over whatever
// shows, with the text (its draft stays on this phone), the screenshot of the screen it was opened from as a small picture the
// person can take off, and Send. The words are the page's form's (apps/desktop/src/ui/feedback/FeedbackPanel.tsx). Sent, it
// says so and closes; not sent, it says why – the report is kept and goes by itself (FeedbackSend).
// Never: needs a page, a link or a company, or takes a picture itself.
package com.teydralab.autark.android.feedback;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.teydralab.autark.android.AutarkLoader;
import com.teydralab.autark.android.pair.PairLook;
import java.io.ByteArrayOutputStream;

public final class FeedbackForm {
    private static final String JPEG = "data:image/jpeg;base64,";
    /** How long "Sent. Thank you." stays before the form closes. */
    private static final long THANKS_MS = 1_200;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static FeedbackForm open;

    private final Activity activity;
    private final PairLook look;
    private final String version, device;
    private final Dialog dialog;
    private final EditText field;
    private final TextView status, send;
    private final AutarkLoader busy;
    private final LinearLayout shot;
    private String image;
    private boolean sending, fitting;
    private Runnable closed;

    /** Opens the form, once. `report` (a crash's trace) or null goes below the draft; `picture`: a JPEG data URL or null; `agent`: the
     *  user agent's device group; `closed` runs when the person leaves the form. Main thread, the activity in front. */
    public static void open(Activity activity, String report, String picture, String version, String agent, Runnable closed) {
        if (open != null) return;
        if (report != null) {
            String draft = FeedbackSend.draft(activity).trim();
            FeedbackSend.keepDraft(activity, draft.isEmpty() ? report : draft + "\n\n" + report);
        }
        FeedbackForm form = new FeedbackForm(activity, version, FeedbackReport.device(version, agent), closed);
        if (picture != null) form.fit(picture);
        form.dialog.show();
        open = form;
    }

    public static boolean shown() { return open != null; }

    /** The activity goes: the form with it, the draft stays. */
    public static void close(Activity owner) {
        FeedbackForm form = open;
        if (form == null || form.activity != owner) return;
        form.closed = null;
        form.dialog.dismiss();
    }

    private FeedbackForm(Activity activity, String version, String device, Runnable closed) {
        this.activity = activity;
        this.look = new PairLook(activity);
        this.version = version;
        this.device = device;
        this.closed = closed;
        dialog = new Dialog(activity, look.dark ? android.R.style.Theme_DeviceDefault_NoActionBar : android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        field = new EditText(activity);
        send = look.primary("Send", this::send);
        status = line("", 15);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        busy = new AutarkLoader(activity, look.ink);
        busy.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO); // the line beside it says "Sending…"
        shot = new LinearLayout(activity);
        shot.setGravity(Gravity.CENTER_VERTICAL);
        fillField();

        LinearLayout words = new LinearLayout(activity);
        words.setOrientation(LinearLayout.VERTICAL);
        words.addView(field, PairLook.fill());
        words.addView(shot, look.spaced(12, 0));
        words.addView(line("Goes straight to the makers of Autark, as you see it here.", 13), look.spaced(8, 0));
        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(true);
        scroll.addView(words, new ScrollView.LayoutParams(-1, -2));
        LinearLayout.LayoutParams rest = PairLook.fill();
        rest.topMargin = look.dp(12);
        LinearLayout page = look.column(look.bg);
        page.addView(look.topRow(look.back(look.ink, dialog::dismiss), null), PairLook.row(look.dp(48)));
        TextView title = look.text("Feedback", 26, look.ink, true);
        title.setGravity(Gravity.START);
        page.addView(title, look.spaced(4, 0));
        page.addView(scroll, rest);
        LinearLayout state = new LinearLayout(activity);
        state.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams mark = new LinearLayout.LayoutParams(look.dp(28), look.dp(28));
        mark.setMarginEnd(look.dp(10));
        state.addView(busy, mark);
        state.addView(status, new LinearLayout.LayoutParams(0, -2, 1));
        page.addView(state, look.spaced(8, 0));
        page.addView(send, look.spaced(8, 56));

        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setContentView(page);
        dialog.setOnDismissListener(gone -> left());
        window(dialog.getWindow(), page);
        changed();
    }

    private TextView line(String words, float sp) {
        TextView view = look.text(words, sp, look.muted, false);
        view.setGravity(Gravity.START);
        return view;
    }

    private void fillField() {
        field.setHint("What is wrong, or what would be better?");
        field.setTextSize(17);
        field.setTextColor(look.ink);
        field.setHintTextColor(look.muted);
        field.setGravity(Gravity.TOP | Gravity.START);
        field.setMinHeight(look.dp(120));
        field.setPadding(look.dp(14), look.dp(12), look.dp(14), look.dp(12));
        field.setBackground(look.round(look.card, 12, look.line));
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        field.setFilters(new InputFilter[] { new InputFilter.LengthFilter(FeedbackReport.TEXT_MAX) });
        field.setText(FeedbackSend.draft(activity));
        field.setSelection(field.length());
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence before, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence now, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable now) {
                FeedbackSend.keepDraft(activity, now.toString());
                if (now.length() > 0) status.setText("");
                changed();
            }
        });
        field.requestFocus();
    }

    /** The whole screen in the form's tone, above the keyboard, clear of the bars and the cutout (as SystemBars does for the app). */
    @SuppressWarnings("deprecation")
    private void window(Window window, View page) {
        window.setBackgroundDrawable(new ColorDrawable(look.bg));
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        View decor = window.getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            int side = look.dp(24), top = look.dp(8), bottom = look.dp(24);
            page.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edge = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                view.setPadding(side + edge.left, top + edge.top, side + edge.right, bottom + edge.bottom);
                return WindowInsets.CONSUMED;
            });
            WindowInsetsController bars = decor.getWindowInsetsController();
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (bars != null) bars.setSystemBarsAppearance(look.dark ? 0 : light, light);
            return;
        }
        window.setStatusBarColor(look.bg);
        window.setNavigationBarColor(look.bg);
        if (!look.dark) decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }

    private void changed() {
        busy.setVisibility(sending ? View.VISIBLE : View.GONE);
        PairLook.enable(send, !sending && !fitting && !field.getText().toString().trim().isEmpty());
    }

    private void send() {
        sending = true;
        field.setEnabled(false);
        changed();
        status.setText("Sending…");
        FeedbackSend.submit(activity, field.getText().toString(), image, version, device, sent -> {
            sending = false;
            if (sent.safe) FeedbackSend.keepDraft(activity, ""); // also when the person left meanwhile: it is on its way
            if (open != this) return;
            field.setEnabled(true);
            if (sent.safe) { field.setText(""); picture(null, null); }
            changed();
            if (sent.error != null) { status.setText("Not sent – " + sent.error + (sent.safe ? "\nIt is kept on this phone and goes out by itself." : "")); return; }
            status.setText("Sent. Thank you.");
            MAIN.postDelayed(() -> { if (open == this && field.length() == 0) dialog.dismiss(); }, THANKS_MS);
        });
    }

    /** The picture made small enough to go along, on a thread of its own; Send waits that moment, so it never leaves without it. */
    private void fit(String taken) {
        fitting = true;
        changed();
        new Thread(() -> {
            String ready = taken;
            Bitmap full = null;
            try {
                byte[] bytes = Base64.decode(taken.substring(taken.indexOf(',') + 1), Base64.DEFAULT);
                full = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                for (float scale = 0.75f; full != null && !FeedbackReport.fits(ready) && scale > 0.2f; scale *= 0.75f) {
                    Bitmap less = Bitmap.createScaledBitmap(full, Math.round(full.getWidth() * scale), Math.round(full.getHeight() * scale), true);
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    less.compress(Bitmap.CompressFormat.JPEG, 82, out);
                    ready = JPEG + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                }
            } catch (RuntimeException | OutOfMemoryError none) {
                full = null; // the form goes without a screenshot
            }
            String goes = full != null && FeedbackReport.fits(ready) ? ready : null;
            Bitmap shows = full;
            MAIN.post(() -> { fitting = false; picture(goes, shows); changed(); });
        }, "feedback-picture").start();
    }

    private void picture(String goes, Bitmap shows) {
        image = goes;
        shot.removeAllViews();
        if (goes == null) return;
        ImageView small = new ImageView(activity);
        small.setImageBitmap(shows);
        small.setAdjustViewBounds(true);
        small.setBackground(look.round(look.card, 8, look.line));
        small.setClipToOutline(true);
        small.setContentDescription("Screenshot that goes along");
        shot.addView(small, new LinearLayout.LayoutParams(-2, look.dp(96)));
        shot.addView(look.quiet("Remove screenshot", look.link, () -> { if (!sending) picture(null, null); }), new LinearLayout.LayoutParams(-2, -2));
    }

    private void left() {
        if (open == this) open = null;
        Runnable then = closed;
        closed = null;
        if (then != null) then.run();
    }
}
