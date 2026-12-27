// Owns: which devices this phone sees online at the meeting server, with their box keys (RelayLink's ready list and
// presence frames): the PCs it pins (key from the app, box signed by that key) and – identity-sync P5, once it registered
// with protocol 2 – the other devices of its company the server shows it ("mates"), as the desktop's relay-client.ts seen():
// an entry counts only when its key is its fingerprint's (sha256 of the raw key), its box is signed by that key and its
// certificate is for that key and signed by this phone's company key. The pins keep the app's order; mates are in the order
// they came. Never: takes an unpinned entry without a certificate of this company, or trusts a box its own key did not sign.
package com.teydralab.autark.android.relay;

import java.util.LinkedHashMap;
import java.util.Map;

final class Presence {
    /** fingerprint → raw Ed25519 key of each pinned PC, in the app's order; for My ID the person's devices, which change while the connection stands. */
    private Map<String, byte[]> pins;
    /** The company key whose certificate an unpinned device must show (null: pins only). */
    private final String company;
    /** Box keys of the devices online now (pinned and mates). */
    private final Map<String, String> boxes = new LinkedHashMap<>();
    /** Unpinned devices of the company online now: fingerprint → raw key. */
    private final Map<String, byte[]> mates = new LinkedHashMap<>();

    Presence(Map<String, byte[]> pins, String company) {
        this.pins = new LinkedHashMap<>(pins);
        this.company = company;
    }

    /** The pinned fingerprints, in the app's order (the hello's `peers`). */
    synchronized java.util.List<Object> pinned() { return new java.util.ArrayList<>(pins.keySet()); }

    /** Others are pinned from now on: true when one that is not any more was online. */
    synchronized boolean pin(Map<String, byte[]> next) {
        pins = new LinkedHashMap<>(next);
        return boxes.keySet().removeIf(fp -> !pins.containsKey(fp) && !mates.containsKey(fp));
    }

    /** The raw key of a pinned device, else null. */
    synchronized byte[] pinnedKey(String fp) { return fp == null ? null : pins.get(fp); }

    /** An online entry {fp, box, boxSig, pub?, cert?}: true when that device is news (it was not online before). */
    synchronized boolean seen(Map<String, Object> entry) {
        String fp = Json.str(entry, "fp");
        String box = Json.str(entry, "box");
        byte[] pub = fp == null ? null : pins.get(fp);
        boolean mate = false;
        if (pub == null && fp != null && company != null) {
            String key = Json.str(entry, "pub");
            Proofs.Cert cert = key == null || key.length() > 64 ? null : Proofs.cert(entry.get("cert"), key);
            byte[] raw = cert == null || !cert.company.equals(company) ? null : Crypto.fromB64url(key);
            if (raw != null && raw.length == 32 && Crypto.fingerprint(raw).equals(fp)) { pub = raw; mate = true; }
        }
        if (pub == null || !RelayLink.boxSigned(pub, box, Json.str(entry, "boxSig"))) return false;
        if (mate) mates.put(fp, pub);
        return boxes.put(fp, box) == null;
    }

    /** `fp` left: true when it was online. */
    synchronized boolean gone(String fp) {
        mates.remove(fp);
        return fp != null && boxes.remove(fp) != null;
    }

    synchronized String box(String fp) { return fp == null ? null : boxes.get(fp); }

    synchronized boolean online(String fp) { return fp != null && boxes.containsKey(fp); }

    synchronized boolean any() { return !boxes.isEmpty(); }

    /** Unpinned devices of the company online now (fingerprint → raw key), in the order they came. */
    synchronized Map<String, byte[]> mates() { return new LinkedHashMap<>(mates); }

    synchronized void clear() { boxes.clear(); mates.clear(); }
}
