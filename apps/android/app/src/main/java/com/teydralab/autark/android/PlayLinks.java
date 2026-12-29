// Owns: where a web link that leaves the app may lead in the edition from Google Play (host test PlayLinksTest). Google bills
// each install that comes through a link in the app to a download outside Play, and without its programme such a link can cost
// Autark its place there (Stanislaus 24.12.2026: none). So a link to an address of our own is judged here, in the installed app:
// the interface, an agent and a chat message all pass it, also an interface newer than the app. Terms and privacy open their plain
// twins without a download, a guest's meeting link stays, a pair link is for this app itself (its web page offers the
// downloads), and every other page of ours, the old address that forwards there and our repository become Autark's page in
// Google Play. A foreign address stays exactly as it is. The editions from the website do not ask (OutsideLink).
// Never: Android classes, a request, or an address in a log.
package com.teydralab.autark.android;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public final class PlayLinks {
    /** SAME: the address as it came. OTHER: `address` in its place. APP: `address` in this app. PLAY: Autark's page in Google Play. */
    public enum Way { SAME, OTHER, APP, PLAY }

    public static final class Answer {
        public final Way way;
        /** What opens; null with PLAY, whose page only Android's side can name. */
        public final String address;

        private Answer(Way way, String address) {
            this.way = way;
            this.address = address;
        }
    }

    private static final String SITE = "https://openautark.com/";

    private PlayLinks() {}

    /** Where `url` leads in the edition from Google Play. The address is read as a browser reads it, so no spelling slips past. */
    public static Answer of(String url) {
        String text = url == null ? "" : url.replaceAll("[\\t\\r\\n]", "").trim();
        Answer same = new Answer(Way.SAME, url);
        if (!text.regionMatches(true, 0, "https:", 0, 6) && !text.regionMatches(true, 0, "http:", 0, 5)) return same;
        String rest = text.substring(text.indexOf(':') + 1).replaceFirst("^[/\\\\]+", "");
        int end = first(rest, "/\\?#");
        String host = host(rest.substring(0, end));
        rest = rest.substring(end);
        int hash = rest.indexOf('#');
        String fragment = hash < 0 ? "" : rest.substring(hash);
        List<String> path = path(rest.substring(0, first(rest, "?#")));
        if (host.equals("metajarvis.teydralab.com")) { // the address before openautark.com: its pages forward there, its front page links there
            if (!path.isEmpty() && path.get(0).equals("autark")) path.remove(0);
        } else if (!host.equals("openautark.com") && !host.endsWith(".openautark.com")) {
            return repository(host, path) ? new Answer(Way.PLAY, null) : same;
        }
        String page = path.isEmpty() ? "" : path.get(0);
        if (page.equals("terms") || page.equals("privacy")) return new Answer(Way.OTHER, SITE + "legal/" + page + "/" + fragment);
        // Only the canonical pages are known to have no navigation. A lookalike or a missing subpage could show the site header.
        if (page.equals("legal") && path.size() == 2 && (path.get(1).equals("terms") || path.get(1).equals("privacy")))
            return canonical(url, SITE + "legal/" + path.get(1) + "/" + fragment);
        if (page.equals("meet") && path.size() == 1) {
            if ((SITE + "meet" + fragment).equals(url)) return same;
            return canonical(url, SITE + "meet/" + fragment);
        }
        if (page.equals("pair")) return new Answer(Way.APP, pair(fragment));
        return new Answer(Way.PLAY, null);
    }

    private static Answer canonical(String url, String target) {
        return new Answer(target.equals(url) ? Way.SAME : Way.OTHER, target);
    }

    /** The pair link this app answers to (ConnectionAddress.fromLink); without a whole code it only opens the app. */
    private static String pair(String fragment) {
        String code = ConnectionAddress.fromLink(ConnectionAddress.PAIR_LINK + decoded(fragment.replaceFirst("^#", "")));
        return code == null ? SITE + "pair" : ConnectionAddress.whole(code) ? code : ConnectionAddress.PAIR_LINK + code;
    }

    /** Our public repository, whose front page and releases offer the APK: by its page, its files, its API and its archives. */
    private static boolean repository(String host, List<String> path) {
        List<String> at = path;
        if (host.equals("api.github.com")) {
            if (!path.isEmpty() && path.get(0).equals("repos")) at = path.subList(1, path.size());
        } else if (!host.equals("github.com") && !host.equals("raw.githubusercontent.com") && !host.equals("codeload.github.com")) {
            return false;
        }
        if (at.isEmpty() || !at.get(0).equals("teydra")) return false;
        return at.size() == 1 || at.get(1).equals("openautark") || at.get(1).equals("openautark.git"); // the account's own page shows it first
    }

    private static String host(String authority) {
        String host = Normalizer.normalize(decoded(authority.substring(authority.lastIndexOf('@') + 1)), Normalizer.Form.NFKC);
        host = host.replace('\u3002', '.').toLowerCase(Locale.ROOT).replaceFirst(":\\d*$", "").replaceFirst("\\.+$", "");
        return host.startsWith("www.") ? host.substring(4) : host;
    }

    /** The path's parts: decoded, lower case, with "." and ".." followed. */
    private static List<String> path(String raw) {
        List<String> parts = new ArrayList<>();
        for (String part : decoded(raw).replace('\\', '/').toLowerCase(Locale.ROOT).split("/")) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (!part.equals("..")) parts.add(part);
            else if (!parts.isEmpty()) parts.remove(parts.size() - 1);
        }
        return parts;
    }

    private static int first(String text, String marks) {
        for (int i = 0; i < text.length(); i++) if (marks.indexOf(text.charAt(i)) >= 0) return i;
        return text.length();
    }

    /** Percent signs decoded once, as the server does; one that stands for nothing stays. */
    private static String decoded(String text) {
        if (text.indexOf('%') < 0) return text;
        byte[] raw = text.getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream out = new ByteArrayOutputStream(raw.length);
        for (int i = 0; i < raw.length; i++) {
            int high = raw[i] == '%' && i + 2 < raw.length ? Character.digit(raw[i + 1], 16) : -1;
            int low = high < 0 ? -1 : Character.digit(raw[i + 2], 16);
            out.write(low < 0 ? raw[i] : high * 16 + low);
            if (low >= 0) i += 2;
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
}
