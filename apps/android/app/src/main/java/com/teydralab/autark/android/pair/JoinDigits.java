// Owns: the page that stands while this phone asks to join a company and any of its devices may answer (level 3 of PairScreens, which
// puts it on the screen): four large digits and where to type them, what to check when nobody shows the request there, and small below
// what a device with an older version needs instead – its eight digits, or a field for the four that the oldest ones show themselves
// (CodeCheck). Once a device proved the digits or the QR code, only "now press Accept" is left. The digits stay in place whatever an
// older device does, so the person can turn to any device. Main thread; the words of a request are in relay/CodeWords.
// Never: pairs, keeps a code after its page, or logs one.
package com.teydralab.autark.android.pair;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.teydralab.autark.android.AutarkLoader;
import com.teydralab.autark.android.relay.CodeCheck;
import com.teydralab.autark.android.relay.CodeWords;

final class JoinDigits {
    static final String OWN = "Does the other device show a code instead?";
    static final String OWN_HELP = "An older version does. Type its 4 digits here.";
    final LinearLayout page;
    private final PairLook look;
    private final TextView title, hint, digits, nobody, older, status;
    private final LinearLayout own;
    private final EditText field;
    private CodeCheck check;

    /** `number`: the Company ID that was asked for, "" when the code named the device itself. */
    JoinDigits(PairLook look, String number, Runnable cancel) {
        this.look = look;
        page = look.column(look.bg);
        page.setKeepScreenOn(true); // the person is at the other device
        page.addView(new View(look.activity), PairLook.row(look.dp(24)));
        page.addView(new View(look.activity), PairLook.fill());
        page.addView(new AutarkLoader(look.activity, look.ink), look.centred(56));
        title = look.text(CodeWords.TYPE_THESE, 24, look.ink, true);
        title.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        page.addView(title, look.spaced(16, 0));
        hint = look.text(CodeWords.WHERE, 15, look.muted, false);
        page.addView(hint, look.spaced(8, 0));
        digits = look.text("", 56, look.ink, true);
        digits.setMaxLines(1);
        digits.setAutoSizeTextTypeUniformWithConfiguration(28, 56, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        page.addView(digits, look.spaced(16, 80));
        nobody = look.text(CodeWords.nobody(number), 14, look.muted, false);
        page.addView(nobody, look.spaced(16, 0));
        older = look.text("", 14, look.ink, false);
        page.addView(older, look.spaced(16, 0));

        own = new LinearLayout(look.activity);
        own.setOrientation(LinearLayout.VERTICAL);
        TextView question = look.text(OWN, 15, look.ink, true);
        own.addView(question, look.spaced(24, 0));
        own.addView(look.text(OWN_HELP, 14, look.muted, false), look.spaced(4, 0));
        status = look.text("", 14, look.ink, false);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        own.addView(status, look.spaced(4, 0));
        TextView next = look.primary("Continue", this::typed);
        field = CodeField.four(look, next, this::typed, () -> status.setText(""));
        field.setId(View.generateViewId());
        question.setLabelFor(field.getId());
        own.addView(field, look.spaced(4, 64));
        own.addView(next, look.spaced(8, 56));
        page.addView(own, PairLook.row(-2));

        page.addView(new View(look.activity), PairLook.fill());
        page.addView(look.quiet("Cancel", look.link, cancel), look.spaced(16, 0));
        for (View later : new View[] { digits, nobody, older, own }) later.setVisibility(View.GONE);
    }

    void digits(String four) {
        digits.setText(CodeWords.spaced(four));
        digits.setVisibility(View.VISIBLE);
        nobody.setVisibility(View.VISIBLE);
    }

    /** What an older device that took the request up asks for; null: it is over there. */
    void older(String eight) {
        older.setText(eight == null ? "" : CodeWords.older(eight));
        older.setVisibility(eight == null ? View.GONE : View.VISIBLE);
        if (eight == null) own(null);
    }

    /** One of the oldest devices shows four digits of its own; null: no more. */
    void own(CodeCheck of) {
        check = of;
        field.setText("");
        field.setEnabled(of != null);
        status.setText("");
        own.setVisibility(of == null ? View.GONE : View.VISIBLE);
    }

    /** A device proved the digits, or with `scanned` the QR code: nothing is left to type. */
    void right(boolean scanned) {
        older(null);
        digits.setVisibility(View.GONE);
        nobody.setVisibility(View.GONE);
        title.setText(scanned ? CodeWords.FITS : CodeWords.RIGHT);
        hint.setText(CodeWords.ACCEPT);
    }

    private void typed() {
        CodeCheck of = check;
        if (of == null) return;
        CodeCheck.Answer answer = of.type(field.getText().toString());
        if (answer == CodeCheck.Answer.SAME) { own(null); return; } // PairScreens.joining() follows
        field.setText("");
        if (answer == CodeCheck.Answer.AGAIN) { status.setText(CodeCheck.AGAIN); return; }
        field.setEnabled(false); // PairScreens.failed() follows with the reason
        if (of.failed()) status.setText(CodeCheck.ENDED);
    }
}
