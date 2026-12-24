// The handshake of PeerChannel from either side and without a waiting thread (My ID), as the desktop's shared/link/dial.ts: dial() for the
// side that opens the link and wants exactly one device, answer() for the side that is dialled and knows some keys. The same texts, the
// same keys and the same frames afterwards; the long-term key is only asked for signatures (PeerSelf), because it never leaves its owner.
// - `then` comes exactly once: with the channel, or with why there is none. Nothing the other side sent is lost in between.
// - The caller counts the time: it closes the pipe, and `then` hears that there is no channel.
// - Whoever dials with a key that is not known, or without the key it names, is closed with 4003 and reads nothing of this device before.
// Owns: the order of the handshake's messages and its close codes. Never: who is known (the caller's `knows`), timers, or what is said on
// the channel.
import Foundation

/// This device's side of a handshake: its id there, its public key, and whoever signs for it.
struct PeerSelf {
    let deviceId: String
    let pub: Bytes
    let sign: (Bytes) throws -> Bytes
}

extension PeerChannel {
    typealias Open = Swift.Result<PeerChannel, Error>

    /// The code a device closes with that does not know the other one (shared/link/channel.ts REFUSED_CLOSE).
    static let refused = 4003
    /// The code for a dial that came back to the device it came from (SELF_CLOSE).
    static let itself = 4000

    /// The dialing side: the other one must prove `key`.
    static func dial(_ pipe: LinkPipe, as me: PeerSelf, to key: Bytes, eph: (secret: Bytes, pub: Bytes) = Crypto.x25519Pair(), nonce: Bytes = Crypto.random(16),
                     _ then: @escaping (Open) -> Void) {
        let run = PeerRun(pipe, then)
        run.begin { channel, text in
            guard let welcome = try? Json.object(text) else { throw AutarkError("Bad handshake answer.") }
            let done: PeerHandshake.Result
            do {
                done = try PeerHandshake.finish(as: me, ephSecret: eph.secret, ephPub: eph.pub, nonce: nonce, welcome: welcome, pcPublicKey: key)
            } catch {
                let other = PeerHandshake.key32(Json.str(welcome, "pub"))
                throw PeerRun.Closes(other == nil || other == key ? nil : refused, error)
            }
            channel.opens(send: done.sendKey, receive: done.receiveKey, peer: welcome) // before the auth: no frame is missed
            pipe.proved() // and before it too: what comes after the auth may be the longest list there is
            pipe.sendText(Json.write(done.auth))
            return true
        }
        if pipe.isClosed { run.fails(PeerChannel.turnedAway); return }
        pipe.sendText(Json.write(PeerHandshake.hello(deviceId: me.deviceId, pub: me.pub, eph: eph.pub, nonce: nonce)))
    }

    /// The dialled side: only a key that `knows` says yes to is answered at all.
    static func answer(_ pipe: LinkPipe, as me: PeerSelf, eph: (secret: Bytes, pub: Bytes) = Crypto.x25519Pair(), knows: @escaping (Bytes) -> Bool,
                       _ then: @escaping (Open) -> Void) {
        let run = PeerRun(pipe, then)
        var hello: (text: String, said: JSONObject, made: PeerHandshake.Welcome)?
        run.begin { channel, text in
            guard let asked = hello else {
                guard let said = try? Json.object(text) else { throw AutarkError("Bad handshake.") }
                let made = try PeerHandshake.welcome(as: me, eph: eph, hello: said)
                if made.peer == me.pub { throw PeerRun.Closes(itself, AutarkError("This device reached itself.")) }
                if !knows(made.peer) { throw PeerRun.Closes(refused, AutarkError("Unknown device.")) }
                hello = (text, said, made)
                pipe.sendText(Json.write(try made.message()))
                return false
            }
            if text == asked.text { return false } // the same hello once more, sent before our welcome was there
            guard asked.made.proves(try? Json.object(text)) else { throw PeerRun.Closes(refused, AutarkError("The device's signature is not valid.")) }
            channel.opens(send: asked.made.keys.toClient, receive: asked.made.keys.toServer, peer: asked.said)
            pipe.proved() // the next frame may be the longest list there is
            return true
        }
        if pipe.isClosed { run.fails(PeerChannel.turnedAway) }
    }
}

/// One handshake under way. It and its channel keep each other until the handshake is over: a pipe holds its listener weakly.
private final class PeerRun {
    /// It fails, and the pipe closes with this code.
    struct Closes: Error {
        let code: Int?
        let why: Error
        init(_ code: Int?, _ why: Error) { self.code = code; self.why = why }
    }

    private let pipe: LinkPipe
    private var then: ((PeerChannel.Open) -> Void)?
    private var channel: PeerChannel?

    init(_ pipe: LinkPipe, _ then: @escaping (PeerChannel.Open) -> Void) { self.pipe = pipe; self.then = then }

    /// `next` hears every text of the handshake; true: it is done.
    func begin(_ next: @escaping (PeerChannel, String) throws -> Bool) {
        let made = PeerChannel(tunnel: pipe) { step in
            guard let channel = self.channel else { return }
            guard case .text(let text) = step else { self.fails(PeerChannel.turnedAway); return }
            do {
                if try next(channel, text) { self.ends(.success(channel)) }
            } catch {
                let closes = error as? Closes, then = self.then
                self.then = nil
                self.channel = nil // before the pipe closes: its end is no second answer
                if let code = closes?.code { self.pipe.close(code: code) } else { self.pipe.close() }
                then?(.failure(closes?.why ?? error))
            }
        }
        channel = made
        pipe.listen(made)
    }

    func fails(_ error: Error) { ends(.failure(error)) }

    private func ends(_ how: PeerChannel.Open) {
        let then = self.then
        self.then = nil
        channel = nil
        then?(how)
    }
}

extension PeerHandshake {
    /// What the dialled side made of a hello.
    struct Welcome {
        let peer: Bytes
        let keys: (toServer: Bytes, toClient: Bytes)
        let message: () throws -> JSONObject
        fileprivate let hash: Bytes

        /// The auth: signed by the very key the hello named.
        func proves(_ auth: JSONObject?) -> Bool {
            guard let auth = auth, auth["t"] as? String == "auth", let sig = auth["sig"] as? String, sig.utf8.count <= 200 else { return false }
            return Crypto.verify(publicKey: peer, message: Crypto.concat(Crypto.utf8("client"), hash), signature: Crypto.fromB64url(sig))
        }
    }

    static func welcome(as me: PeerSelf, eph: (secret: Bytes, pub: Bytes), hello: JSONObject) throws -> Welcome {
        guard hello["t"] as? String == "hello", Json.num(hello, "v", 0) == 1, hello["id"] is String, let pubC = key32(Json.str(hello, "pub")),
              let ephC = key32(Json.str(hello, "eph")), let n = Json.str(hello, "n"), let nonce = Crypto.fromB64url(n), nonce.count == 16 else { throw AutarkError("Bad handshake.") }
        let hash = transcript(pubC: pubC, ephC: ephC, nonce: nonce, pubS: me.pub, ephS: eph.pub)
        let keys = try PeerHandshake.keys(secret: eph.secret, peer: ephC, hash: hash)
        return Welcome(peer: pubC, keys: keys, message: {
            ["t": "welcome", "p": linkProtocol, "id": me.deviceId, "pub": Crypto.b64url(me.pub), "eph": Crypto.b64url(eph.pub),
             "sig": Crypto.b64url(try me.sign(Crypto.concat(Crypto.utf8("server"), hash)))]
        }, hash: hash)
    }
}
