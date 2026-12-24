// What a person's own connection says to the meeting server, and what it believes of the answers (My ID), as the parts of the desktop's
// runtime/devices/rendezvous/relay-client.ts and relay-wire.ts that belong to the person.
// - Only a server that gives out numbers hears anything: to every other one the connection closes without a word, so it learns neither the
//   key nor whom this device knows.
// - The hello names the person's key and nothing of a company. Until the server said yes to the number, nobody finds this device by it.
// - What the server names under a number counts only as far as it is signed. It could name anybody; what it cannot do is show another
//   person's device as one of this person's. Neither can it say who is still in: that only the person's own list does.
// Owns: these texts and their check. Never: the socket (RelayLink), when something is asked (PersonNumbering, PersonMeeting).
import Foundation

/// The connection that carries them. Its calls come on the owner's one queue, as everything here.
protocol PersonServer: AnyObject {
    /// One message that needs no answer.
    func tell(_ frame: JSONObject)
    /// One question. The connection gives it its `ref` and hands every message with that `ref` to `answer`. It may come late or not at all, also
    /// after the connection ended: PersonMeeting counts the time itself.
    func ask(_ frame: JSONObject, _ answer: @escaping (JSONObject) -> Void)
}

/// What one connection has told the server: whom this device wants to meet, and whether its number leads here.
struct PersonHail {
    /// The answer to the server's challenge.
    let hello: JSONObject
    private var pins: [PersonWhom.Pin]
    private var findable = false
    private var told: [String]
    private var registered = false

    /// nil: the server gives out no numbers, or its challenge is none. Then the connection closes without a word.
    init?(_ challenge: JSONObject, key: PersonKey, box: String, pins: [PersonWhom.Pin], sign: (Bytes) throws -> String) {
        guard let n = challenge["n"] as? String, n.utf16.count <= 64, challenge["numbers"] as? Double == 1,
              let sig = try? sign(Crypto.utf8("wf-relay-v1|hello|" + n)), let boxSig = try? sign(Crypto.utf8(PersonHail.boxText(box))) else { return nil }
        self.pins = pins
        hello = ["t": "hello", "v": Proofs.n(challenge["max"]) >= 2 ? 2 : 1, "pub": key.text, "sig": sig, "box": box, "boxSig": boxSig,
                 "peers": pins.map(\.fp), "findable": false]
        told = PersonHail.spelled(pins, false)
    }

    /// The server said `ready`. What it has to hear if something changed since the hello.
    mutating func ready() -> JSONObject? {
        registered = true
        return news()
    }

    /// What the server has to hear now; nil: it knows, or it is not ready yet.
    mutating func set(_ pins: [PersonWhom.Pin], findable: Bool) -> JSONObject? {
        self.pins = pins
        self.findable = findable
        return registered ? news() : nil
    }

    private mutating func news() -> JSONObject? {
        let now = PersonHail.spelled(pins, findable)
        if now == told { return nil } // the list changes often; the server hears only what is another thing for it
        told = now
        return ["t": "update", "peers": pins.map(\.fp), "findable": findable]
    }

    private static func spelled(_ pins: [PersonWhom.Pin], _ findable: Bool) -> [String] { pins.map(\.fp).sorted() + [findable ? "found" : "hidden"] }
    static func boxText(_ box: String) -> String { "wf-relay-v1|box|" + box }
}

/// What the server said to `take` or `have`.
struct PersonAnswer: Equatable {
    /// nil: neither yes nor no.
    let yes: Bool?
    /// The seconds the server asks to wait.
    let wait: Double?

    /// nil: that is no answer to such a question.
    init?(_ reply: JSONObject) {
        guard let kind = reply["t"] as? String, kind == "number" || kind == "error" else { return nil }
        yes = kind == "number" ? reply["yes"] as? Bool : nil
        wait = (reply["wait"] as? Double).flatMap { $0.isFinite ? $0 : nil }
    }
}

/// The devices that are online under a person's number.
struct PersonFound {
    struct Device {
        let fp: String
        let pub: PersonKey
        /// What a request to it is sealed to.
        let box: String
        /// Its way in, from the root on.
        let links: [PersonProof.Link]
    }

    /// The most devices of one answer that are looked at.
    private static let most = 8

    let root: PersonKey
    let devices: [Device]

    /// The root gives the very digits that were typed, the signatures lead from it to the device, and the device signed its box key. nil: none did.
    init?(_ reply: JSONObject, digits: String) {
        guard let root = PersonKey(reply["root"]), let entries = reply["entries"] as? [Any], PersonNumber.digits(PersonNumber.long(root)) == digits else { return nil }
        var devices = [Device]()
        for entry in entries.prefix(PersonFound.most) {
            guard let entry = entry as? JSONObject, let pub = PersonKey(entry["pub"]), !devices.contains(where: { $0.pub == pub }),
                  let box = PersonFound.box(entry, of: pub),
                  let proof = PersonProof(["root": root.text, "links": entry["links"] ?? NSNull()] as JSONObject, for: pub) else { continue }
            devices.append(Device(fp: Crypto.fingerprint(pub.bytes), pub: pub, box: box, links: proof.links))
        }
        if devices.isEmpty { return nil }
        self.root = root
        self.devices = devices
    }

    private static func box(_ entry: JSONObject, of key: PersonKey) -> String? {
        guard let box = entry["box"] as? String, PersonText.bytes(box, count: 32) != nil, let sig = PersonSignature(entry["boxSig"]),
              key.signed(PersonHail.boxText(box), sig) else { return nil }
        return box
    }
}
