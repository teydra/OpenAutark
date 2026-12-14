// Owns: host checks that the bubble's open panel can be moved (feedback FCMWUW6A, 30.11.2026: "wenn das Fenster offen ist
// … dass ich das nicht herumschieben kann. Das heißt ich muss wirklich die Bubble herumschieben, nicht das größere
// Fenster"): TodoPlace.movePanel keeps the dragged panel whole on the screen, and, read from the sources (the touch needs
// Android), the panel's free areas and its head carry the drag, which only moves while the panel is open.
// Never: a device test (the finger on a phone checks the feel).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class PanelDragTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        check(TodoPlace.keyboardRoom(900, 48, 0) == 900, "floating keyboard leaves the panel free");
        check(TodoPlace.keyboardRoom(900, 48, 348) == 600, "docked keyboard includes the navigation bar only once");
        check(TodoPlace.keyboardRoom(240, 0, 360) == 1, "a transient oversized inset cannot give a negative height");
        int room = TodoPlace.keyboardRoom(700, 40, 340);
        check(TodoPlace.clamp(500, 220, room) == 180, "after resize the send row fits above the docked keyboard");
        int[] at = TodoPlace.movePanel(100, 300, -40.4f, 120.6f, 528, 400, 1080, 2400);
        check(at[0] == 60 && at[1] == 421, "follows the finger");
        at = TodoPlace.movePanel(100, 300, 900, 0, 528, 400, 1080, 2400);
        check(at[0] == 1080 - 528, "never past the right edge (moto g: cut off at the right)");
        at = TodoPlace.movePanel(100, 300, -500, -900, 528, 400, 1080, 2400);
        check(at[0] == 0 && at[1] == 0, "never past the left or top edge");
        at = TodoPlace.movePanel(0, 2000, 0, 900, 528, 400, 1080, 2400);
        check(at[1] == 2000, "never below the bottom");
        at = TodoPlace.movePanel(0, 0, 50, 50, 528, 400, 400, 300);
        check(at[0] == 0 && at[1] == 0, "a panel larger than the screen stays at the corner");

        String button = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java")), StandardCharsets.UTF_8);
        check(button.contains("view.setOnTouchListener(drag);") && button.contains("head.setOnTouchListener(drag);"), "the panel and its head carry the drag");
        check(button.contains("TodoPlace.movePanel("), "the drag moves through movePanel");
        check(button.contains("if (params == null || root == null || look != Look.PANEL) return false;"), "only the open panel moves");
        System.out.println("PanelDragTest: " + assertions + " assertions passed");
    }
}
