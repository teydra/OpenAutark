// Owns: executable checks that the Play install rule and the phone-use disclosure keep their promises, without a device:
// Play installs never self-update; the disclosure names what is read, where it goes, the password limit and the way out
// in both languages, that the person keeps using the phone while the AI works (owner 20.11.2026: no touch-pause), and
// the AI's ✓/✕ question, and the hint when the app's pull meets phone use off after an earlier agreement.
// Never: claims the screen shows (that needs a phone).
package com.teydralab.autark.android.phoneuse;

public final class DisclosureTest {
    private static int assertions;

    public static void main(String[] args) {
        check(com.teydralab.autark.android.InstallSourceProbe.selfUpdates(null));
        check(com.teydralab.autark.android.InstallSourceProbe.selfUpdates("com.google.android.packageinstaller"));
        check(!com.teydralab.autark.android.InstallSourceProbe.selfUpdates("com.android.vending"));
        {
            String body = DisclosureText.body();
            for (String needed : new String[] {"Accessibility Service", "screenshots", "password fields", "your own PC", "Teydra Lab", "background", "notification shade", "bank alerts", "AI model", "private content", "Pause", "Continue", "✕", "Accessibility", "keep using the phone", "next look", "✓"}) {
                check(body.contains(needed));
            }
            // Only what is checked: no claim about the microphone, the camera or a locked screen (owner 11.11.2026).
            for (String unchecked : new String[] {"microphone", "camera", "locked", "30 seconds", "5 seconds", "pauses at once"}) check(!body.contains(unchecked));
            check(!DisclosureText.title().isEmpty() && !DisclosureText.agree().isEmpty() && !DisclosureText.decline().isEmpty());
        }
        // S9 check 27.11.2026: the app's pull with phone use off never jumps away silently – the disclosure, or (agreed
        // before) a hint as the Accessibility settings open
        // The list shows the service's label, not the app's name: the add-on's, "Autark Control"
                check(DisclosureText.turnOn().contains("accessibility service") && DisclosureText.turnOn().contains("\"Autark Control\""));
        // Mika 27.11.2026: Samsung's One UI 2 (Android 10) holds the service at the bottom under "Installierte Dienste" – the
        // hint names it there; any other maker or Android keeps the general words rather than a name that may be wrong
        check(DisclosureText.section("Samsung", 29).equals("Installed services"));
        check(DisclosureText.section("Google", 29).isEmpty() && DisclosureText.section("samsung", 34).isEmpty() && DisclosureText.section(null, 29).isEmpty());
        String s9 = DisclosureText.turnOn(DisclosureText.section("samsung", 29));
        check(s9.contains("\"Installed services\"") && s9.contains("\"Autark Control\"") && s9.startsWith("The bubble needs the accessibility service"));
        check(DisclosureText.turnOn(DisclosureText.section("samsung", 29)).contains("\"Installed services\""));
        check(DisclosureText.turnOn("").equals(DisclosureText.turnOn()) && DisclosureText.turnOn(null).equals(DisclosureText.turnOn()));
        try {
            String base = System.getProperty("autark.android") + "/app/src/main/java/com/teydralab/autark/android/phoneuse/";
            String disclosure = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(base + "UseDisclosure.java")), java.nio.charset.StandardCharsets.UTF_8);
            String strings = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android") + "/hand/src/main/res/values/strings.xml")), java.nio.charset.StandardCharsets.UTF_8);
            check(strings.contains("<string name=\"label\" translatable=\"false\">" + DisclosureText.SERVICE + "</string>"));
            String pull = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(base + "BubblePull.java")), java.nio.charset.StandardCharsets.UTF_8);
            // Mika 27.11.2026: the settings are asked to scroll to Autark's own row (the service's flattened name)
            String open = disclosure.substring(disclosure.indexOf("private void openSettings()"));
            check(open.indexOf("Toast.makeText(") > 0 && open.contains("DisclosureText.turnOn(section)") && open.indexOf("Toast.makeText(") < open.indexOf("startActivity(settings)"));
            check(open.contains("HandKit.hands(this).flattenToString()") && open.contains("args.putString(\":settings:fragment_args_key\", row)")
                    && open.contains(".putExtra(\":settings:fragment_args_key\", row)") && open.contains(".putExtra(\":settings:show_fragment_args\", args)"));
            check(pull.contains("if (FloatBubble.button() == null && (service == null || !UseConsent.agreed(activity))) { enable(activity); return; }") && pull.contains("new Intent(activity, UseDisclosure.class)"));
            // task_244tjyzf (S9): buttons fixed below the scrolling text, the scroll bar always shown, the dot hides,
            // and agreeing asks for what is still missing alone
            check(disclosure.contains("screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1f));") && disclosure.contains("screen.addView(buttons,")
                    && disclosure.contains("go = button(buttons, true, this::go);") && !disclosure.contains("button(column,"));
            check(disclosure.contains("scroll.setScrollbarFadingEnabled(false);"));
            // 2.1.101 (Android 16): the heading lay under the clock; the screen makes room for the bars itself
            check(disclosure.contains("        clearOfBars(screen);") && disclosure.contains("view.setPadding(edge.left, edge.top, edge.right, edge.bottom);"));
            check(disclosure.contains("UseService.appFront(true);") && disclosure.contains("UseService.appFront(false);"));
            // 26.12.2026: open on an agents' screen it leaves the person's button as it is, on both ways
            check(disclosure.contains("overIt = getWindowManager().getDefaultDisplay().getDisplayId() == Display.DEFAULT_DISPLAY;") && disclosure.contains("if (overIt) UseService.appFront(true);") && disclosure.contains("if (overIt) UseService.appFront(false);"));
            String tap = disclosure.substring(disclosure.indexOf("case AGREE:"), disclosure.indexOf("case ALLOW:", disclosure.indexOf("case AGREE:")));
            int moon = tap.indexOf("AgentsHere.allowMoon(this)"), yes = tap.indexOf("UseConsent.agree(this);"), told = tap.indexOf("UseService.notifyChanged();"), fetch = tap.indexOf("if (step() == UseGuide.Step.GET) HandFetch.start(this);");
            check(moon > 0 && moon < yes && yes < told && told < fetch);
            // 24.12.2026: a switch whose thumb is pulled changes without a click, so what is saved follows the change
            String files = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(base + "FilesDisclosure.java")), java.nio.charset.StandardCharsets.UTF_8);
            check(files.contains("toggle.setOnCheckedChangeListener(") && !files.contains("toggle.setOnClickListener("));
            check(files.indexOf("toggle.setChecked(on);") > 0 && files.indexOf("toggle.setChecked(on);") < files.indexOf("toggle.setOnCheckedChangeListener("));
        } catch (java.io.IOException error) { throw new AssertionError(error); }
        System.out.println(assertions + " Play install-rule and disclosure assertions passed.");
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result " + assertions); }
}
