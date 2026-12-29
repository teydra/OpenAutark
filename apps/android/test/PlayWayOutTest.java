// Owns: a tripwire for a new way to an outside download in either Play build. PlayLinksTest checks the addresses at run time.
// Never: treats a comment as an offer, or reads the website-only sources.
package com.teydralab.autark.android;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Pattern;
import java.util.stream.Stream;

public final class PlayWayOutTest {
    private static final Pattern REVIEW = Pattern.compile(
            "openautark|metajarvis|teydralab\\.com|github\\.com/teydra|website|from (our|the) site|\\.apk\\b|ACTION_VIEW|android\\.intent\\.action\\.VIEW",
            Pattern.CASE_INSENSITIVE);

    public static void main(String[] args) throws Exception {
        Path src = Path.of(System.getProperty("autark.android"), "app/src");
        for (String flavor : new String[] {"main", "play", "playLite"}) {
            try (Stream<Path> files = Files.walk(src.resolve(flavor))) {
                for (Path file : (Iterable<Path>) files.filter(Files::isRegularFile)::iterator) {
                    if (!file.toString().matches(".*\\.(java|kt|xml|html|js|json|txt|properties)$")) continue;
                    String source = Files.readString(file).replaceAll("(?s)<!--.*?-->|/\\*.*?\\*/", "");
                    for (String raw : source.split("\\R")) {
                        String line = raw.trim();
                        if (line.startsWith("//") || !REVIEW.matcher(line).find()) continue;
                        if (!allowed(file.getFileName().toString(), line))
                            throw new AssertionError("Review this route out of Google Play: " + file + ": " + line);
                    }
                }
            }
        }
        Path app = src.resolve("main/java/com/teydralab/autark/android");
        require(app, "NativePort.java", "if (PhoneUseUpgrade.offered(activity)) status.put(\"fullVersion\", true);");
        require(app, "PhoneUseUpgrade.java", "return SelfUpdate.BUILT && !UseConsent.available(context);");
        require(app, "PhoneUseUpgrade.java", "if (!offered(activity) || activity.isFinishing()) return;");
        require(app, "MainActivity.java", "void fullVersion() { PhoneUseUpgrade.begin(");
        require(app, "OutsideLink.java", "PlayLinks.of(address.toString())");
        System.out.println("PlayWayOutTest OK");
    }

    private static void require(Path app, String file, String text) throws Exception {
        if (!Files.readString(app.resolve(file)).contains(text)) throw new AssertionError(file + " needs " + text);
    }

    private static boolean allowed(String file, String line) {
        switch (file) {
            // Inbound App Links and shortcuts, the QR formats and the return from sign-in, not pages we open.
            case "AndroidManifest.xml": return line.equals("<action android:name=\"android.intent.action.VIEW\" />")
                    || line.contains("android:host=\"openautark.com\" android:pathPrefix=\"/pair\"");
            case "shortcuts.xml": return line.startsWith("<intent android:action=\"android.intent.action.VIEW\" android:targetPackage=");
            case "ScanCode.java": return line.equals("private static final String START = \"https://openautark.com/my-id/#id1.\";"); // local QR text, never opened
            // The QR code and copied link of pairing without our server: read as text by the other device, never opened.
            case "Qr.java": return line.equals("public static final String START = \"https://openautark.com/my-id/#id2.\";");
            case "PairTarget.java": return line.equals("public static final String QR = \"https://openautark.com/my-id/#id2.\";");
            case "ConnectionAddress.java": return line.equals("private static final String MY_ID_CODE = \"https://openautark.com/my-id/#id1.\";") // reject this QR at company join
                    || line.matches("static final String (META_|OLD_)?PAIR_LINK = \"https://(openautark\\.com|metajarvis\\.teydralab\\.com/autark)/pair/?#\";");
            case "PhoneSignIn.java": return line.contains("intent://openautark.com/pair#Intent;scheme=https;package=")
                    || line.contains("Intent any = new Intent(Intent.ACTION_VIEW, Uri.parse(\"https://www.example.com/\"))"); // browser lookup only
            // The one web gate, a local content URI and Google Play's WebView listing.
            case "PlayLinks.java": return line.startsWith("private static final String SITE = ") || line.contains("host.equals(") || line.contains("at.get(1).equals(");
            case "OutsideLink.java": return line.contains("new Intent(Intent.ACTION_VIEW,");
            case "PhoneDownloads.java": return line.contains("Intent.ACTION_VIEW).setDataAndType(kept.uri, type)");
            case "WebViewScreen.java": return line.contains("Intent.ACTION_VIEW, Uri.parse(\"market://details?id=\" + provider)");
            // Internal feed validation (not used by Play) and the WebView's interface files, not user-facing links.
            case "UpdateRelease.java": return line.endsWith("BASE = \"https://github.com/teydra/OpenAutark/\";")
                    || line.contains("!url.endsWith(\"/autark-android-lite.apk\")");
            case "UiUpdate.java": return line.endsWith("BASE = \"https://github.com/teydra/OpenAutark/releases/latest/download/\";");
            default: return false;
        }
    }
}
