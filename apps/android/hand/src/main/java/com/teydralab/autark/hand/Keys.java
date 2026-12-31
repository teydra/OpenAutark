// Owns: the field with the input focus, as a keyboard has it: for a field that does not take its text from accessibility. Android gives
// this to an accessibility service from 13 on, while its FLAG_INPUT_METHOD_EDITOR is set. Never: a keyboard, or what is typed.
package com.teydralab.autark.hand;

import android.accessibilityservice.InputMethod;
import android.annotation.TargetApi;
import android.os.Parcel;
import android.text.TextUtils;
import android.view.KeyEvent;

@TargetApi(33) final class Keys {
    private Keys() { }

    static void answer(Hand hand, int code, Parcel in, Parcel out) {
        InputMethod method = hand.getInputMethod();
        InputMethod.AccessibilityInputConnection field = method == null || !method.getCurrentInputStarted() ? null : method.getCurrentInputConnection();
        if (code == HandCode.EDITOR) { out.writeTypedObject(field == null ? null : method.getCurrentInputEditorInfo(), 0); return; }
        if (code == HandCode.AROUND) { out.writeTypedObject(field == null ? null : field.getSurroundingText(in.readInt(), in.readInt(), in.readInt()), 0); return; }
        out.writeInt(field == null ? 0 : 1);
        if (field == null) return;
        switch (code) {
            case HandCode.WRITE: field.commitText(TextUtils.CHAR_SEQUENCE_CREATOR.createFromParcel(in), in.readInt(), null); return;
            case HandCode.PRESS: field.sendKeyEvent(KeyEvent.CREATOR.createFromParcel(in)); return;
            case HandCode.EDITOR_ACTION: field.performEditorAction(in.readInt()); return;
            case HandCode.MENU_ACTION: field.performContextMenuAction(in.readInt()); return;
            case HandCode.SELECT: field.setSelection(in.readInt(), in.readInt()); return;
            case HandCode.DELETE: field.deleteSurroundingText(in.readInt(), in.readInt()); return;
            default: throw new IllegalArgumentException("unknown " + code);
        }
    }
}
