// Owns: the fields for digits, large and centred on the number keyboard: level 2b's one input "Enter a code" – a Company ID
// or My ID (identity-sync P5), 9 digits, grouped 3-3-3 while typing ("482 913 071"), where a pasted number of nine digits takes the place of all others and a pasted text that is no number, or has too many digits for the room left, goes to link as it is, so no digits are picked out of it – and level 7's four digits from the other
// device, which only typing fills (no paste, no text set by a service). Each is cut at its length, its button is enabled
// exactly there and the keyboard's Go does the same. Never: autofill, saved state, or any text that is not digits and the group spaces.
package com.teydralab.autark.android.pair;

import android.os.Bundle;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.text.method.DigitsKeyListener;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.TextView;
import com.teydralab.autark.android.ConnectionAddress;
import java.util.Arrays;
import java.util.function.Consumer;

final class CodeField {
    private CodeField() {}

    /** The field with value filled in; connect is enabled at 9 digits; edited runs after each change; link gets a pasted text that is no number or does not fit: a pair link or anything else. */
    static EditText create(PairLook look, String value, TextView connect, Runnable go, Runnable edited, Consumer<String> link) {
        EditText field = digits(look, 9, "000 000 000", connect, go, edited);
        InputFilter[] own = field.getFilters(), all = Arrays.copyOf(own, own.length + 1);
        all[own.length] = (source, start, end, into, from, to) -> { // before the key listener, which leaves only the digits
            String text = source.subSequence(start, end).toString();
            if (text.length() < 2) return null; // typed
            if (ConnectionAddress.fits(text, into.toString(), from, to)) return null; // also what setText and the grouping below put in
            String number = ConnectionAddress.number(text);
            field.post(() -> { if (number != null && number.length() == 9) { field.setText(number); field.setSelection(field.length()); } else link.accept(text); });
            return "";
        };
        field.setFilters(all);
        field.setText(value);
        return field;
    }

    /** Empty, for the four digits the other device shows; next is enabled at 4 digits. */
    static EditText four(PairLook look, TextView next, Runnable go, Runnable edited) {
        EditText field = digits(look, 4, "0000", next, go, edited);
        field.setLongClickable(false); // the paste menu
        field.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public boolean performAccessibilityAction(View host, int action, Bundle values) {
                return action != AccessibilityNodeInfo.ACTION_SET_TEXT && action != AccessibilityNodeInfo.ACTION_PASTE && super.performAccessibilityAction(host, action, values);
            }
        });
        return field;
    }

    private static EditText digits(PairLook look, int count, String hint, TextView button, Runnable go, Runnable edited) {
        EditText field = new EditText(look.activity);
        field.setKeyListener(DigitsKeyListener.getInstance("0123456789 "));
        field.setRawInputType(InputType.TYPE_CLASS_NUMBER);
        field.setSingleLine(true);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setSaveEnabled(false);
        field.setTextSize(30);
        field.setLetterSpacing(0.08f);
        field.setTextColor(look.ink);
        field.setHintTextColor(look.line);
        field.setHint(hint);
        field.setGravity(Gravity.CENTER);
        field.setBackground(look.round(look.card, 16, look.line));
        field.setImeOptions(EditorInfo.IME_ACTION_GO);
        PairLook.enable(button, false);
        field.addTextChangedListener(new TextWatcher() {
            private boolean busy;
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable text) {
                if (busy) return;
                String numbers = text.toString().replaceAll("\\D", "");
                if (numbers.length() > count) numbers = numbers.substring(0, count);
                String grouped = count == 4 ? numbers : numbers.replaceAll("(\\d{3})(?=\\d)", "$1 ");
                if (!grouped.equals(text.toString())) { busy = true; text.replace(0, text.length(), grouped); busy = false; field.setSelection(text.length()); }
                PairLook.enable(button, numbers.length() == count);
                edited.run();
            }
        });
        field.setOnEditorActionListener((view, action, event) -> { if (button.isEnabled()) go.run(); return true; });
        return field;
    }
}
