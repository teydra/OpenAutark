// Owns: what this phone says about itself when it pairs and once it is linked (22.12.2026, one device is one entry), byte for byte
// as apps/desktop/src/shared/company/about.ts: the companies it holds already (their public keys), its device mark – a hash of a
// value only this iPhone has – and, when it comes back to a company it was deleted from, its old goodbye. It goes along with every wait (remote3 `about`), sealed under the pairing's session key with a label of
// its own: the meeting server reads neither, and a PC from before does not read it. The value is a random one kept in the keychain,
// because iOS keeps that when the app is deleted and installed again, and never carries it to another iPhone (this device only).
// Ported from relay/AboutPhone.java and pair/DeviceMark.java.
// Never: the value itself outside this file, or a second text sealed for one pairing (its key and counter are used once).
import Foundation

public enum AboutPhone {
    static let storeKey = "device-mark"
    /// At most this many companies are named (about.ts HAVE_MAX: a longer list is dropped there whole).
    static let haveMax = 100

    /// The mark of the iPhone whose own value is `value`.
    static func mark(of value: String) -> String { Crypto.b64url(Crypto.sha256(Crypto.utf8("autark-mark-v1|ios|" + value))) }

    /// This iPhone's mark. Its value is made once; nil while the store does not keep it, because a mark that changes says nothing.
    public static func mark(store: StringStore) -> String? {
        if let kept = store.get(storeKey), !kept.isEmpty { return mark(of: kept) }
        let value = Crypto.b64url(Crypto.random(24))
        store.put(storeKey, value)
        return store.get(storeKey) == value ? mark(of: value) : nil
    }

    /// Sealed once per pairing and repeated as it is with every wait; nil when there is nothing to say.
    static func seal(sessionKey: Bytes, transcript: Bytes, have: [String], mark: String?, back: JSONObject? = nil) -> String? {
        var about = JSONObject()
        if !have.isEmpty { about["have"] = Array(have.prefix(haveMax)) as [Any] }
        if let mark = mark { about["mark"] = mark }
        if let back = back { about["back"] = back }
        if about.isEmpty { return nil }
        let key = Crypto.hkdf(ikm: sessionKey, salt: transcript, info: "wf-about-v1 seal", length: 32)
        return (try? Crypto.seal(key: key, counter: 0, plain: Crypto.utf8(Json.write(about)))).map { Crypto.b64url($0) }
    }
}
