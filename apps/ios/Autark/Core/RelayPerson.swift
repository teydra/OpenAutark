// My ID on the meeting server's connection: what the person's own RelayLink does and a company's never does. Its owner says the registration
// (the answer to the challenge), asks the server questions without waiting, and takes tunnels from the devices it pins, as the desktop's
// rendezvous/relay-client.ts: only with the signature of that device's key over a fresh key and this connection's box, never the same one
// twice, at most two from one device and 32 in all.
// Owns: the order of that. Never: a company's connection (RelayLink.own is nil there), the person's key itself, or a thread: everything here
// runs where the socket's words arrive, and that is one queue (PersonQueue).
import Foundation

/// The owner of the person's own connection.
protocol RelayPerson: RelayEvents {
    /// The server's challenge. The owner answers with a hello (sendJson), or closes without a word.
    func challenge(_ frame: JSONObject, on link: RelayLink)
    /// The server registered this phone; who is online is known.
    func ready(on link: RelayLink)
    /// One of the person's devices opened a tunnel. Whoever wants its words listens before this returns.
    func incoming(_ tunnel: Tunnel, on link: RelayLink)
}

final class RelayOwn {
    static let most = 32
    static let perDevice = 2
    private static let remembers = 1_024

    private(set) weak var person: RelayPerson?
    private var answers = [Int: (JSONObject?) -> Void]()
    /// The fresh keys tunnels came with; this only stops one that comes a second time.
    private var used = Set<String>()
    private var inbound = [Tunnel]()

    init(_ person: RelayPerson) { self.person = person }

    /// True when the word was meant for this one alone.
    func hears(_ type: String, _ frame: JSONObject, on link: RelayLink) -> Bool {
        switch type {
        case "challenge": person?.challenge(frame, on: link)
        case "incoming": takes(frame, on: link)
        default:
            guard let answer = answers.removeValue(forKey: Json.num(frame, "ref", -1)) else { return false }
            answer(frame)
        }
        return true
    }

    func asks(_ ref: Int, _ answer: @escaping (JSONObject?) -> Void) { answers[ref] = answer }

    /// The connection ended: every question gets its nil.
    func ended() {
        let open = answers
        answers = [:]
        inbound = []
        for (_, answer) in open.sorted(by: { $0.key < $1.key }) { answer(nil) }
    }

    private func takes(_ frame: JSONObject, on link: RelayLink) {
        let tid = Json.num(frame, "tid", -1)
        if tid < 0 { return }
        inbound.removeAll { $0.isClosed }
        let from = Json.str(frame, "from") ?? ""
        guard let person = person, link.isUp, let pub = link.presence.key(from), let e = Json.str(frame, "e"), e.utf8.count <= 64, !used.contains(e),
              let es = Json.str(frame, "es"), es.utf8.count <= 128,
              Crypto.verify(publicKey: pub, message: Crypto.utf8(RelayLink.tunnelText(e, link.boxPub)), signature: Crypto.fromB64url(es)),
              inbound.filter({ $0.peer == from }).count < RelayOwn.perDevice, inbound.count < RelayOwn.most,
              let eph = PeerHandshake.key32(e), let secret = try? Crypto.x25519(secret: link.box.secret, peerPublic: eph) else {
            link.sendJson(["t": "close", "tid": tid])
            return
        }
        if used.count >= RelayOwn.remembers { used = [] }
        used.insert(e)
        let okm = Crypto.hkdf(ikm: secret, salt: Crypto.concat(eph, link.box.pub), info: RelayLink.tunnelInfo, length: 64)
        let tunnel = link.tunnel(tid, from, sendKey: Bytes(okm[32..<64]), receiveKey: Bytes(okm[0..<32]))
        inbound.append(tunnel)
        person.incoming(tunnel, on: link)
    }
}

extension RelayLink {
    /// A question to the server; the answer comes as it is, a refusal too, or nil when the connection ended before.
    func question(_ frame: JSONObject, _ answer: @escaping (JSONObject?) -> Void) {
        guard let own = own, isUp else { answer(nil); return }
        let ref = newRef()
        own.asks(ref, answer)
        sendJson(frame.merging(["ref": ref]) { $1 })
    }

    /// Whom the person's own connection pins from now on. A tunnel to anybody else ends.
    func keep(_ pins: [(String, Bytes)]) {
        presence.keep(pins)
        for tunnel in openTunnels where presence.key(tunnel.peer) == nil { tunnel.close() }
    }

    /// A tunnel to one of the person's devices, or nil when there is none. `sign` signs with the person's key.
    func open(_ fp: String, sign: (String) throws -> String, _ then: @escaping (Tunnel?) -> Void) {
        guard let asked = try? opening(fp), let es = try? sign(asked.text) else { then(nil); return }
        question(asked.frame(es)) { [weak self] reply in then(reply.flatMap { try? self?.opened($0, asked) }) }
    }
}
