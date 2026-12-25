// THROWAWAY: what the bubble shows and which takes began, for an empty emulator only.
package com.teydralab.autark.android.phoneuse;

import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inspector.WindowInspector;
import android.widget.TextView;
import java.io.PrintWriter;
import com.teydralab.autark.android.relay.Json;

public final class Proof {
    private Proof() { }
    static final java.util.List<String> events = new java.util.concurrent.CopyOnWriteArrayList<>();
    static void event(String type, Object value) { events.add("EVENT " + Json.write(Json.map("kind", type, "data", value))); }

    static void dump(UseService service, PrintWriter out, String[] args) {
        for (String line : events) out.println(line);

        for (View root : WindowInspector.getGlobalWindowViews()) {
            int[] at = new int[2];
            root.getLocationOnScreen(at);
            android.graphics.Rect frame = new android.graphics.Rect();
            root.getWindowVisibleDisplayFrame(frame);
            WindowManager.LayoutParams how = root.getLayoutParams() instanceof WindowManager.LayoutParams ? (WindowManager.LayoutParams) root.getLayoutParams() : null;
            out.println("ROOT " + root.getClass().getSimpleName() + " at=" + at[0] + "," + at[1] + " size=" + root.getWidth() + "x" + root.getHeight()
                    + " shown=" + root.isShown() + " focus=" + root.hasWindowFocus() + " alpha=" + root.getAlpha() + " frame=" + frame.toShortString().replace(' ', '_')
                    + (how == null ? "" : " type=" + how.type + " flags=0x" + Integer.toHexString(how.flags) + " title=" + String.valueOf(how.getTitle()).replace(' ', '_')));
            if (root.isShown()) walk(root, out);
        }
    }

    private static void walk(View view, PrintWriter out) {
        String text = view instanceof TextView ? String.valueOf(((TextView) view).getText()) : null;
        CharSequence says = view.getContentDescription();
        if (view.isShown() && (text != null && !text.isEmpty() || says != null || view instanceof TextView && ((TextView) view).getHint() != null)) {
            int[] at = new int[2];
            view.getLocationOnScreen(at);
            StringBuilder line = new StringBuilder("VIEW ").append(view.getClass().getSimpleName().isEmpty() ? "anonymous" : view.getClass().getSimpleName())
                    .append(" at=").append(at[0]).append(',').append(at[1]).append(" size=").append(view.getWidth()).append('x').append(view.getHeight());
            if (view instanceof TextView) {
                TextView words = (TextView) view;
                line.append(" sel=").append(words.getSelectionStart()).append(',').append(words.getSelectionEnd()).append(" focused=").append(view.isFocused());
            }
            if (view instanceof TextView && ((TextView) view).getHint() != null) line.append(" hinted=1");
            line.append(" desc=").append(quote(says)).append(" text=").append(quote(text));
            out.println(line);
        }
        if (view instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) walk(((ViewGroup) view).getChildAt(i), out);
    }

    private static String quote(CharSequence text) { return text == null ? "-" : "\"" + text.toString().replace("\n", "\\n") + "\""; }

}
