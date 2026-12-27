// Owns: what proves membership in a company on this phone (identity-sync P5, 30.11.2026), byte for byte as the desktop's
// shared/company/proofs.ts: the certificate – the company key's Ed25519 signature over "wf-cert-v1|C|device|user|K" –, whether
// a device's certificate proves a typed code (the Company ID of its company key, or the Personal ID of the user it answers
// for), the role text the pairing transcript covers ('company' or 'personal:<user>') and the sealed grant (AES-256-GCM under
// HKDF-SHA256(session key, transcript, "wf-pair-v2 grant"), counter 0, tag appended); and what this phone signs itself
// (23.12.2026): its goodbye to a company (gone), the key it wants to be added to an offered one with (add) and its way back
// to one it deleted (back). Vectors: test/relay/CompanyVectorsTest.
// Never: signs a certificate or a row (a phone holds none to sign with), stores anything, or decides trust beyond these checks.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.person.Keys;
import com.teydralab.autark.android.person.Signatures;
import java.nio.charset.StandardCharsets;
import java.util.Map;

public final class Proofs {
    public static final String GRANT_INFO = "wf-pair-v2 grant";
    static final String KEY = "[A-Za-z0-9_-]{43}";
    private static final String SIG = "[A-Za-z0-9_-]{86}";

    private Proofs() {}

    /** A company certificate: device `device` of user `user` holds key `key` (all base64url raw Ed25519 keys). */
    public static final class Cert {
        public final String company;
        public final long device;
        public final long user;
        public final String key;
        public final String sig;
        Cert(String company, long device, long user, String key, String sig) {
            this.company = company; this.device = device; this.user = user; this.key = key; this.sig = sig;
        }
        /** As it travels (and is stored). */
        public Map<String, Object> json() { return Json.map("company", company, "device", device, "user", user, "key", key, "sig", sig); }
    }

    public static String certText(String company, long device, long user, String key) {
        return "wf-cert-v1|" + company + "|" + device + "|" + user + "|" + key;
    }

    /** "Delete from this phone": the entry `gone.deviceId` of its device key is over since `at` (epoch ms). It names one entry, so told late it takes no newer one away. */
    public static Map<String, Object> gone(PhoneConnection.Paired gone, long at) {
        byte[] seed = Crypto.fromB64url(gone.seed);
        String key = Crypto.b64url(Crypto.ed25519Public(seed));
        return Json.map("ref", gone.deviceId, "key", key, "at", at, "sig", signed(seed, "wf-gone-v1|" + gone.deviceId + "|" + key + "|" + at));
    }

    /** The same phone with the new key `pub`: the deleted entry's key says so. */
    static Map<String, Object> back(PhoneConnection.Paired gone, long at, String pub) {
        byte[] seed = Crypto.fromB64url(gone.seed);
        String key = Crypto.b64url(Crypto.ed25519Public(seed));
        return Json.map("gone", gone(gone, at), "sig", signed(seed, "wf-back-v1|" + gone.deviceId + "|" + key + "|" + at + "|" + pub));
    }

    /** The key `seed` of a link asks its PC to add the new key `pub` to the offered company. */
    static String add(byte[] seed, String company, String pub) { return signed(seed, "wf-add-v1|" + company + "|" + pub); }

    private static String signed(byte[] seed, String text) { return Crypto.b64url(Crypto.sign(seed, Crypto.utf8(text))); }

    /** The certificate when it is well-formed and its company key signed it (and, `key` given, it is for that key); else null. */
    public static Cert cert(Object value, String key) {
        if (!(value instanceof Map)) return null;
        @SuppressWarnings("unchecked") Map<String, Object> c = (Map<String, Object>) value;
        String company = Json.str(c, "company"), own = Json.str(c, "key"), sig = Json.str(c, "sig");
        long device = n(c.get("device")), user = n(c.get("user"));
        if (company == null || own == null || sig == null || !company.matches(KEY) || !own.matches(KEY) || !sig.matches(SIG) || device < 1 || user < 1) return null;
        if (key != null && !own.equals(key)) return null;
        // The strict check every app makes alike (person/Keys), so that a certificate counts alike on every device.
        return Keys.signedBy(Signatures::fits, company, certText(company, device, user, own), sig) ? new Cert(company, device, user, own, sig) : null;
    }

    /** A meeting-server find entry's certificate when it is for `pub`, signed by its company key and proves `code` – the
     *  Company ID of that key, or the Personal ID of the user `as` the device answers for; else null (a device from before). */
    static Cert proves(Map<String, Object> entry, String pub, String code) {
        Cert cert = cert(entry.get("cert"), pub);
        if (cert == null) return null;
        if (Crypto.companyId(cert.company).equals(code)) return cert;
        long as = n(entry.get("as"));
        return as > 0 && Crypto.personalId(cert.company, as).equals(code) ? cert : null;
    }

    /** True when `cert` proves `code` with the meaning the answering device named: 'company' (its Company ID) or 'personal' (user's Personal ID). */
    static boolean means(Cert cert, String code, String kind, long user) {
        if ("company".equals(kind)) return Crypto.companyId(cert.company).equals(code);
        return "personal".equals(kind) && user > 0 && Crypto.personalId(cert.company, user).equals(code);
    }

    /** The role the pairing transcript covers: what the code meant (both people confirm it with the 4 digits). */
    public static String role(String kind, long user) { return "company".equals(kind) ? "company" : "personal:" + user; }

    // ------------------------------------------------------------------ the sealed grant

    static byte[] grantKey(byte[] sessionKey, byte[] transcript) { return Crypto.hkdf(sessionKey, transcript, GRANT_INFO, 32); }

    /** The grant's JSON text sealed under the pairing's session key (one message per key: counter 0), base64url. */
    public static String sealGrant(byte[] sessionKey, byte[] transcript, String json) {
        return Crypto.b64url(Crypto.seal(grantKey(sessionKey, transcript), 0, Crypto.utf8(json)));
    }

    /** The grant's JSON text, or null when it does not open with this session. */
    public static String openGrantText(byte[] sessionKey, byte[] transcript, Object sealed) {
        if (!(sealed instanceof String) || ((String) sealed).length() > 400_000) return null;
        byte[] raw;
        try { raw = Crypto.fromB64url((String) sealed); } catch (IllegalArgumentException error) { return null; }
        byte[] plain = Crypto.open(grantKey(sessionKey, transcript), 0, raw, 0, raw.length);
        return plain == null ? null : new String(plain, StandardCharsets.UTF_8);
    }

    /** The opened grant, or null when it does not open with this session or is no JSON object. */
    public static Map<String, Object> openGrant(byte[] sessionKey, byte[] transcript, Object sealed) {
        String text = openGrantText(sessionKey, transcript, sealed);
        if (text == null) return null;
        try { return Json.object(text); } catch (IllegalArgumentException error) { return null; }
    }

    /** A whole number 1 … 10^9 from JSON, else 0. */
    static long n(Object value) {
        if (!(value instanceof Number)) return 0;
        double number = ((Number) value).doubleValue();
        return number == Math.rint(number) && number >= 1 && number < 1e9 ? (long) number : 0;
    }
}
