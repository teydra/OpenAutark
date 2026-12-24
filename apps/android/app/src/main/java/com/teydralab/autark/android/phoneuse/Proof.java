// Synthetic transcripts and desktop replies, on an empty emulator only.
package com.teydralab.autark.android.phoneuse;

import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inspector.WindowInspector;
import android.widget.TextView;
import java.io.PrintWriter;
import java.util.Map;
import com.teydralab.autark.android.relay.Json;

public final class Proof {
    private Proof() { }
    static volatile String mode = "";
    static final java.util.List<String> events = new java.util.concurrent.CopyOnWriteArrayList<>();
    static void event(String type, Object value) { events.add("EVENT " + Json.write(Json.map("kind", type, "data", value))); }

    static void shot(String what) { event("shot", android.os.SystemClock.elapsedRealtime() % 1_000_000 + " " + what); }

    static MicSource silent() {
        return new MicSource() {
            @Override public boolean start(Sink sink, Runnable lost) { return true; }
            @Override public void stop() { }
        };
    }

    static String transcript() {
        if (mode.endsWith("Alone")) return "Send it to Tasks.";
        if (mode.equals("micSavedTasks")) return "Buy milk. Send to tasks.";
        if (mode.endsWith("Call")) return "Check the blue folder. Call Manager";
        if (mode.endsWith("Plain")) return "Check the blue folder. Send it";
        return "Check the blue folder. Send to tasks";
    }

    static Object answer(String method, Map<String, Object> params) {
        if ("calls.said".equals(method)) {
            event("read", params);
            boolean mic = Boolean.TRUE.equals(params.get("closingOnly"));
            if (!transcript().equals(params.get("words"))) return Json.map("kind", "more");
            String prefix = mode.endsWith("Alone") ? "" : mode.equals("micSavedTasks") ? "Buy milk." : "Check the blue folder.";
            Map<String, Object> action = mode.endsWith("Call")
                ? Json.map("kind", "call", "conversationId", "test.manager", "name", "Manager", "text", prefix)
                : Json.map("kind", mic ? "send" : "note", "text", prefix);
            if (!mode.endsWith("Call") && !mode.endsWith("Plain")) action.put("tasks", true);
            if (mic) action.put("closing", true);
            else if (!mode.endsWith("Call")) action.put("done", true);
            if (mode.contains("Late")) android.os.SystemClock.sleep(2200);
            event("reply", action);
            return action;
        }
        if ("files.uploadChunk".equals(method)) {
            if (Boolean.TRUE.equals(params.get("final"))) event("uploaded", params.get("name"));
            return Json.map("id", "test-" + params.get("name"));
        }
        if ("tasks.addLine".equals(method) || "messages.send".equals(method)) {
            shot("SENT " + method);
            event(method, params);
        }
        if ("messages.list".equals(method) || "chats.list".equals(method)) return java.util.Collections.emptyList();
        return Json.map();
    }

    static void dump(UseService service, PrintWriter out, String[] args) {
        if (args != null && args.length > 1 && "exercise".equals(args[0])) {
            service.proofTodo().exercise(args[1]);
        }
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
