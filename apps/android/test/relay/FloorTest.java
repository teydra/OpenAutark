// Floor hint 0.3.29 (task_vmdqwmrz): the PC's floor frame {t:'floor', need, app} (runtime/devices/rendezvous/phone.ts)
// read by the app (PhoneFloor) and the words its connection line shows; any other message is no floor, an unreadable
// version is left out.
// Owns: these assertions only. Never: a channel or a phone.
package com.teydralab.autark.android.relay;

public final class FloorTest {
    private static int assertions;

    public static void main(String[] args) {
        PhoneFloor floor = PhoneFloor.heard(Json.object("{\"t\":\"floor\",\"need\":3,\"app\":\"0.3.29\"}"), "fp1", "Office-PC");
        check(floor != null && floor.appOld, "the floor frame: this app is too old");
        check("This app is older than Office-PC (Autark 0.3.29) – update it".equals(floor.text()), floor.text());
        check("fp1".equals(floor.fingerprint) && "0.3.29".equals(floor.app), "its PC and version");
        PhoneFloor odd = PhoneFloor.heard(Json.object("{\"t\":\"floor\",\"need\":4,\"app\":\"<b>bad</b>\"}"), "fp1", "Office-PC");
        check(odd != null && odd.app == null && "This app is older than Office-PC – update it".equals(odd.text()), "an unreadable version is left out");
        check(PhoneFloor.heard(Json.object("{\"t\":\"enrolled\"}"), "fp1", "Office-PC") == null, "any other frame is no floor");
        check(PhoneFloor.heard(Json.object("{\"id\":1,\"result\":{}}"), "fp1", "Office-PC") == null, "an answer is no floor");
        PhoneFloor old = PhoneFloor.pcOld("fp2", "Tower");
        check(!old.appOld && "Update Autark on Tower – it is older than this app.".equals(old.text()), "a PC below this app's protocol");
        System.out.println(assertions + " floor assertions passed.");
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
