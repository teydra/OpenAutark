// Owns: what this phone keeps of its company (identity-sync P5, 30.11.2026), from the sealed grant of its pairing or from a
// PC's {t:'enrolled'} answer (a phone paired before re-enrols once, relay/Enrol) – the same fields either way: its
// certificate and its signed list row (the row goes in every hello, PeerChannel, so a PC that has not heard of this phone
// takes it), the company key's public half, the company's name and Company ID, its numbers (me: user, device) and the
// company's private key (pkcs8 as the grant carries it; every device holds it, nothing uses it on a phone yet – kept next
// to the device seed, Companies), and pcs(): the company's PCs – the devices of kind 'pc' not removed – as the phone's pins.
// Checked before kept: the certificate is for this phone's key, signed by the company key the grant names, me matches it,
// and the row is this phone's. Never: keeps a grant that fails these checks, or puts the private key into json().
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class Membership {
    public final String companyPub;
    public final String companyName;
    public final String companyId;
    public final boolean shifted;
    public final long user;
    public final long device;
    public final Map<String, Object> cert;
    /** This phone's signed list row as the accepting device signed it (sent unchanged in the hello). */
    public final Map<String, Object> row;
    /** The company's private key (pkcs8, as the grant carries it), or null. */
    public final String privateKey;
    /** The person accepted this phone for this company only. */
    public final boolean alone;

    private Membership(Proofs.Cert cert, String name, Map<String, Object> row, String privateKey, boolean alone, boolean shifted) {
        this.companyPub = cert.company;
        this.companyName = name;
        this.shifted = shifted;
        this.companyId = Crypto.companyId(cert.company, shifted);
        this.user = cert.user;
        this.device = cert.device;
        this.cert = cert.json();
        this.row = row;
        this.privateKey = privateKey;
        this.alone = alone;
    }

    /** What a grant (or an enrolment answer: the same fields) gives the phone with key `myPub`, or null when it does not check out. */
    public static Membership of(Map<String, Object> grant, String myPub) {
        if (grant == null || myPub == null) return null;
        Map<String, Object> company = map(grant.get("company"));
        Map<String, Object> key = company == null ? null : map(company.get("key"));
        String pub = key == null ? null : Json.str(key, "pub");
        Proofs.Cert cert = Proofs.cert(grant.get("cert"), myPub);
        Map<String, Object> me = map(grant.get("me"));
        Map<String, Object> row = map(grant.get("row"));
        if (pub == null || cert == null || !cert.company.equals(pub) || me == null || !mine(row, myPub)) return null;
        if (Proofs.n(me.get("user")) != cert.user || Proofs.n(me.get("device")) != cert.device) return null;
        if (key.containsKey("shifted") && !Boolean.TRUE.equals(key.get("shifted"))) return null;
        String pkcs8 = Json.str(key, "pkcs8");
        return new Membership(cert, label(Json.str(company, "name")), row, pkcs8 == null || pkcs8.isEmpty() || pkcs8.length() > 512 ? null : pkcs8, Boolean.TRUE.equals(grant.get("alone")), Boolean.TRUE.equals(key.get("shifted")));
    }

    /** The company's PCs in a grant or enrolment answer (devices of kind 'pc' whose key no removal names), at most 16. */
    public static List<PhoneConnection.Pc> pcs(Map<String, Object> grant) {
        List<PhoneConnection.Pc> out = new ArrayList<>();
        Set<String> removed = new HashSet<>();
        Object gone = grant == null ? null : grant.get("removed");
        if (gone instanceof List) for (Object item : (List<?>) gone) if (item instanceof Map) removed.add(String.valueOf(((Map<?, ?>) item).get("key")));
        Object devices = grant == null ? null : grant.get("devices");
        if (!(devices instanceof List)) return out;
        for (Object item : (List<?>) devices) {
            Map<String, Object> device = map(item);
            String key = device == null ? null : Json.str(device, "key");
            if (key == null || !"pc".equals(device.get("kind")) || removed.contains(key) || out.size() >= 16) continue;
            byte[] raw;
            try { raw = Crypto.fromB64url(key); } catch (IllegalArgumentException error) { continue; }
            if (raw.length != 32) continue;
            String fp = Crypto.fingerprint(raw);
            boolean twice = false;
            for (PhoneConnection.Pc pc : out) twice |= pc.fingerprint.equals(fp);
            String name = label(Json.str(device, "name"));
            if (!twice) out.add(new PhoneConnection.Pc(fp, key, name.isEmpty() ? null : name, Json.str(device, "ref"), PhonePairing.addressesOf(device.get("addresses"))));
        }
        return out;
    }

    /** As stored next to the pairing (never the private key): {pub, name, id, cert, row, alone?}. */
    public Map<String, Object> json() {
        Map<String, Object> out = Json.map("pub", companyPub, "name", companyName, "id", companyId, "cert", cert, "row", row);
        if (shifted) out.put("shifted", true);
        if (alone) out.put("alone", true);
        return out;
    }

    /** Read back from json() and the private key kept next to the seed; null when it does not read (the phone then re-enrols). */
    public static Membership read(Object stored, String privateKey) {
        Map<String, Object> saved = map(stored);
        if (saved == null) return null;
        Proofs.Cert cert = Proofs.cert(saved.get("cert"), null);
        Map<String, Object> row = map(saved.get("row"));
        if (cert == null || row == null || !cert.company.equals(Json.str(saved, "pub")) || !mine(row, cert.key)) return null;
        return new Membership(cert, label(Json.str(saved, "name")), row, privateKey == null || privateKey.isEmpty() ? null : privateKey, Boolean.TRUE.equals(saved.get("alone")), Boolean.TRUE.equals(saved.get("shifted")));
    }

    /** "Joining" texts and the company list: the company's name, or "" when it gave none. */
    private static String label(String name) {
        String clean = name == null ? "" : name.replaceAll("[\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        return clean.length() > 80 ? clean.substring(0, 80).trim() : clean;
    }

    /** True when `row` is a list row of the device with key `pub`. */
    private static boolean mine(Map<String, Object> row, String pub) {
        Map<String, Object> device = row == null ? null : map(row.get("device"));
        return device != null && pub.equals(device.get("key")) && row.get("sig") instanceof String && row.get("by") instanceof String;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return value instanceof Map ? (Map<String, Object>) value : null; }
}
