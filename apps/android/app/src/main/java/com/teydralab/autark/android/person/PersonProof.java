// Owns: how a device shows that it was let in by a person's devices ("My ID", 23.12.2026): R and the signatures from R down to its own
// key, the check of it, the long form and the nine digits of R, as the desktop's apps/desktop/src/shared/person/proof.ts, where the why of
// every rule stands (vectors: test/person/PersonVectorsTest). It proves that the device was in once, never that it still is: only the list
// says that. It takes and refuses exactly what the meeting server does. Never: who is in, the server's commands.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class PersonProof {
    /** Devices in a row the server takes. */
    public static final int MAX_LINKS = 32;
    /** Added to the check digit, so that a person's number never equals an older kind of ID. */
    private static final int SHIFT = 5;

    /** One device: its key, the signature that let it in, and the value of that join (null for the first one). */
    public static final class Link {
        public final String pub;
        public final String sig;
        public final String join;
        Link(String pub, String sig, String join) { this.pub = pub; this.sig = sig; this.join = join; }
    }

    public final String root;
    public final List<Link> links;

    private PersonProof(String root, List<Link> links) { this.root = root; this.links = Collections.unmodifiableList(links); }

    /** The proof for `key` out of a list; null: it was never in, or its chain is too long. */
    public static PersonProof of(DeviceList list, String key) {
        List<Entry> chain = list.chainOf(key);
        if (chain == null || chain.size() > MAX_LINKS) return null;
        List<Link> links = new ArrayList<>();
        for (Entry entry : chain) links.add(new Link(entry.key, entry.yes, entry.join));
        return new PersonProof(chain.get(0).root, links);
    }

    /** The JSON value of this proof: { root, links: [{ pub, sig, join? }] }. */
    public Map<String, Object> map() {
        List<Object> steps = new ArrayList<>();
        for (Link link : links) {
            Map<String, Object> step = new LinkedHashMap<>();
            step.put("pub", link.pub);
            step.put("sig", link.sig);
            if (link.join != null) step.put("join", link.join);
            steps.add(step);
        }
        Map<String, Object> to = new LinkedHashMap<>();
        to.put("root", root);
        to.put("links", steps);
        return to;
    }

    /** The proof in this JSON value for the device `key`, checked signature by signature; else null. */
    public static PersonProof ok(Object value, String key, Verify verify) {
        if (!(value instanceof Map)) return null;
        Object root = ((Map<?, ?>) value).get("root");
        Object given = ((Map<?, ?>) value).get("links");
        if (!(given instanceof List)) return null;
        List<?> steps = (List<?>) given;
        if (steps.isEmpty() || steps.size() > MAX_LINKS) return null;
        if (!Keys.isKey(root) || !key.equals(in(steps.get(steps.size() - 1), "pub"))) return null; // cheap, before any signature
        List<Link> links = new ArrayList<>();
        String by = (String) root;
        for (Object step : steps) {
            Object pub = in(step, "pub");
            Object sig = in(step, "sig");
            Object join = links.isEmpty() ? null : in(step, "join");
            if (!Keys.isKey(pub) || !Keys.isSig(sig)) return null;
            if (!links.isEmpty() && !Keys.isLetters(join, 1, 64)) return null; // the server takes shorter ones than a list does
            Link link = new Link((String) pub, (String) sig, (String) join);
            String text = links.isEmpty() ? Entry.openText(by, link.pub) : Entry.addText((String) root, by, link.pub, link.join);
            if (!Keys.signedBy(verify, by, text, link.sig)) return null;
            links.add(link);
            by = link.pub;
        }
        return new PersonProof((String) root, links);
    }

    private static Object in(Object step, String field) { return step instanceof Map ? ((Map<?, ?>) step).get(field) : null; }

    /** The long form of a person: the fingerprint of R, which the server keeps with the number. */
    public static String longOf(String root) { return Crypto.fingerprint(Crypto.fromB64url(root)); }

    /** The nine digits of a long form, so whoever got one can check that it fits the digits that were typed. */
    public static String numberOf(String longForm) {
        String code = Crypto.codeOf("wf-person-id-v2|" + longForm);
        return code.substring(0, 8) + shifted(code.charAt(8), SHIFT);
    }

    /** Nine digits with the check digit of a person's number, so a typo or an older kind of ID shows before anything is asked. */
    public static boolean isNumber(String digits) {
        if (digits == null || digits.length() != 9) return false;
        for (int i = 0; i < 9; i++) if (digits.charAt(i) < '0' || digits.charAt(i) > '9') return false;
        return Crypto.codeOk(digits.substring(0, 8) + shifted(digits.charAt(8), 10 - SHIFT));
    }

    private static char shifted(char digit, int by) { return (char) ('0' + (digit - '0' + by) % 10); }
}
